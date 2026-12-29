# Raiden · Percakapan 3D

Companion lokal dengan avatar VRM, percakapan Jepang, subtitle Indonesia tersinkronisasi suara, input mikrofon, serta pilihan suara **Raiden Ei**, **Raiden Makoto**, dan **Raiden Shogun**.

## Menjalankan

Double-click `start_raiden.bat`, lalu buka http://127.0.0.1:8000. Launcher memeriksa kesiapan layanan dan membuka browser ketika server tersedia. Startup suara pertama memerlukan waktu untuk memuat model; badge akan menunjukkan statusnya.

Gunakan `stop_raiden.bat` untuk menghentikan proses aplikasi yang tercatat. Launcher memakai path relatif proyek dan PID beserta waktu pembuatan proses, sehingga tidak menutup semua proses Python di komputer.

Sesudah pembaruan, muat ulang halaman. Jika browser masih menyimpan tampilan lama, gunakan Ctrl+Shift+R.

## Cara memakai

- Ketik pesan lalu Enter atau klik kirim. Shift+Enter membuat baris baru.
- Klik mikrofon untuk mulai. Rekaman berhenti setelah jeda sekitar 1,2 detik sesudah ucapan, atau klik mikrofon lagi. Batas rekaman 30 detik.
- Klik **Hentikan**, kirim pesan berikutnya, atau nyalakan mikrofon untuk menyela pemutaran. Respons lama tidak boleh mengambil alih giliran baru.
- Bila transkrip salah, klik **Ubah ucapan**, perbaiki teksnya, lalu kirim.
- Ganti suara langsung lewat pemilih cepat di pojok kanan atas (**Raiden Ei** / **Raiden Makoto** / **Raiden Shogun**) atau lewat **Pengaturan → Suara Jepang**. **Kepribadian** diatur terpisah dari suara.
- Kamera default menampilkan **Seluruh tubuh**. Pilih **Dekat / percakapan** untuk framing lebih dekat. Scroll untuk zoom, drag untuk orbit.
- Model VRM, animasi manual/otomatis, kualitas render, reduced motion, dan tempo suara tersedia di Pengaturan.
- **Gerakan alami** menghubungkan napas, tumpuan kaki, pinggul, bahu, kepala, tangan, dan jari. Respons mendengarkan berbeda dari gestur berbicara; penekanan mengikuti energi audio dan gaya balasan. Animasi otomatis menunggu percakapan selesai.
- **Pengaturan → Avatar → Pratinjau gerakan** menampilkan contoh mendengarkan, berpikir, dan berbicara selama 13 detik tanpa mengirim chat atau menyalakan mikrofon. Atur **Intensitas gestur** sesuai selera. **Kurangi gerakan avatar** mempertahankan napas kecil dan meniadakan gestur tangan.
- **Riwayat dan ingatan** menampilkan percakapan serta fakta yang tersimpan. Fakta yang keliru bisa dihapus dan diganti.
- Mode **Lanjut mendengarkan** menyalakan rekaman setelah balasan selesai. Mikrofon tidak terus aktif selama karakter berbicara; klik mikrofon untuk menyela. Gunakan headphone untuk mengurangi suara dari speaker masuk ke rekaman.

## Perubahan percakapan

Teks dikirim sebagai stream. Frasa Jepang yang sudah selesai mulai disintesis sambil balasan lain diterima. Browser mengambil WAV biner dan memutarnya berurutan; tidak memakai polling job/base64. Satu worker membatasi inferensi engine agar permintaan tidak berebut model.

Setiap giliran mempunyai ID dan pembatalan. Koneksi provider menggunakan HTTP async dengan connection pooling & pre-warm TLS paralel, mode thinking/reasoning dinonaktifkan per keluarga model (`thinking: {"type": "disabled"}`, `reasoning_effort: "none"/"low"`), batas waktu token pertama (`first_token_timeout_seconds`) agar model yang macet segera dialihkan, serta fallback berlapis lintas **GLM Coding Plan** (`glm-5`, `glm-5.3-flash`, `glm-5.1`, `glm-4.5`) dan **9router** (`gemini/gemini-3-flash-preview`, `cx/gpt-6-luna`, `Codex`, `gemini/gemini-3.5-flash-lite`, `oc/nemotron-3.5-lightning-free`). Prompt persona dan kebijakan statis ditempatkan di awal agar KV-cache provider tetap aktif, sementara waktu WIB dan ingatan ditempatkan di akhir.

Topik percakapan mencakup pengetahuan umum, teknologi, belajar, pekerjaan, kreativitas, dan hubungan. Topik dewasa seperti persetujuan serta kesehatan seksual dijawab secara informatif dan tanpa menghakimi; percakapan erotis eksplisit tidak diaktifkan. Persona mengatur nada bicara, sementara penjelasan mengikuti kebutuhan pertanyaan. Permintaan singkat memakai anggaran keluaran lebih kecil daripada permintaan rinci.

Riwayat aktif dapat memuat hingga 80 pesan, dengan batas 24.000 karakter untuk isi riwayat. Sistem memilih pertukaran terbaru secara utuh agar jawaban lama tetap berpasangan dengan pertanyaannya. Ini batas karakter untuk mengendalikan ukuran permintaan, bukan hitungan token yang persis. Ingatan tersimpan tetap disertakan terpisah. Aplikasi belum menyediakan pencarian web langsung, sehingga berita, harga, atau informasi yang berubah perlu diverifikasi; perubahan prompt tidak membuat model mengetahui segala hal.

Gaya respons `neutral`, `warm`, `gentle`, `curious`, `playful`, atau `serious` memilih preset tempo/sampling dan ekspresi kecil. Makoto mempunyai referensi tersendiri dan satu variasi frasa lembut. Perbedaan gaya tetap bergantung kemampuan model dan bahan referensi; aplikasi tidak menganggap pengubahan pitch sebagai suara Makoto.

Lip-sync memakai bacaan Jepang (termasuk kanji/katakana), energi audio, dan clock audio. Waktu mora masih perkiraan berdasarkan durasi frasa, bukan alignment fonem akurat dari model.

## Akselerasi GPU lokal

Konfigurasi aktif pada mesin ini memakai GTX 1650 dengan CUDA dan presisi penuh. Paket CUDA ditempatkan terpisah di `.runtime/gpu-python/`; venv CPU asli tidak ditimpa. Profil yang sudah diuji tercatat di `.runtime/gpu-ready.json` dan konfigurasi `.runtime/tts-infer-gpu.yaml`.

Launcher memakai profil GPU yang telah divalidasi bila tersedia, dan kembali ke CPU jika proses GPU gagal startup. Untuk memilih CPU secara langsung, jalankan `start_raiden_cpu.bat`. Profil CPU berguna ketika GPU sedang dipakai aplikasi lain. Kapasitas VRAM mesin ini 4 GB, sehingga jangan menaikkan batch inferensi tanpa pengujian.

Setelah pemuatan model GPU, launcher melakukan pemanasan singkat sebelum menyatakan suara siap. Bahan GPU kandidat dengan half precision tidak dipakai sebagai konfigurasi akhir.

## Riwayat dan memori

Penyimpanan baru: `server/data/companion.sqlite3` (SQLite WAL). Saat pertama dijalankan, pesan dari `chat_history.json` dan fakta dari `raiden_memory.json` diimpor bila ada. Berkas JSON asli tetap disimpan dan tidak ditulis ulang. System prompt lama tidak diimpor sebagai instruksi aktif.

Penyimpanan satu giliran memakai transaksi dan revision guard, sehingga hasil lama tidak kembali setelah riwayat dibersihkan. Fakta dideduplikasi, dibatasi 40 fakta terbaru, dan dapat dihapus melalui UI. Ekstraksi otomatis berjalan setiap enam giliran yang selesai.

Backup keadaan sebelum perubahan berada di `backups/before-conversation-upgrade/`. Tutup server sebelum membuat salinan database untuk backup; sertakan file WAL bila menyalin saat server masih aktif.

## Instalasi web di Windows

Python 3.13 digunakan untuk server web/Whisper. `install_web.bat` membuat `.venv` dan memasang `requirements-web.lock.txt`. Launcher otomatis memakai `.venv` bila tersedia; jika belum, memakai Python dari `py`.

```powershell
py -3.13 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements-web.lock.txt
.venv\Scripts\python.exe -B server\check_installation.py
```

`requirements.txt` menunjuk dependensi web. Daftar root engine lama dipertahankan sebagai `requirements-voice-legacy.txt`. Engine GPT-SoVITS tetap menggunakan lingkungan terpisah Python 3.12 pada `GPT-SoVITS/venv`, beserta model yang telah terpasang. Jangan memasang requirements engine ke lingkungan web.

Daftar model/provider dan persona berada di `character_config.yaml`. API key dibaca dari environment variable (`NINEROUTER_API_KEY`, `GLM_API_KEY`/`ZAI_API_KEY`) atau file lokal `character_config.local.yaml` (diabaikan oleh `.gitignore` agar kredensial tidak ikut ter-push ke GitHub). Profil suara berada di `voice_profiles.json`; setiap referensi memerlukan audio Jepang dan transkrip yang sesuai. API key tidak dikirim ke browser.

## Pemeriksaan

```powershell
py -B server\check_installation.py --json
py -B server\test_pipeline.py
py -B -m unittest discover -s tests -v
py -B server\launcher.py status
node tests/natural-motion.mjs
```

Self-check bawaan menguji konfigurasi dan kegagalan suara tiruan; bukan bukti kesiapan provider/engine langsung. Suite regresi memeriksa storage, prompt baru, pembatalan, failover, urutan text/audio, validasi, serta expiry. Bukti pengujian langsung dan sampel suara berada di `docs/audit-2026-11-03/`.

## Struktur

```text
client/app.js                Avatar, satu animation mixer, cache clip, framing responsif
client/natural-motion.js     Postur, gestur percakapan, peredaman gerak dan tumpuan kaki
client/conversation.js       Streaming chat, antrean playback, pembatalan, mic dan UI
client/index.html            Antarmuka dan panel pengaturan
client/vendor/               Dependensi Three.js/VRM lokal beserta lisensinya
server/web_api.py            API, stream event, antrean suara, audio TTL, ASR
server/storage.py            Transaksi percakapan/memori SQLite
server/voices.py             Profil suara, preset gaya, bacaan Jepang/viseme
server/process/llm_funcs/    Provider async, prompt, ekstraksi fakta
server/conversation_policy.py Cakupan topik, porsi jawaban dan pemilihan riwayat
server/launcher.py           Startup/readiness dan penghentian proses milik aplikasi
server/check_installation.py Pemeriksaan dependensi, referensi, dan engine
voice_profiles.json         Pilihan Shogun dan Makoto
character_files/             Referensi dan provenance Makoto
GPT-SoVITS/                  Engine suara dan lingkungan Python 3.12 terpisah
```

## Batas operasi

Server terikat ke loopback 127.0.0.1 untuk penggunaan di komputer ini. Layout mobile dapat diuji melalui ukuran jendela; akses dari ponsel lain membutuhkan konfigurasi jaringan dan konteks aman untuk mikrofon yang terpisah. Jangan mengganti bind address hanya untuk mengatasi masalah layout.

Teks masih tersedia saat TTS gagal. Badge LLM berarti konfigurasi tersedia; kuota/provider baru diketahui ketika permintaan berlangsung. Engine yang sedang mensintesis dilaporkan sibuk agar health polling tidak keliru menandainya offline.

Log startup, error, dan waktu giliran berada di `.runtime/`. Log aplikasi mencatat ID, provider, serta waktu tahap; tidak menuliskan isi chat atau API key secara otomatis. `voice.log` berisi output engine pihak ketiga dan dapat memuat teks sintesis.

## Sumber suara Makoto dan dependensi

Referensi Makoto diambil dari dialog Jepang quest Radiant Sakura, file `vo_SGLQ103_4_makoto_04.wem`, pada dataset [rAVEUK/genshin-voice](https://huggingface.co/datasets/rAVEUK/genshin-voice/viewer/default/train?row=6512). Identitas pembicara/bahasa, transkrip, batas potongan, dan hash tersimpan di `character_files/makoto-source.json`. Referensi ini berbeda dari aset Shogun. Materi karakter/suara berasal dari Genshin Impact/HoYoverse.

Engine: [GPT-SoVITS](https://github.com/RVC-Boss/GPT-SoVITS). Avatar: [three-vrm](https://github.com/pixiv/three-vrm). ASR: [faster-whisper](https://github.com/SYSTRAN/faster-whisper). Fondasi proyek awal: Project Riko oleh Just Rayen.
