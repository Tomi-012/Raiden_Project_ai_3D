const SETTINGS_KEY = 'raiden.settings';
export function loadSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); } catch { return {}; }
}

function sliceByWordBoundary(text, targetChars) {
  if (!text) return '';
  if (targetChars >= text.length) return text;
  if (targetChars <= 0) return '';
  const cut = Math.floor(targetChars);
  const nextSpace = text.indexOf(' ', cut);
  if (nextSpace !== -1 && nextSpace - cut <= 10) return text.slice(0, nextSpace);
  const prevSpace = text.lastIndexOf(' ', cut);
  if (prevSpace > 0 && cut - prevSpace <= 12) return text.slice(0, prevSpace);
  return text.slice(0, cut);
}

export function initConversation(avatar) {
  const $ = id => document.getElementById(id);
  const loaded = loadSettings();
  const settings = { voice: 'ei', persona: 'ei', speed: 1, sound: true, continuous: false, captionMode: 'auto', quality: 'balanced', ...loaded };
  if (!loaded.defaultsVer || loaded.defaultsVer < 2) {
    settings.voice = 'ei';
    settings.persona = 'ei';
    delete settings.model;
    settings.defaultsVer = 2;
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch {}
  }
  delete settings.model;
  delete settings.animMode;
  if (!['auto', 'always'].includes(settings.captionMode)) settings.captionMode = 'auto';
  const clientId = crypto.randomUUID();
  let epoch = 0, activeTurn = null, controller = null, state = 'idle';
  let ctx = null, source = null, sourceDone = null, audioQueue = [], pumping = false, networkDone = true;
  let recording = null, micStream = null, micContext = null, recordTimer = null, vadFrame = null;
  let recordingCancelled = false, listeningRequested = false, voiceController = null;
  let lastText = '', continuousTimer = null, finalReply = null;
  let playbackCount = 0, speechStartedAt = 0;
  let motionPreviewTimer = null;
  let captionSyncFrame = null;
  let captionHideTimer = null;
  let captionFadeTimer = null;
  let latestText = { spoken_ja: '', subtitle_id: '' };
  let turnHadSpeech = false, turnAudioFailed = false;
  let revealedJpPrefix = '';
  const captions = { jp: '', id: '' };
  const labels = {
    idle: 'Siap mengobrol',
    listening: 'Mendengarkan…',
    transcribing: 'Mengenali ucapan…',
    thinking: 'Raiden sedang merespons…',
    synthesizing: 'Menyiapkan suara…',
    speaking: 'Raiden sedang bicara',
    error: 'Belum berhasil. Kamu bisa mencoba lagi.',
  };

  function save() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...loadSettings(), ...settings })); } catch {} }
  function setState(value) {
    state = value;
    $('conversation-status').textContent = labels[value] || value;
    $('stop-btn').hidden = value === 'idle' || value === 'error';
    avatar.state(value);
  }
  function notice(message, retry = true) {
    $('notice-text').textContent = message;
    $('retry-btn').hidden = !retry;
    $('notice').hidden = false;
  }
  function cancelCaptionHide() {
    clearTimeout(captionHideTimer); captionHideTimer = null;
    clearTimeout(captionFadeTimer); captionFadeTimer = null;
    $('caption').classList.remove('fading');
  }
  function showCaptions(jp, id = '') {
    cancelCaptionHide();
    captions.jp = jp; captions.id = id;
    $('subtitles').textContent = jp;
    $('subtitle-id').textContent = id;
    $('caption').hidden = !jp && !id;
    if (!$('caption').hidden) {
      $('caption').scrollTop = $('caption').scrollHeight;
    }
  }
  function hideCaptionsSmooth(delayMs = 0, token = epoch) {
    cancelCaptionHide();
    const box = $('caption');
    if (box.hidden) return;
    const beginFade = () => {
      if (token !== epoch || settings.captionMode !== 'auto') return;
      box.classList.add('fading');
      captionFadeTimer = setTimeout(() => {
        captionFadeTimer = null;
        if (token !== epoch || settings.captionMode !== 'auto') {
          box.classList.remove('fading');
          return;
        }
        box.classList.remove('fading');
        box.hidden = true;
        captions.jp = ''; captions.id = '';
        $('subtitles').textContent = '';
        $('subtitle-id').textContent = '';
      }, 320);
    };
    if (delayMs > 0) {
      captionHideTimer = setTimeout(() => { captionHideTimer = null; beginFade(); }, delayMs);
    } else {
      beginFade();
    }
  }
  function stopCaptionSync() {
    if (captionSyncFrame !== null) {
      cancelAnimationFrame(captionSyncFrame);
      captionSyncFrame = null;
    }
  }
  function syncVoiceSelectors(value) {
    for (const id of ['voice-select', 'quick-voice']) {
      const el = $(id);
      if (el && [...el.options].some(v => v.value === value && !v.disabled)) el.value = value;
    }
  }
  async function request(url, options = {}) {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000), ...options });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(typeof data.detail === 'string' ? data.detail : `Permintaan belum berhasil (${response.status}).`);
    }
    return response.json();
  }
  function audioContext() {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    return ctx;
  }
  async function unlock() { const context = audioContext(); if (context.state === 'suspended') await context.resume(); }
  function stopPlayback() {
    stopCaptionSync();
    audioQueue = [];
    if (source) { source.onended = null; try { source.stop(); } catch {} source.disconnect(); source = null; }
    sourceDone?.(); sourceDone = null;
    avatar.audioStop();
  }
  function stopRecording(cancelled = true) {
    recordingCancelled = cancelled;
    listeningRequested = false;
    clearTimeout(recordTimer); cancelAnimationFrame(vadFrame);
    if (recording?.state === 'recording') recording.stop();
    micStream?.getTracks().forEach(track => track.stop()); micStream = null;
    if (micContext) { micContext.close().catch(() => {}); micContext = null; }
    $('mic-btn').classList.remove('recording');
    $('mic-btn').setAttribute('aria-pressed', 'false');
    $('mic-btn').setAttribute('aria-label', 'Mulai bicara');
  }
  function interrupt(clearCaption = false) {
    ++epoch;
    cancelCaptionHide();
    clearTimeout(motionPreviewTimer);
    avatar.cancelMotionPreview?.();
    clearTimeout(continuousTimer);
    controller?.abort(); controller = null;
    voiceController?.abort(); voiceController = null;
    if (activeTurn) fetch(`/api/turns/${activeTurn}/cancel`, { method: 'POST', keepalive: true }).catch(() => {});
    activeTurn = null;
    stopPlayback(); stopRecording(true);
    networkDone = true;
    if (clearCaption) showCaptions('', '');
    setState('idle');
  }
  function finishIfReady(token) {
    if (token !== epoch || !networkDone || source || audioQueue.length || pumping) return;
    stopCaptionSync();
    avatar.audioStop();
    const full = finalReply || (latestText.spoken_ja || latestText.subtitle_id ? latestText : null);
    if (full) showCaptions(full.spoken_ja, full.subtitle_id);
    setState('idle');
    if (settings.captionMode === 'auto' && !$('caption').hidden) {
      const spokeWithAudio = turnHadSpeech && !turnAudioFailed && settings.sound;
      const totalChars = ((full?.spoken_ja || '').length + (full?.subtitle_id || '').length);
      const hideDelay = spokeWithAudio ? 850 : Math.min(6000, Math.max(2400, totalChars * 38));
      hideCaptionsSmooth(hideDelay, token);
    }
    if (settings.continuous && !document.hidden && !recording && !listeningRequested && !['settings-dialog','history-dialog'].some(id => $(id).open)) {
      continuousTimer = setTimeout(() => { if (token === epoch) startRecording(); }, 350);
    }
  }

  function startSyncedCaptionReveal(token, context, startAudioTime, duration, job) {
    stopCaptionSync();
    const clipText = job.spoken_ja || '';
    const prevPrefix = revealedJpPrefix;
    const clipStartPos = typeof job.jp_start === 'number' ? job.jp_start : prevPrefix.length;
    const safeDuration = Math.max(0.18, Number(duration) || Number(job.duration) || 1);

    function tick() {
      if (token !== epoch || !source) { captionSyncFrame = null; return; }
      const elapsed = Math.max(0, context.currentTime - startAudioTime);
      // Slight 40ms visual lead feels completely natural with spoken audio & lip-sync
      const progress = Math.min(1, (elapsed + 0.04) / safeDuration);
      const visibleClipChars = Math.max(1, Math.ceil(clipText.length * progress));
      const fullJpSource = finalReply?.spoken_ja || latestText.spoken_ja || '';
      let visibleJp;
      if (fullJpSource && clipStartPos + clipText.length <= fullJpSource.length + 2) {
        const endIdx = Math.min(fullJpSource.length, clipStartPos + visibleClipChars);
        visibleJp = fullJpSource.slice(0, endIdx);
      } else {
        visibleJp = prevPrefix + clipText.slice(0, visibleClipChars);
      }

      const fullIdSource = finalReply?.subtitle_id || latestText.subtitle_id || '';
      let visibleId = '';
      if (fullIdSource) {
        const totalJpLen = Math.max(fullJpSource.length, prevPrefix.length + clipText.length, 1);
        const jpRatio = Math.min(1, visibleJp.length / totalJpLen);
        visibleId = jpRatio >= 0.995 ? fullIdSource : sliceByWordBoundary(fullIdSource, fullIdSource.length * jpRatio);
      }
      showCaptions(visibleJp, visibleId);
      if (progress < 1) {
        captionSyncFrame = requestAnimationFrame(tick);
      } else {
        captionSyncFrame = null;
      }
    }
    tick();
  }

  async function pump(token) {
    if (pumping) return;
    pumping = true;
    try {
      while (audioQueue.length && token === epoch) {
        const job = audioQueue.shift();
        const buffer = await job.prepared;
        if (token !== epoch || !buffer) continue;
        const context = audioContext();
        await unlock();
        if (token !== epoch) break;
        const node = context.createBufferSource();
        const analyser = context.createAnalyser(); analyser.fftSize = 256;
        node.buffer = buffer; node.connect(analyser); analyser.connect(context.destination);
        source = node;
        ++playbackCount;
        speechStartedAt = performance.now();
        const clipAudioStart = context.currentTime;
        setState('speaking');
        avatar.audioStart({ ctx: context, analyser, source: node, buffer, visemes: job.visemes, style: job.style, gesture: job.gesture });
        startSyncedCaptionReveal(token, context, clipAudioStart, buffer.duration, job);
        await new Promise(resolve => {
          sourceDone = resolve;
          node.onended = resolve;
          node.start();
        });
        stopCaptionSync();
        node.disconnect(); analyser.disconnect();
        if (token !== epoch) break;
        // Lock completed clip text cleanly so there is zero flicker between consecutive clips
        const fullJpSource = finalReply?.spoken_ja || latestText.spoken_ja || '';
        const endPos = typeof job.jp_end === 'number' ? Math.min(fullJpSource.length, job.jp_end) : 0;
        revealedJpPrefix = endPos > revealedJpPrefix.length ? fullJpSource.slice(0, endPos) : (revealedJpPrefix + (job.spoken_ja || ''));
        const fullIdSource = finalReply?.subtitle_id || latestText.subtitle_id || '';
        if (fullIdSource) {
          const totalJpLen = Math.max(fullJpSource.length, revealedJpPrefix.length, 1);
          const ratio = Math.min(1, revealedJpPrefix.length / totalJpLen);
          showCaptions(revealedJpPrefix, ratio >= 0.995 ? fullIdSource : sliceByWordBoundary(fullIdSource, fullIdSource.length * ratio));
        } else {
          showCaptions(revealedJpPrefix, captions.id);
        }
        source = null; sourceDone = null;
        avatar.audioStop();
      }
    } catch (error) {
      if (token === epoch) {
        turnAudioFailed = true;
        if (finalReply) showCaptions(finalReply.spoken_ja, finalReply.subtitle_id);
        else if (latestText.spoken_ja || latestText.subtitle_id) showCaptions(latestText.spoken_ja, latestText.subtitle_id);
        notice('Audio belum bisa diputar. Balasan teks tetap tersedia.', false);
      }
    } finally {
      pumping = false;
      if (audioQueue.length) pump(epoch);
      finishIfReady(epoch);
    }
  }
  function queueAudio(data, token) {
    turnHadSpeech = true;
    const prepared = (async () => {
      const response = await fetch(data.audio_url, { signal: controller?.signal || AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Audio kedaluwarsa');
      const bytes = await response.arrayBuffer();
      if (token !== epoch) return null;
      return audioContext().decodeAudioData(bytes);
    })().catch(() => {
      if (token === epoch) {
        turnAudioFailed = true;
        if (finalReply) showCaptions(finalReply.spoken_ja, finalReply.subtitle_id);
        else if (latestText.spoken_ja || latestText.subtitle_id) showCaptions(latestText.spoken_ja, latestText.subtitle_id);
        notice('Satu bagian suara belum berhasil dimuat.', false);
      }
      return null;
    });
    audioQueue.push({ ...data, prepared });
    pump(token);
  }

  async function send(text) {
    if (!text.trim()) return;
    interrupt();
    const token = epoch;
    lastText = text.trim();
    finalReply = null;
    latestText = { spoken_ja: '', subtitle_id: '' };
    turnHadSpeech = false;
    turnAudioFailed = false;
    revealedJpPrefix = '';
    $('notice').hidden = true;
    showCaptions('', '');
    setState('thinking');
    networkDone = false;
    controller = new AbortController();
    const turnController = controller;
    const deadline = setTimeout(() => turnController.abort('deadline'), 120000);
    try {
      if (settings.sound) await unlock();
      const response = await fetch('/api/chat/stream', {
        method: 'POST', signal: turnController.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: lastText, client_id: clientId, voice: settings.voice, persona: settings.persona, speed: Number(settings.speed), muted: !settings.sound })
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(typeof data.detail === 'string' ? data.detail : 'Percakapan belum dapat dimulai.');
      }
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let pending = '', gotDone = false;
      while (token === epoch) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true }).replaceAll('\r\n', '\n');
        let end;
        while ((end = pending.indexOf('\n\n')) >= 0) {
          const block = pending.slice(0, end); pending = pending.slice(end + 2);
          const event = block.match(/^event: (.+)$/m)?.[1];
          const raw = block.match(/^data: (.+)$/m)?.[1];
          if (!event || !raw || token !== epoch) continue;
          const data = JSON.parse(raw);
          activeTurn = data.turn_id;
          if (event === 'text' || event === 'reply') {
            if (event === 'reply') finalReply = data;
            if (data.spoken_ja) latestText.spoken_ja = data.spoken_ja;
            if (data.subtitle_id) latestText.subtitle_id = data.subtitle_id;
            // When voice is ON, hold caption reveal until audio playback starts so voice & text stay 100% synced.
            // When muted or voice errored, stream text immediately.
            if (!settings.sound || turnAudioFailed) {
              if (latestText.spoken_ja || latestText.subtitle_id) {
                showCaptions(latestText.spoken_ja, latestText.subtitle_id);
              }
            } else if (!source && !turnHadSpeech && latestText.spoken_ja && state === 'thinking') {
              setState('synthesizing');
            }
          } else if (event === 'speech' && settings.sound) queueAudio(data, token);
          else if (event === 'state' && !source) setState(data.state);
          else if (event === 'warning') {
            turnAudioFailed = true;
            if (latestText.spoken_ja || latestText.subtitle_id) showCaptions(latestText.spoken_ja, latestText.subtitle_id);
            notice(data.message, false);
          } else if (event === 'error') throw new Error(data.message);
          else if (event === 'done') {
            gotDone = true;
            networkDone = true;
            if (!turnHadSpeech && (finalReply || latestText.spoken_ja || latestText.subtitle_id)) {
              const r = finalReply || latestText;
              showCaptions(r.spoken_ja, r.subtitle_id);
            }
          }
        }
      }
      if (token === epoch && !gotDone) throw new Error('Koneksi balasan terputus. Coba kirim ulang.');
    } catch (error) {
      if (token !== epoch) return;
      stopPlayback();
      settings.continuous = false; $('continuous-input').checked = false; save();
      setState('error');
      notice(turnController.signal.aborted ? 'Waktu tunggu habis. Kamu bisa mencoba lagi.' : error.message);
    } finally {
      clearTimeout(deadline);
      if (token === epoch) {
        controller = null; networkDone = true;
        if (state !== 'error') finishIfReady(token);
      }
    }
  }

  async function startRecording() {
    if (listeningRequested || recording) return;
    interrupt();
    const token = epoch;
    listeningRequested = true;
    $('notice').hidden = true;
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Mikrofon belum didukung di browser ini. Gunakan pesan teks.');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (token !== epoch || !listeningRequested) { stream.getTracks().forEach(t => t.stop()); return; }
      micStream = stream;
      const mimeType = ['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(type => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
      recording = recorder; recordingCancelled = false;
      const chunks = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => { stopRecording(true); recording = null; setState('error'); notice('Rekaman terhenti. Coba nyalakan mikrofon lagi.', false); };
      recorder.onstop = async () => {
        const cancelled = recordingCancelled;
        stopRecording(cancelled); recording = null;
        if (cancelled || token !== epoch) return;
        setState('transcribing');
        try {
          const wav = await convertToWav(new Blob(chunks, { type: recorder.mimeType }));
          if (token !== epoch) return;
          voiceController = new AbortController();
          const timeout = setTimeout(() => voiceController?.abort(), 30000);
          let data;
          try { data = await request('/api/chat/voice', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav, signal: voiceController.signal }); }
          finally { clearTimeout(timeout); voiceController = null; }
          if (token !== epoch) return;
          if (!data.user_text?.trim()) { settings.continuous = false; $('continuous-input').checked = false; save(); setState('idle'); notice('Belum terdengar ucapan. Coba bicara lebih dekat atau ketik pesan.', false); return; }
          $('heard-text').textContent = 'Terdengar: ' + data.user_text;
          $('last-heard').hidden = false;
          $('last-heard').dataset.text = data.user_text;
          await send(data.user_text);
        } catch (error) {
          if (token !== epoch) return;
          settings.continuous = false; $('continuous-input').checked = false; save();
          setState('error'); notice('Ucapan belum berhasil diproses. Coba rekam ulang atau ketik pesan.', false);
        }
      };
      recorder.start(250);
      micContext = new (window.AudioContext || window.webkitAudioContext)();
      const micSource = micContext.createMediaStreamSource(stream), analyser = micContext.createAnalyser();
      analyser.fftSize = 1024; micSource.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      let heard = false, lastVoice = performance.now();
      const started = performance.now();
      function detect() {
        if (recorder.state !== 'recording' || token !== epoch) return;
        analyser.getFloatTimeDomainData(samples);
        let sum = 0; for (const v of samples) sum += v * v;
        if (Math.sqrt(sum / samples.length) > 0.018) { heard = true; lastVoice = performance.now(); }
        if ((heard && performance.now() - lastVoice > 850 && performance.now() - started > 950) || performance.now() - started > 10000 && !heard) { stopRecording(false); return; }
        vadFrame = requestAnimationFrame(detect);
      }
      vadFrame = requestAnimationFrame(detect);
      recordTimer = setTimeout(() => stopRecording(false), 30000);
      setState('listening');
      $('mic-btn').classList.add('recording'); $('mic-btn').setAttribute('aria-pressed', 'true'); $('mic-btn').setAttribute('aria-label', 'Akhiri rekaman');
    } catch (error) {
      if (token !== epoch) return;
      stopRecording(true); recording = null;
      setState('error');
      settings.continuous = false; $('continuous-input').checked = false; save();
      notice(error.name === 'NotAllowedError' ? 'Izin mikrofon belum diberikan. Izinkan di browser atau gunakan pesan teks.' : error.message, false);
    } finally { listeningRequested = false; }
  }
  async function convertToWav(blob) {
    const context = new (window.AudioContext || window.webkitAudioContext)();
    let decoded;
    try { decoded = await context.decodeAudioData(await blob.arrayBuffer()); } finally { await context.close(); }
    if (decoded.duration < 0.15 || decoded.duration > 60) throw new Error('Durasi rekaman tidak sesuai.');
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
    const node = offline.createBufferSource(); node.buffer = decoded; node.connect(offline.destination); node.start();
    const rendered = await offline.startRendering(), samples = rendered.getChannelData(0);
    const buffer = new ArrayBuffer(44 + samples.length * 2), view = new DataView(buffer);
    const word = (offset, text) => [...text].forEach((ch, index) => view.setUint8(offset + index, ch.charCodeAt(0)));
    word(0,'RIFF'); view.setUint32(4,36+samples.length*2,true); word(8,'WAVE'); word(12,'fmt '); view.setUint32(16,16,true); view.setUint16(20,1,true); view.setUint16(22,1,true); view.setUint32(24,16000,true); view.setUint32(28,32000,true); view.setUint16(32,2,true); view.setUint16(34,16,true); word(36,'data'); view.setUint32(40,samples.length*2,true);
    for (let i=0;i<samples.length;i++) { const sample=Math.max(-1,Math.min(1,samples[i]));view.setInt16(44+i*2,sample<0?sample*32768:sample*32767,true); }
    return new Blob([buffer], { type:'audio/wav' });
  }

  async function checkHealth() {
    try {
      const data = await request('/api/health', { signal: AbortSignal.timeout(3000) });
      $('b-openai').textContent = data.openai ? (data.providers_ready ? `LLM siap (${data.providers_ready})` : 'LLM terkonfigurasi') : 'LLM belum diatur';
      $('b-openai').title = data.primary_provider ? `Utama: ${data.primary_provider} (${data.providers_ready || 0}/${data.providers_total || 0} jalur aktif)` : '';
      $('b-openai').className = `badge ${data.openai ? '' : 'bad'}`;
      $('b-sovits').textContent = ['busy','starting'].includes(data.voice) ? 'Menyiapkan suara' : data.sovits ? 'Suara siap' : 'Suara offline';
      $('b-sovits').className = `badge ${data.sovits || ['busy','starting'].includes(data.voice) ? '' : 'bad'}`;
    } catch {
      $('b-openai').textContent = 'Server offline'; $('b-openai').className = 'badge bad';
      $('b-sovits').textContent = 'Periksa server'; $('b-sovits').className = 'badge bad';
    }
  }
  async function history() {
    const [data, memory] = await Promise.all([request('/api/history'), request('/api/memory')]);
    const transcript = $('transcript'); transcript.replaceChildren();
    if (!data.messages.length) { const empty=document.createElement('p');empty.className='empty';empty.textContent='Belum ada percakapan. Mulai dengan cerita atau pertanyaanmu.';transcript.append(empty); }
    for (const message of data.messages) {
      const item=document.createElement('div');item.className='message '+message.role;
      const label=document.createElement('small');label.textContent=message.role==='user'?'Kamu':`Raiden${message.interrupted?' · terputus':''}`;
      const body=document.createElement('div');body.textContent=message.role==='assistant'?(message.spoken_ja||message.content):message.content;
      item.append(label,body);
      if(message.subtitle_id){const id=document.createElement('div');id.className='translation';id.textContent=message.subtitle_id;item.append(id);}
      transcript.append(item);
    }
    const list=$('memory-list');list.replaceChildren();
    for(const fact of memory.facts){const li=document.createElement('li'),span=document.createElement('span'),button=document.createElement('button');span.textContent=fact.content;button.textContent='Hapus';button.setAttribute('aria-label','Hapus ingatan: '+fact.content);button.addEventListener('click',async()=>{try{await request('/api/memory/'+fact.id,{method:'DELETE'});await history();}catch(error){notice(error.message,false);}});li.append(span,button);list.append(li);}
    if(!memory.facts.length){const empty=document.createElement('li');empty.textContent='Belum ada fakta yang disimpan.';list.append(empty);}
  }
  async function loadVoices(){
    try {
      const data = await request('/api/voices');
      const select = $('voice-select');
      const quick = $('quick-voice');
      select.replaceChildren();
      if (quick) quick.replaceChildren();
      for (const voice of data.voices) {
        const option = new Option(voice.label, voice.id);
        option.disabled = !voice.available;
        select.add(option);
        if (quick) {
          const qOpt = new Option(voice.label.replace(' · Jepang', ''), voice.id);
          qOpt.disabled = !voice.available;
          quick.add(qOpt);
        }
      }
      if ([...select.options].some(v => v.value === settings.voice && !v.disabled)) {
        syncVoiceSelectors(settings.voice);
      } else {
        settings.voice = data.default;
        syncVoiceSelectors(data.default);
        save();
      }
    } catch {
      notice('Pilihan suara belum berhasil dimuat. Periksa server.', false);
    }
  }

  function handleVoiceChange(value) {
    interrupt();
    settings.voice = value;
    syncVoiceSelectors(value);
    save();
  }

  $('chat-form').addEventListener('submit',event=>{event.preventDefault();const text=$('chat-input').value.trim();if(text){$('chat-input').value='';send(text);}});
  $('chat-input').addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();$('chat-form').requestSubmit();}});
  $('mic-btn').addEventListener('click',()=>{if(recording?.state==='recording')stopRecording(false);else startRecording();});
  $('stop-btn').addEventListener('click',()=>{settings.continuous=false;$('continuous-input').checked=false;save();interrupt(settings.captionMode==='auto');});
  $('edit-heard').addEventListener('click',()=>{interrupt();$('chat-input').value=$('last-heard').dataset.text||'';$('chat-input').focus();});
  $('retry-btn').addEventListener('click',()=>lastText&&send(lastText));
  $('settings-btn').addEventListener('click',()=>{$('settings-dialog').showModal();});
  $('history-btn').addEventListener('click',()=>{$('history-dialog').showModal();history().catch(error=>notice(error.message,false));});
  document.querySelectorAll('.close-dialog').forEach(button=>button.addEventListener('click',()=>button.closest('dialog').close()));
  document.querySelectorAll('dialog').forEach(dialog=>dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();}}));
  $('voice-select').addEventListener('change',event=>handleVoiceChange(event.target.value));
  $('quick-voice')?.addEventListener('change',event=>handleVoiceChange(event.target.value));
  if ([...$('persona-select').options].some(o => o.value === settings.persona)) $('persona-select').value = settings.persona;
  else { settings.persona = 'ei'; $('persona-select').value = 'ei'; save(); }
  $('persona-select').addEventListener('change',event=>{interrupt();settings.persona=event.target.value;save();});
  $('speed-input').value=settings.speed;
  const speedLabel=()=>{$('speed-value').textContent=Number(settings.speed).toFixed(2).replace('.',',')+'×';};speedLabel();
  $('speed-input').addEventListener('input',event=>{settings.speed=Number(event.target.value);speedLabel();save();});
  $('caption-mode').value=settings.captionMode;
  $('caption-mode').addEventListener('change',event=>{
    settings.captionMode=event.target.value==='always'?'always':'auto';
    save();
    if (settings.captionMode==='always') {
      cancelCaptionHide();
      if ($('caption').hidden) {
        const last = finalReply || (latestText.spoken_ja || latestText.subtitle_id ? latestText : null);
        if (last) showCaptions(last.spoken_ja, last.subtitle_id);
      }
    } else if (state==='idle' && !$('caption').hidden) {
      hideCaptionsSmooth(0, epoch);
    }
  });
  $('sound-enabled').checked=settings.sound;$('sound-enabled').addEventListener('change',event=>{settings.sound=event.target.checked;if(!settings.sound)interrupt();save();});
  $('continuous-input').checked=settings.continuous;$('continuous-input').addEventListener('change',event=>{settings.continuous=event.target.checked;clearTimeout(continuousTimer);save();});
  $('motion-intensity').value=settings.motionIntensity??1;
  $('motion-intensity-value').textContent=Number(settings.motionIntensity??1).toFixed(2).replace('.',',')+'×';
  $('motion-intensity').addEventListener('input',event=>{settings.motionIntensity=Number(event.target.value);$('motion-intensity-value').textContent=settings.motionIntensity.toFixed(2).replace('.',',')+'×';avatar.motionIntensity(settings.motionIntensity);save();});
  $('preview-motion').addEventListener('click',()=>{
    if (!['idle','error'].includes(state)) { notice('Hentikan percakapan terlebih dahulu untuk melihat pratinjau.',false); return; }
    if (!avatar.previewMotion()) { notice('Tunggu sampai avatar selesai dimuat.',false); return; }
    $('settings-dialog').close();
    state = 'idle';
    showCaptions('', '');
    $('notice').hidden = true;
    $('conversation-status').textContent='Pratinjau gerakan';
    $('stop-btn').hidden=false;
    clearTimeout(motionPreviewTimer);
    motionPreviewTimer=setTimeout(()=>{if(state==='idle')setState('idle');},13000);
  });
  $('framing-select').value=settings.framing||'full';$('framing-select').addEventListener('change',event=>{settings.framing=event.target.value;avatar.framing(settings.framing);save();});
  $('quality-select').value=settings.quality;$('quality-select').addEventListener('change',event=>{settings.quality=event.target.value;avatar.quality(settings.quality);save();});
  $('reduced-motion').checked=Boolean(settings.reducedMotion);$('reduced-motion').addEventListener('change',event=>{settings.reducedMotion=event.target.checked;avatar.reducedMotion(settings.reducedMotion);save();});
  $('clear-history').addEventListener('click',async()=>{if(!confirm('Hapus riwayat percakapan? Ingatan yang disimpan tetap ada.'))return;interrupt();try{await request('/api/history/clear',{method:'POST'});await history();showCaptions('','');}catch(error){notice(error.message,false);}});
  $('memory-form').addEventListener('submit',async event=>{event.preventDefault();const content=$('memory-input').value.trim();if(!content)return;try{await request('/api/memory',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({content})});$('memory-input').value='';await history();}catch(error){notice(error.message,false);}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){clearTimeout(continuousTimer);if(recording)interrupt();}});
  window.addEventListener('pagehide',interrupt);
  window.addEventListener('offline',()=>notice('Koneksi jaringan terputus. Layanan AI memerlukan koneksi internet.',false));
  loadVoices();checkHealth();
  const healthTimer=setInterval(()=>{if(!document.hidden)checkHealth();},15000);
  window.addEventListener('pagehide',()=>clearInterval(healthTimer),{once:true});
  window.__raidenDebug={snapshot:()=>({state,epoch,activeTurn,queueLength:audioQueue.length,isPlaying:Boolean(source),playbackCount,speechStartedAt,networkDone,recording:Boolean(recording),voice:settings.voice,persona:settings.persona,captionMode:settings.captionMode,captionVisible:!$('caption').hidden})};
}
