import { NaturalMotion, MOTION_BONES } from './natural-motion.js?v=42';
import { initConversation, loadSettings } from './conversation.js?v=42';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { retargetClip } from 'three/addons/utils/SkeletonUtils.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';

// --- State & Globals ---
let currentVrm = null;
let scene, camera, renderer, clock, controls;
let audioContext = null;
let analyser = null;
let isSpeaking = false;
let blinkTimer = 0;
let nextBlinkTime = 3;
let avatarMixer = null;
let modelGeneration = 0, animationGeneration = 0;
const animationCache = new Map();
let playbackClock = null;
let audioBins = new Uint8Array(128);
let currentStyle = 'neutral', conversationState = 'idle';
let naturalMotion = null;
let lastMotionSample = 0;
let speechEnergy = 0;
const faceWeights = { happy: 0, relaxed: 0, sad: 0 };
const preferences = loadSettings();
let reducedMotion = Boolean(preferences.reducedMotion);
let renderQuality = preferences.quality || 'balanced';
let lastRender = 0;
let avatarBounds = null;
let cameraFraming = preferences.framing || 'full';
let mixers = []; // crossfade: {mixer, action, weight, state: 'in'|'full'|'out'}
const bones = {};
const mouseNdc = { x: 0, y: 0 };
// lip-sync state (global — dipakai animate() & playAudioWithLipSync)
const mouth = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
let audioPeak = 0.15;
let visemeTrack = [];
let visemeActive = false;
let visemeTimer = 0;
let visemePer = 0.18; // detik per mora — dikalibrasi dari durasi audio nyata

const DEFAULT_VRM_FALLBACK = '/models/7676592839582261599.vrm';
const MODEL_LABELS = {
  '7676592839582261599.vrm': 'Raiden Ei',
  'raiden-test.vrm': 'Raiden Orchid',
  '1347496417698417678.vrm': 'Raiden Orchid (Alt)',
  '1713259301380921700.vrm': 'Raiden Shogun (Boss)',
  '8543786218800962563.vrm': 'Raiden Dress',
  '716071017220214926.vrm': 'Yae Miko',
};

window.addEventListener('pointermove', (e) => {
  mouseNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
  mouseNdc.y = (e.clientY / window.innerHeight) * 2 - 1;
});

window.addEventListener('error', (e) => {
  const el = document.getElementById('load-error');
  if (el) el.textContent = 'Error: ' + (e.message || e.error);
});
window.addEventListener('unhandledrejection', (e) => {
  const el = document.getElementById('load-error');
  if (el) el.textContent = 'Error: ' + (e.reason?.message || e.reason);
});

// resume audio context pada gesture pertama (kebijakan autoplay browser)
['pointerdown', 'keydown'].forEach((ev) =>
  window.addEventListener(ev, () => {
    if (audioContext && audioContext.state === 'suspended') {
      audioContext.resume().catch(() => {});
    }
  }, { passive: true })
);

// --- Init Three.js Scene ---
function initScene() {
  const container = document.getElementById('canvas-container');
  clock = new THREE.Clock();

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xffffff);

  camera = new THREE.PerspectiveCamera(30, container.clientWidth / Math.max(1, container.clientHeight), 0.05, 30);
  camera.position.set(0.0, 1.30, 1.45);

  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setSize(container.clientWidth, container.clientHeight, false);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, renderQuality === 'high' ? 2 : renderQuality === 'low' ? 1 : 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0.0, 1.3, 0.0);
  controls.enablePan = false;
  controls.minDistance = 0.5;
  controls.maxDistance = 8.0;
  controls.update();

  const light = new THREE.DirectionalLight(0xffffff, 1.5);
  light.position.set(1.0, 2.0, 1.0).normalize();
  scene.add(light);

  const ambient = new THREE.AmbientLight(0xffffff, 0.8);
  scene.add(ambient);

  window.addEventListener('resize', onWindowResize);
  const syncViewport = () => { document.documentElement.style.setProperty('--app-height', (window.visualViewport?.height || innerHeight) + 'px'); onWindowResize(); };
  window.visualViewport?.addEventListener('resize', syncViewport);
  syncViewport();
  const observer = new ResizeObserver(onWindowResize);
  observer.observe(container);
  observer.observe(document.getElementById('bottom-bar'));
}

function fitAvatar() {
  if (!avatarBounds || !currentVrm) return;
  const container = document.getElementById('canvas-container');
  const width = Math.max(1, container.clientWidth), height = Math.max(1, container.clientHeight);
  const aspect = width / height;
  const center = avatarBounds.getCenter(new THREE.Vector3());
  const size = avatarBounds.getSize(new THREE.Vector3());
  const topReserve = width < 600 ? 95 : 85;
  const bottomReserve = Math.max(width < 600 ? 140 : 155, document.getElementById('bottom-bar').offsetHeight + 30);
  const available = Math.max(0.35, (height - topReserve - bottomReserve) / height);
  const tangent = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  let targetY, distance;
  if (cameraFraming === 'portrait') {
    const head = new THREE.Vector3(); bones.head?.getWorldPosition(head);
    targetY = head.y - size.y * 0.15;
    distance = Math.max(size.y * 0.7 / (2 * tangent * available), size.x / (2 * tangent * aspect * 0.9));
  } else {
    distance = Math.max(size.y / (2 * tangent * available), size.x / (2 * tangent * aspect * 0.88)) * 1.04;
    targetY = center.y - (bottomReserve - topReserve) / (2 * height) * size.y / available;
  }
  const direction = camera.position.clone().sub(controls.target).normalize();
  if (!Number.isFinite(direction.x) || direction.lengthSq() < 0.1) direction.set(0, 0, 1);
  controls.target.set(center.x, targetY, center.z);
  camera.position.copy(controls.target).addScaledVector(direction, distance);
  controls.update();
}

function onWindowResize() {
  const container = document.getElementById('canvas-container');
  if (!renderer || !camera || !container.clientHeight) return;
  const width = container.clientWidth, height = container.clientHeight;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
  fitAvatar();
}

// --- Bones helper ---
function grabBones(vrm) {
  for (const name of MOTION_BONES) bones[name] = vrm.humanoid?.getNormalizedBoneNode(name) || null;
}

// Natural A-pose: lower the arms from T-pose.
// Sign auto-detected: try both, keep the one putting the hand below the shoulder.
function applyRestPose(vrm) {
  vrm.update(0);
  for (const side of ['left', 'right']) {
    const arm = bones[side + 'UpperArm'];
    const hand = bones[side + 'Hand'];
    if (!arm || !hand) continue;

    const test = (sign) => {
      arm.rotation.set(0, 0, sign * 1.15);
      vrm.update(0);
      const handY = new THREE.Vector3();
      hand.getWorldPosition(handY);
      return handY.y;
    };
    arm.rotation.set(0, 0, 0);
    vrm.update(0);
    const shoulderY = new THREE.Vector3();
    arm.getWorldPosition(shoulderY);

    const downSign = test(-1) < test(1) ? -1 : 1;
    arm.rotation.set(0.025, 0, downSign * (1.36 + Math.random() * 0.015));
    const forearm = bones[side + 'LowerArm'];
    if (forearm) forearm.rotation.set(0, downSign * 0.18, 0);
  }
  vrm.update(0);
}

// --- Load VRM Model ---
function loadVRM(url, revoke = false) {
  const generation = ++modelGeneration;
  ++animationGeneration;
  document.getElementById('load-error').textContent = '';
  document.getElementById('load-retry').hidden = true;
  const status = document.getElementById('load-status');
  const loader = new GLTFLoader();
  loader.crossOrigin = 'anonymous';
  loader.register((parser) => new VRMLoaderPlugin(parser));

  status.textContent = 'Loading Avatar...';
  document.getElementById('loading-screen').style.display = 'flex';
  document.getElementById('loading-screen').style.opacity = '1';

  loader.load(
    url,
    (gltf) => {
      if (revoke) URL.revokeObjectURL(url);
      if (generation !== modelGeneration) { VRMUtils.deepDispose(gltf.scene); return; }
      const vrm = gltf.userData.vrm;
      if (!vrm) {
        document.getElementById('load-error').textContent = 'Berkas ini bukan model VRM yang didukung.';
        document.getElementById('load-retry').hidden = false;
        return;
      }

      if (avatarMixer) { avatarMixer.stopAllAction(); avatarMixer.uncacheRoot(currentVrm.scene); }
      if (currentVrm) {
        scene.remove(currentVrm.scene);
        VRMUtils.deepDispose(currentVrm.scene);
      }
      mixers = [];
      currentAnim = null;
      naturalMotion = null;
      animationCache.clear();
      avatarMixer = new THREE.AnimationMixer(vrm.scene);
      avatarMixer.addEventListener('finished', event => {
        const entry = mixers.find(m => m.action === event.action);
        if (entry) entry.state = 'out';
      });

      VRMUtils.removeUnnecessaryVertices(gltf.scene);
      VRMUtils.combineSkeletons(gltf.scene);

      currentVrm = vrm;
      scene.add(vrm.scene);
      VRMUtils.rotateVRM0(vrm);
      grabBones(vrm);
      pickSmileExpression();
      applyRestPose(vrm);
      naturalMotion = new NaturalMotion(vrm, { intensity: preferences.motionIntensity ?? 1 });
      vrm.scene.updateMatrixWorld(true);
      avatarBounds = new THREE.Box3().setFromObject(vrm.scene);
      const rawHip = vrm.humanoid?.getRawBoneNode('hips');
      rawHipRest = rawHip ? rawHip.position.clone() : null;

      const head = bones.head;
      if (head) {
        const headPos = new THREE.Vector3();
        head.getWorldPosition(headPos);
        camera.position.set(0.0, headPos.y + 0.10, 1.45);
        controls.target.set(0.0, headPos.y - 0.10, 0.0);
        controls.update();
        onWindowResize();
      }

      document.getElementById('loading-screen').style.opacity = '0';
      document.getElementById('loading-screen').style.display = 'none';

      if (!greeted && animationFiles.includes(GREETING_FILE)) {
        greeted = true;
        mode = 'greeting';
        playVRMA(GREETING_FILE, { once: true, onEnd: () => { mode = 'idle'; idleGap = 0; } });
      } else if (autoMode) {
        greeted = true;
        mode = 'idle';
        idleGap = 0;
      } else if (currentAnim) {
        playVRMA(currentAnim);
      }
    },
    (progress) => {
      if (progress.total > 0) {
        status.textContent = `Loading: ${Math.round((progress.loaded / progress.total) * 100)}%`;
      }
    },
    (error) => {
      if (revoke) URL.revokeObjectURL(url);
      if (generation !== modelGeneration) return;
      console.warn('VRM load failed:', error);
      if (url !== DEFAULT_VRM_FALLBACK) {
        loadVRM(DEFAULT_VRM_FALLBACK);
      } else {
        status.textContent = 'Avatar belum berhasil dimuat.';
        document.getElementById('load-error').textContent = 'Periksa file model lalu coba muat ulang.';
        document.getElementById('load-retry').hidden = false;
        if (currentVrm) document.getElementById('loading-screen').style.display = 'none';
      }
    }
  );
}

// --- Animations (VRMA native + FBX Mixamo retarget) + auto-rotate ---
let animationFiles = [];
let currentAnim = null;
let autoMode = true;
let autoIndex = 0;
let mode = 'idle';          // 'greeting' | 'anim' | 'idle' | 'speech' | 'manual'
let greeted = false;
let idleGap = 0;
let pendingEnd = null;
const GREETING_FILE = 'hello_wave.vrma';
const IDLE_FILE = 'Idle.vrma';
const AUTO_IDLE_SEC = 4.5;
const FADE_SEC = 0.8;

const MIXAMO_MAP = {
  'mixamorig:Hips': 'hips',
  'mixamorig:Spine': 'spine',
  'mixamorig:Spine1': 'chest',
  'mixamorig:Spine2': 'upperChest',
  'mixamorig:Neck': 'neck',
  'mixamorig:Head': 'head',
  'mixamorig:HeadTop_End': 'head',
  'mixamorig:LeftShoulder': 'leftShoulder',
  'mixamorig:LeftArm': 'leftUpperArm',
  'mixamorig:LeftForeArm': 'leftLowerArm',
  'mixamorig:LeftHand': 'leftHand',
  'mixamorig:RightShoulder': 'rightShoulder',
  'mixamorig:RightArm': 'rightUpperArm',
  'mixamorig:RightForeArm': 'rightLowerArm',
  'mixamorig:RightHand': 'rightHand',
  'mixamorig:LeftUpLeg': 'leftUpperLeg',
  'mixamorig:LeftLeg': 'leftLowerLeg',
  'mixamorig:LeftFoot': 'leftFoot',
  'mixamorig:LeftToeBase': 'leftToes',
  'mixamorig:RightUpLeg': 'rightUpperLeg',
  'mixamorig:RightLeg': 'rightLowerLeg',
  'mixamorig:RightFoot': 'rightFoot',
  'mixamorig:RightToeBase': 'rightToes',
  // fingers
  'mixamorig:LeftHandThumb1': 'leftThumbMetacarpal',
  'mixamorig:LeftHandThumb2': 'leftThumbProximal',
  'mixamorig:LeftHandThumb3': 'leftThumbDistal',
  'mixamorig:LeftHandIndex1': 'leftIndexProximal',
  'mixamorig:LeftHandIndex2': 'leftIndexMiddle',
  'mixamorig:LeftHandIndex3': 'leftIndexDistal',
  'mixamorig:LeftHandMiddle1': 'leftMiddleProximal',
  'mixamorig:LeftHandMiddle2': 'leftMiddleMiddle',
  'mixamorig:LeftHandMiddle3': 'leftMiddleDistal',
  'mixamorig:LeftHandRing1': 'leftRingProximal',
  'mixamorig:LeftHandRing2': 'leftRingMiddle',
  'mixamorig:LeftHandRing3': 'leftRingDistal',
  'mixamorig:LeftHandPinky1': 'leftLittleProximal',
  'mixamorig:LeftHandPinky2': 'leftLittleMiddle',
  'mixamorig:LeftHandPinky3': 'leftLittleDistal',
  'mixamorig:RightHandThumb1': 'rightThumbMetacarpal',
  'mixamorig:RightHandThumb2': 'rightThumbProximal',
  'mixamorig:RightHandThumb3': 'rightThumbDistal',
  'mixamorig:RightHandIndex1': 'rightIndexProximal',
  'mixamorig:RightHandIndex2': 'rightIndexMiddle',
  'mixamorig:RightHandIndex3': 'rightIndexDistal',
  'mixamorig:RightHandMiddle1': 'rightMiddleProximal',
  'mixamorig:RightHandMiddle2': 'rightMiddleMiddle',
  'mixamorig:RightHandMiddle3': 'rightMiddleDistal',
  'mixamorig:RightHandRing1': 'rightRingProximal',
  'mixamorig:RightHandRing2': 'rightRingMiddle',
  'mixamorig:RightHandRing3': 'rightRingDistal',
  'mixamorig:RightHandPinky1': 'rightLittleProximal',
  'mixamorig:RightHandPinky2': 'rightLittleMiddle',
  'mixamorig:RightHandPinky3': 'rightLittleDistal',
};

let rawHipRest = null;

// Convert Mixamo hip track (centimeters, absolute) to VRM meters + rest offset
function fixFbxClip(clip, srcClip) {
  if (!rawHipRest || !currentVrm) return clip;
  const hipsName = currentVrm.humanoid?.getRawBoneNode('hips')?.name;
  if (!hipsName) return clip;
  const srcTrack = srcClip.tracks.find((t) => t.name === 'mixamorig:Hips.position');
  if (!srcTrack) return clip;
  const s0 = [srcTrack.values[0], srcTrack.values[1], srcTrack.values[2]];
  for (const track of clip.tracks) {
    if (track.name !== hipsName + '.position') continue;
    const v = track.values;
    for (let i = 0; i < v.length; i += 3) {
      v[i] = rawHipRest.x + (v[i] - s0[0]) * 0.01;
      v[i + 1] = rawHipRest.y + (v[i + 1] - s0[1]) * 0.01;
      v[i + 2] = rawHipRest.z + (v[i + 2] - s0[2]) * 0.01;
    }
  }
  return clip;
}

function playClipOnVrm(clip, opts = {}) {
  const action = avatarMixer.clipAction(clip);
  mixers = mixers.filter(entry => entry.action !== action);
  for (const entry of mixers) { entry.state = 'out'; entry.onEnd = null; }
  action.reset().setEffectiveWeight(0).play();
  action.setLoop(opts.once ? THREE.LoopOnce : THREE.LoopRepeat, opts.once ? 1 : Infinity);
  action.clampWhenFinished = Boolean(opts.once);
  mixers.push({ action, weight: 0, state: 'in', elapsed: 0, maxDur: opts.maxDur || 0, onEnd: opts.onEnd });
}

function finishEntryNow(entry) {
  if (entry.state === 'dead') return;
  entry.state = 'dead';
  entry.action.stop();
  const callback = entry.onEnd;
  entry.onEnd = null;
  if (callback) callback();
}

function animPlaying() { return mixers.some(entry => entry.state !== 'dead' && entry.state !== 'out'); }
function fadeOutAllAnims() {
  for (const entry of mixers) { entry.state = 'out'; entry.onEnd = null; }
}

async function playVRMA(name, opts = {}) {
  const generation = ++animationGeneration;
  const model = currentVrm;
  currentAnim = name;
  idleGap = 0;
  if (!name || !model || reducedMotion) { fadeOutAllAnims(); return; }
  try {
    const key = model.scene.uuid + ':' + name;
    let clip = animationCache.get(key);
    if (!clip) {
      if (name.toLowerCase().endsWith('.fbx')) {
        const root = await new FBXLoader().loadAsync('/animations/' + encodeURIComponent(name));
        if (!root.animations.length) return;
        const names = {};
        for (const [mixamo, human] of Object.entries(MIXAMO_MAP)) {
          const bone = model.humanoid?.getRawBoneNode(human);
          if (bone) names[mixamo] = bone.name;
        }
        clip = retargetClip(model.scene, root, root.animations[0], { names, preserveHipPosition: false });
        if (generation !== animationGeneration || model !== currentVrm) return;
        fixFbxClip(clip, root.animations[0]);
      } else {
        const { VRMAnimationLoaderPlugin, createVRMAnimationClip } = await import('@pixiv/three-vrm-animation');
        const loader = new GLTFLoader();
        loader.register(parser => new VRMAnimationLoaderPlugin(parser));
        const gltf = await loader.loadAsync('/animations/' + encodeURIComponent(name));
        if (generation !== animationGeneration || model !== currentVrm) return;
        const vrma = gltf.userData.vrmAnimations?.[0];
        if (!vrma) throw new Error('Clip animasi kosong');
        clip = createVRMAnimationClip(vrma, model);
      }
      if (!clip || clip.duration < 0.02) throw new Error('Durasi animasi tidak valid');
      animationCache.set(key, clip);
    }
    if (generation === animationGeneration && model === currentVrm) playClipOnVrm(clip, opts);
  } catch (error) {
    if (generation !== animationGeneration) return;
    console.warn('Animasi belum tersedia:', name, error);
    currentAnim = null;
    mode = 'idle';
  }
}

// Auto state machine: idle 4.5s -> play anim once -> idle 4.5s -> next ... (greeting & idle excluded)
function autoPlaylist() {
  return animationFiles.filter((f) => f !== GREETING_FILE && f !== IDLE_FILE);
}

function updateAutoState(delta) {
  if (!autoMode || !currentVrm || mode === 'speech' || conversationState !== 'idle' || naturalMotion?.previewing) return;
  // jika ada animasi auto (bukan idle) yang sedang jalan, tunggu
  const hasNonIdleAnim = mixers.some(m => (m.state === "in" || m.state === "full") && currentAnim !== IDLE_FILE);
  if (hasNonIdleAnim) return;
  idleGap += delta;
  if (idleGap < AUTO_IDLE_SEC) return;
  idleGap = 0;

  const list = autoPlaylist();
  if (!list.length) return;
  autoIndex = (autoIndex + 1) % list.length;
  playVRMA(list[autoIndex], {
    once: true,
    onEnd: () => { mode = 'idle'; idleGap = 0; },
  });
}

// --- Animation Loop ---
function animate(now = performance.now()) {
  requestAnimationFrame(animate);
  if (document.hidden) { clock.getDelta(); return; }
  const fps = renderQuality === 'low' || reducedMotion ? 30 : 60;
  if (now - lastRender < 1000 / fps - 1) return;
  lastRender = now;
  const delta = Math.min(clock.getDelta(), 0.08);
  if (!reducedMotion) updateAutoState(delta);
  if (currentVrm) {
    naturalMotion?.restoreBase();
    for (const entry of mixers) {
      entry.elapsed += delta;
      if (entry.state === 'in') {
        entry.weight = Math.min(1, entry.weight + delta / FADE_SEC);
        if (entry.weight === 1) entry.state = 'full';
      } else if (entry.state === 'out') {
        entry.weight = Math.max(0, entry.weight - delta / FADE_SEC);
      }
      if ((entry.state === 'out' && entry.weight === 0) || (entry.maxDur && entry.elapsed > entry.maxDur)) {
        finishEntryNow(entry);
        continue;
      }
      entry.action.setEffectiveWeight(entry.weight);
    }
    mixers = mixers.filter(entry => entry.state !== 'dead');
    avatarMixer?.update(delta);
    const externalWeight = Math.min(1, mixers.reduce((sum, entry) => sum + entry.weight, 0));
    naturalMotion?.step(delta, { state: conversationState, speaking: isSpeaking, style: currentStyle,
      energy: speechEnergy, gaze: mouseNdc, externalWeight, reducedMotion });
    blinkTimer += delta;
    if (blinkTimer > nextBlinkTime) {
      const progress = (blinkTimer - nextBlinkTime) / 0.16;
      setExpression('blink', progress < 1 ? Math.sin(progress * Math.PI) : 0);
      if (progress >= 1) { blinkTimer = 0; nextBlinkTime = Math.random() < 0.22 ? 0.32 : (2.1 + Math.random() * 3.4); }
    }
    const desired = {
      happy: isSpeaking && ['warm', 'playful'].includes(currentStyle) ? 0.26 : isSpeaking && currentStyle === 'gentle' ? 0.10 : 0,
      relaxed: isSpeaking && currentStyle === 'gentle' ? 0.28 : isSpeaking && ['warm', 'curious', 'playful'].includes(currentStyle) ? 0.14 : conversationState === 'listening' ? 0.10 : 0,
      sad: isSpeaking && currentStyle === 'serious' ? 0.09 : 0,
    };
    for (const name of Object.keys(faceWeights)) {
      faceWeights[name] += (desired[name] - faceWeights[name]) * Math.min(1, delta * 4);
      if (currentVrm.expressionManager?.getExpression(name)) setExpression(name, faceWeights[name]);
    }
    updateLipSync(delta);

    currentVrm.update(delta);
    if (naturalMotion && now - lastMotionSample > 250) {
      lastMotionSample = now;
      const metrics = { ...naturalMotion.metrics, rawFootDriftMm: naturalMotion.rawFootDriftMm(), style: naturalMotion.style, reduced: reducedMotion,
        joints: Object.fromEntries(['hips','spine','head','leftUpperArm','rightUpperArm','leftLowerArm','rightLowerArm'].filter(name=>bones[name]).map(name=>[name,bones[name].quaternion.toArray().map(v=>Math.round(v*10000)/10000)])) };
      document.getElementById('canvas-container').dataset.motion = JSON.stringify(metrics);
      document.getElementById('canvas-container').dataset.motionState = metrics.state;
      document.getElementById('canvas-container').dataset.motionGesture = metrics.gesture;
    }
  }

  controls.update();
  renderer.render(scene, camera);
}

// Smooth lip-sync: viseme A/I/U/E/O dari teks + volume adaptif
// (state global: mouth, visemeTrack, visemeActive, visemeTimer)
function updateLipSync(delta) {
  let tAa = 0, tIh = 0, tOu = 0, tEe = 0, tOh = 0;
  speechEnergy = 0;
  if (isSpeaking && analyser) {
    const data = audioBins;
    analyser.getByteFrequencyData(data);
    const n = data.length;
    let low = 0, mid = 0, high = 0, all = 0;
    const nLow = Math.floor(n * 0.3), nMid = Math.floor(n * 0.35);
    for (let i = 0; i < n; i++) {
      const v = data[i];
      all += v;
      if (i < nLow) low += v;
      else if (i < nLow + nMid) mid += v;
      else high += v;
    }
    const level = all / n / 255;
    audioPeak = Math.max(audioPeak * 0.995, level, 0.12);
    const norm = Math.min(1.3, level / audioPeak);
    speechEnergy = Math.min(1, norm);

    if (visemeActive && visemeTrack.length) {
      // mode viseme: 70% awal = vokal, 30% akhir = BIBIR RAPAT (konsonan tertutup alami)
      visemeTimer = playbackClock ? Math.max(0, audioContext.currentTime - playbackClock.start) : visemeTimer + delta;
      const idx = Math.min(visemeTrack.length - 1, Math.floor(visemeTimer / visemePer));
      const tInSlot = (visemeTimer % visemePer) / visemePer;
      const v = tInSlot < 0.7 ? visemeTrack[idx] : null;
      const open = norm > 0.10 ? Math.min(0.38, norm * 0.36) : 0;
      tAa = v === "aa" ? open : 0;
      tIh = v === "ih" ? open * 0.55 : 0;
      tOh = v === "oh" ? open * 0.75 : 0;
      tOu = v === "ou" ? open * 0.65 : 0;
      tEe = v === "ee" ? open * 0.6 : 0;
    } else {
      const speaking = norm > 0.25 ? 1 : 0.35;
      low = low / (nLow || 1) / 255 / Math.max(audioPeak, 0.001);
      mid = mid / (nMid || 1) / 255 / Math.max(audioPeak, 0.001);
      high = high / (n - nLow - nMid || 1) / 255 / Math.max(audioPeak, 0.001);
      tAa = Math.min(0.38, (0.12 + low * 0.45) * speaking * norm);
      tIh = Math.min(0.22, mid * 0.38 * speaking * norm);
      tOh = Math.min(0.28, high * 0.45 * speaking * norm);
    }
  }

  // transisi mulut: buka halus, tutup lebih tegas supaya bibir benar-benar rapat antar suku kata
  const kAttack = Math.min(1, delta * 7);
  const kRelease = Math.min(1, delta * 4.5);
  const targets = { aa: tAa, ih: tIh, ou: tOu, ee: tEe, oh: tOh };
  for (const k of Object.keys(targets)) {
    mouth[k] += (targets[k] - mouth[k]) * (targets[k] > mouth[k] ? kAttack : kRelease);
    setExpression(k, mouth[k]);
  }
}


function setExpression(name, val) {
  if (!currentVrm || !currentVrm.expressionManager) return;
  currentVrm.expressionManager.setValue(name, val);
}

// Pilih ekspresi senyum bibir-rapat terbaik yang dimiliki model (nonaktif — model ini
// semua ekspresi senyumnya ikut membuka mulut, jadi senyum dimatikan agar bibir rapat)
let smileExpr = null;
function pickSmileExpression() {
  smileExpr = null;
}

// The conversation controller owns playback and cancellation; the avatar follows its audio clock.
async function initModels() {
  const select = document.getElementById('model-select');
  const animSelect = document.getElementById('anim-select');
  try {
    const response = await fetch('/api/models', { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error('Daftar model belum tersedia');
    const data = await response.json();
    animationFiles = data.animations || [];
    animSelect.replaceChildren(new Option('Rotasi animasi otomatis', 'auto'), new Option('Gerakan alami saja', 'natural'));
    for (const name of animationFiles) animSelect.add(new Option(name.replace('.vrma', '').replaceAll('_', ' '), name));
    const savedAnim = preferences.animMode === 'natural' ? 'natural' : 'auto';
    animSelect.value = savedAnim;
    autoMode = savedAnim === 'auto';
    const orderedModels = data.preferred && data.models.includes(data.preferred)
      ? [data.preferred, ...data.models.filter(m => m !== data.preferred)]
      : data.models;
    select.replaceChildren();
    for (const name of orderedModels) {
      const label = MODEL_LABELS[name] || (name.includes('raiden') ? 'Raiden' : 'Avatar ' + name.replace('.vrm', '').slice(-6));
      select.add(new Option(label, name));
    }
    const savedModel = preferences.defaultsVer >= 2 && preferences.model && orderedModels.includes(preferences.model)
      ? preferences.model
      : data.preferred;
    select.value = savedModel;
    if (savedModel) loadVRM('/models/' + encodeURIComponent(savedModel));
    else throw new Error('Belum ada file avatar di client/models');
  } catch (error) {
    document.getElementById('load-error').textContent = error.message;
    document.getElementById('load-retry').hidden = false;
  }
}

initScene();
initModels();
animate();
initConversation({
  audioStart({ ctx, analyser: node, source, buffer, visemes, style, gesture }) {
    audioContext = ctx;
    analyser = node;
    audioBins = new Uint8Array(node.frequencyBinCount);
    isSpeaking = true;
    currentStyle = style;
    visemeTrack = visemes || [];
    visemeActive = visemeTrack.length > 0;
    visemePer = visemeTrack.length ? buffer.duration / visemeTrack.length : 0.15;
    playbackClock = { start: ctx.currentTime };
    if (mixers.length) fadeOutAllAnims();
    naturalMotion?.phrase(style, gesture);
    mode = 'speech';
  },
  audioStop() { isSpeaking = false; visemeActive = false; playbackClock = null; mode = 'idle'; idleGap = 0; },
  state(state) {
    conversationState = state;
    naturalMotion?.setState(state);
    if (state !== 'idle' && state !== 'error') {
      ++animationGeneration;
      fadeOutAllAnims();
      currentAnim = null;
      idleGap = 0;
    }
  },
  motionIntensity(value) { preferences.motionIntensity = value; naturalMotion?.setIntensity(value); },
  previewMotion() {
    if (!naturalMotion) return false;
    ++animationGeneration;
    fadeOutAllAnims();
    currentAnim = null;
    idleGap = 0;
    naturalMotion.preview();
    return true;
  },
  cancelMotionPreview() { naturalMotion?.cancelPreview(); },
  quality(value) {
    renderQuality = value;
    renderer.setPixelRatio(Math.min(devicePixelRatio, value === 'high' ? 2 : value === 'low' ? 1 : 1.5));
    onWindowResize();
  },
  framing(value) { cameraFraming = value; fitAvatar(); },
  reducedMotion(value) { reducedMotion = value; if (value) { fadeOutAllAnims(); currentAnim = null; } },
});
document.getElementById('file-vrm').addEventListener('change', event => {
  const file = event.target.files[0];
  if (!file) return;
  if (file.size > 80 * 1024 * 1024 || !file.name.toLowerCase().endsWith('.vrm')) {
    alert('Pilih file .vrm berukuran maksimal 80 MB.'); return;
  }
  loadVRM(URL.createObjectURL(file), true);
});
document.getElementById('upload-vrm').addEventListener('click', () => document.getElementById('file-vrm').click());
document.getElementById('model-select').addEventListener('change', event => {
  const value = event.target.value;
  preferences.model = value;
  try { localStorage.setItem('raiden.settings', JSON.stringify({ ...loadSettings(), model: value })); } catch {}
  loadVRM('/models/' + encodeURIComponent(value));
});
document.getElementById('anim-select').addEventListener('change', event => {
  const value = event.target.value;
  autoMode = value === 'auto';
  idleGap = 0;
  mode = value === 'natural' || value === 'auto' ? 'idle' : 'manual';
  if (mode === 'idle') {
    preferences.animMode = value;
    try { localStorage.setItem('raiden.settings', JSON.stringify({ ...loadSettings(), animMode: value })); } catch {}
    ++animationGeneration;
    fadeOutAllAnims();
    currentAnim = null;
  } else {
    const loopClip = /^(loop|idle)/i.test(value);
    playVRMA(value, { once: !loopClip, onEnd: loopClip ? null : () => { mode = 'idle'; currentAnim = null; } });
  }
});
document.getElementById('load-retry').addEventListener('click', initModels);

window.__raidenAvatarMetrics = () => { const c = document.getElementById('canvas-container'), box = renderer.domElement.getBoundingClientRect(); return { viewport: [document.documentElement.clientWidth, document.documentElement.clientHeight], container: [c.clientWidth, c.clientHeight], canvasCss: [box.width, box.height], framing: cameraFraming, aspect: camera.aspect }; };
