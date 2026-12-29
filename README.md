# ⚡ Raiden · AI 3D Voice Companion

Companion AI 3D lokal berbasis **Three.js + VRM**, percakapan **suara Jepang autentik** (**Raiden Ei**, **Raiden Makoto**, dan **Raiden Shogun**), **subtitle Indonesia tersinkronisasi audio**, **input suara mikrofon (Whisper ASR)**, **gerakan tubuh penuh yang hidup**, serta **routing LLM super cepat tanpa mode thinking** dengan rantai fallback otomatis lintas **GLM Coding Plan** dan **9router**.

<p align="center">
  <img src="docs/screenshots/raiden-demo.gif" alt="Demo Animasi Live Raiden AI 3D Companion" width="100%" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.13-3776AB?logo=python&logoColor=white" alt="Python 3.13" />
  <img src="https://img.shields.io/badge/FastAPI-Streaming%20SSE-009688?logo=fastapi&logoColor=white" alt="FastAPI SSE" />
  <img src="https://img.shields.io/badge/Three.js-VRM%203D-000000?logo=threedotjs&logoColor=white" alt="Three.js VRM" />
  <img src="https://img.shields.io/badge/TTS-GPT--SoVITS%20v2-644279" alt="GPT-SoVITS v2" />
  <img src="https://img.shields.io/badge/ASR-Faster--Whisper-4B32C3" alt="Faster-Whisper" />
  <img src="https://img.shields.io/badge/Pyrefly-0%20Errors-2E8B57" alt="Pyrefly 0 Errors" />
</p>

---

## 🎬 Demo Percakapan Live, Gestur & Subtitle Otomatis

<p align="center">
  <img src="docs/screenshots/raiden-speaking.gif" alt="Demo Percakapan Live Raiden dengan Gestur dan Subtitle Hilang Otomatis" width="100%" />
</p>

## 🖼️ Galeri Tampilan Aplikasi

| Tampilan Utama Desktop (Full HD) | Pengaturan Suara, Subtitle & Avatar |
| :---: | :---: |
| ![Tampilan Desktop Raiden](docs/screenshots/app-desktop.png) | ![Panel Pengaturan Raiden](docs/screenshots/settings-panel.png) |

<p align="center">
  <img src="docs/screenshots/mobile-view.png" alt="Tampilan Mobile Responsif Raiden AI 3D" width="320" />
</p>

---

## ✨ Fitur Utama

- **🎙️ 3 Pilihan Suara Jepang Autentik & Avatar Default Raiden Ei (1-Klik Ganti Suara)**
  - **Raiden Ei · Jepang *(Default)*** — suara Ei yang hangat, tenang, dan personal (sumber resmi bagian `#Ei`, terverifikasi Whisper ASR), dipasangkan secara default dengan **kepribadian Raiden Ei** dan **model 3D kimono klasik Raiden Ei**.
  - **Raiden Makoto · Jepang** — suara lembut, anggun, dan bijaksana dari dialog *Radiant Sakura* (`row=6512`).
  - **Raiden Shogun · Jepang** — suara tegas, berwibawa, dan khas Shogun.
  - Dilengkapi **pemilih suara cepat di pojok kanan atas** (tersinkronisasi 2 arah dengan Pengaturan) serta pilihan **Kepribadian** independen (`Raiden Ei`, `Raiden Makoto`, `Raiden Shogun`).
- **⚡ Respon AI Super Cepat + Fallback 9 Model Lintas Provider**
  - Mode `thinking/reasoning` dinonaktifkan per keluarga model (`thinking: {"type": "disabled"}`, `reasoning_effort: "none"/"low"`) untuk memangkas jeda 3–8 detik menjadi **~0,9–1,2 detik TTFT** dan **~2–3 detik total**.
  - **Failover otomatis berbasis TTFT** (`first_token_timeout_seconds: 4.5s`): jika satu model macet atau rate-limit, langsung beralih ke jalur berikutnya tanpa menunggu lama.
  - **Connection pooling + TLS pre-warm paralel** saat startup untuk kedua endpoint (**GLM Coding Plan** & **9router**), plus prefix system prompt yang ramah KV-cache.
- **🔊 Sinkronisasi Penuh Teks & Suara + Subtitle Hilang Otomatis**
  - Frasa Jepang pertama langsung masuk sintesis GPT-SoVITS begitu selesai di-stream (audio pertama siap dalam **~1,9–3,3 detik** di GPU CUDA).
  - Di browser, kemunculan teks Jepang & terjemahan Indonesia terkunci ke `audioContext.currentTime / buffer.duration` (60 fps) bersama **lip-sync viseme vokal Jepang** dan klip berikutnya sudah di-decode paralel di background.
  - **Mode Tampilan Subtitle** di **Pengaturan → Suara dan percakapan**: secara default (**Hilang otomatis setelah selesai bicara**), kotak subtitle langsung memudar bersih begitu suara selesai agar tampilan karakter 3D tetap lega — atau pilih **Tampil terus di layar** bila ingin teks terakhir tetap bertahan. Semua teks percakapan tetap tersimpan di tombol **Riwayat**.
- **💃 Animasi 3D `.vrma` Otomatis + Gerakan Alami (`NaturalMotion`)**
  - **Animasi `.vrma` aktif secara default**: menyapa langsung saat aplikasi dibuka (`hello_wave.vrma`), lalu menjalankan **Rotasi animasi otomatis** setiap ~4,5 detik saat diam (`loop_1.vrma`, `loop_3.vrma`, `loop_6.vrma`, `blow_a_kiss.vrma`) dan otomatis melakukan *crossfade* mulus saat percakapan dimulai. Tersedia juga pemilih manual di **Pengaturan → Avatar → Gerakan** (mode *loop* otomatis untuk `loop_*` / `Idle.vrma`).
  - **`NaturalMotion` hidup di setiap jeda & percakapan**: napas dada/bahu alami, perpindahan tumpuan pinggul dengan **analytical 2-bone leg IK** agar kedua kaki tetap menapak lantai (`drift < 0,001 mm`), lirikan mata, kedipan mata (*termasuk double-blink*), serta pose mikro idle agar karakter tidak pernah berdiri kaku seperti patung.
  - Pose khusus **mendengarkan** (condong perhatian + anggukan), **berpikir** (miring kepala + tangan terangkat lembut), dan **berbicara** (gestur satu/dua tangan mengikuti energi volume suara) dengan transisi *critically-damped spring* yang halus tanpa patah. Opsi **Kurangi gerakan avatar** bersifat *opt-in* di Pengaturan sehingga tidak terblokir otomatis oleh pengaturan animasi desktop Windows.
- **🎤 Percakapan Suara 2 Arah (Hands-Free)**
  - Transkripsi lokal cepat dengan `faster-whisper` (`base`, `int8`, `vad_filter`).
  - Deteksi jeda bicara (VAD `850ms`) + mode **Lanjut mendengarkan** (`350ms` setelah karakter selesai bicara) + dukungan **barge-in / sela bicara** kapan saja.
- **🧠 Memori Jangka Panjang & Konteks Luas**
  - Disimpan di SQLite WAL (`server/data/companion.sqlite3`) hingga 80 pesan aktif (`24.000` karakter) serta ekstraksi fakta otomatis (maksimal 40 fakta yang bisa dilihat, ditambah, atau dihapus lewat UI).

---

## 🚀 Arsitektur Routing & Benchmark Model AI

Seluruh model pada `character_config.yaml` telah melalui benchmark langsung (prompt asli Raiden: obrolan santai, pertanyaan pengetahuan, dan konteks lanjutan) dengan syarat ketat: **valid 3/3 (Jepang bersih tanpa romaji + terjemahan Indonesia alami) dan bebas model lambat (> 7 detik)**.

| Prioritas | Jalur Provider | Provider | Model | Pengaturan Thinking | TTFT Rata-rata | Total Rata-rata |
| :---: | :--- | :--- | :--- | :--- | :---: | :---: |
| **1 (Utama)** | `glm-5.3-flash` | GLM Coding Plan | `glm-5.3-flash` | `thinking: disabled` | **0,94 dtk** | **2,93 dtk** *(live 2,12 dtk)* |
| **2** | `glm-5` | GLM Coding Plan | `glm-5` | `thinking: disabled` | **0,99 dtk** | **2,78 dtk** |
| **3** | `9router-gemini-flash` | 9router | `gemini/gemini-3-flash-preview` | `reasoning_effort: none` | 1,94 dtk | **2,65 dtk** *(live 1,44 dtk)* |
| **4** | `9router-gpt6-luna` | 9router | `cx/gpt-6-luna` | `reasoning_effort: none` | **0,91 dtk** | **3,18 dtk** *(live 1,97 dtk)* |
| **5** | `glm-5.1` | GLM Coding Plan | `glm-5.1` | `thinking: disabled` | **0,95 dtk** | **3,03 dtk** *(maks 3,26 dtk)* |
| **6** | `glm-4.5` | GLM Coding Plan | `glm-4.5` | `thinking: disabled` | **0,87 dtk** | **2,94 dtk** |
| **7** | `9router-codex` | 9router | `Codex` | `reasoning_effort: low` | 1,22 dtk | **3,11 dtk** |
| **8** | `9router-gemini-lite` | 9router | `gemini/gemini-3.5-flash-lite` | `reasoning_effort: none` | 2,38 dtk | **2,70 dtk** |
| **9** | `9router-nemotron-fast` | 9router | `oc/nemotron-3.5-lightning-free` | `reasoning_effort: none` | **0,97 dtk** | **3,17 dtk** |

> Ingin mengganti model utama? Ubah satu baris `preferred_provider:` di [`character_config.yaml`](character_config.yaml) lalu restart server.

---

## 🔐 Pengaturan API Key

API key **tidak disimpan** di `character_config.yaml` (yang hanya berisi placeholder `${...}` agar aman di-push ke GitHub). Sistem membaca API key dari salah satu dari dua sumber lokal berikut (prioritas tertinggi di atas):

### Opsi 1 — File Lokal `character_config.local.yaml` *(Direkomendasikan)*
1. Salin template [`character_config.local.example.yaml`](character_config.local.example.yaml) menjadi `character_config.local.yaml`:
   ```powershell
   Copy-Item character_config.local.example.yaml character_config.local.yaml
   ```
2. Isi API key milikmu di `character_config.local.yaml`:
   ```yaml
   provider_keys:
     glm: "ISI_API_KEY_GLM_CODING_PLAN"
     9router: "ISI_API_KEY_9ROUTER"
   ```
3. File `character_config.local.yaml` sudah masuk [`.gitignore`](.gitignore) sehingga aman dari kebocoran saat `git push`.

### Opsi 2 — Environment Variable OS
[`server/config.py`](server/config.py) otomatis membaca placeholder `${...}` pada `character_config.yaml` dari environment variable:
- **GLM Coding Plan**: `GLM_API_KEY` (atau fallback `ZAI_API_KEY` / `ANTHROPIC_AUTH_TOKEN`)
- **9router**: `NINEROUTER_API_KEY`

---

## 🛠️ Panduan Instalasi & Menjalankan (Windows)

### 1. Clone Repository & Pasang Dependensi Web + Avatar + Whisper
```powershell
git clone --recurse-submodules https://github.com/Tomi-012/Raiden_Project_ai_3D.git
cd Raiden_Project_ai_3D
```

Pasang dependensi web Python 3.13 (otomatis membuat `.venv` dari `requirements-web.lock.txt`):
```powershell
.\install_web.bat
```
*(Atau manual: `py -3.13 -m venv .venv` lalu `.venv\Scripts\python.exe -m pip install -r requirements-web.lock.txt`)*

### 2. Siapkan API Key
Salin `character_config.local.example.yaml` → `character_config.local.yaml` dan masukkan API key (atau set environment variable seperti bagian di atas).

### 3. Jalankan Aplikasi
Double-click **`start_raiden.bat`** (atau jalankan di terminal):
```powershell
.\start_raiden.bat
```
Browser otomatis membuka **http://127.0.0.1:8000**.

Untuk menghentikan semua proses milik aplikasi secara aman:
```powershell
.\stop_raiden.bat
```

> **Catatan tentang Engine Suara (GPT-SoVITS):**
> - **Web, Avatar 3D, Chat AI, dan Mikrofon Whisper** langsung berjalan setelah langkah 1–3.
> - Karena bobot pretrained **GPT-SoVITS v2** dan environment Python 3.12 (`GPT-SoVITS/venv`) berukuran ±4,3 GB, file biner model tersebut tidak disimpan di GitHub. Untuk mengaktifkan suara Jepang lokal pada komputer baru:
>   1. Pastikan submodule `GPT-SoVITS` sudah ter-clone (`git submodule update --init`).
>   2. Buat venv Python 3.12 di `GPT-SoVITS/venv`, pasang dependensi dari `requirements-voice-legacy.txt`, dan letakkan pretrained model v2 (`s1bert25hz-5kh-longer-epoch=12-step=369668.ckpt`, `s2G2333k.pth`, `chinese-roberta-wwm-ext-large`, `chinese-hubert-base`) di `GPT-SoVITS/GPT_SoVITS/pretrained_models/`.
> - **Pemilihan GPU / CPU Otomatis (VRAM-Aware):** Saat `RAIDEN_TTS_DEVICE=auto`, [`server/launcher.py`](server/launcher.py) mengecek VRAM bebas lewat `nvidia-smi`. Jika VRAM bebas `>= 2600 MiB` dan profil `.runtime/gpu-ready.json` tersedia, suara dijalankan di **GPU CUDA (presisi penuh)**; jika VRAM sempit, otomatis memakai **CPU multi-thread** agar bebas *VRAM spill* dan timeout. Untuk memaksa mode CPU langsung, jalankan `start_raiden_cpu.bat`.

---

## 🎮 Cara Memakai

- **Chat Teks**: Ketik pesan lalu tekan `Enter` (`Shift+Enter` untuk baris baru).
- **Chat Suara**: Klik tombol mikrofon untuk bicara (otomatis berhenti setelah jeda ±0,85 detik). Jika transkrip kurang tepat, klik **Ubah ucapan** lalu edit.
- **Saling Balas Otomatis**: Aktifkan **Pengaturan → Lanjut mendengarkan setelah balasan selesai** (gunakan headphone agar suara speaker tidak masuk mikrofon).
- **Sela Bicara (*Barge-in*)**: Klik **Hentikan**, kirim pesan baru, atau tekan mikrofon kapan saja — balasan dan audio lama langsung dibatalkan bersih.
- **Ganti Suara Cepat**: Gunakan dropdown di pojok kanan atas (**Raiden Ei** / **Raiden Makoto** / **Raiden Shogun**) atau lewat **Pengaturan → Suara Jepang**.
- **Atur Tampilan Subtitle**: Buka **Pengaturan → Suara dan percakapan → Tampilan subtitle** untuk memilih **Hilang otomatis setelah selesai bicara** *(default)* atau **Tampil terus di layar**.
- **Kontrol Kamera 3D**: Drag untuk memutar kamera, scroll untuk zoom, atau pilih framing **Seluruh tubuh / Dekat** di Pengaturan.
- **Animasi `.vrma` & Pratinjau Gerakan**: Secara default, avatar menyapa (`hello_wave.vrma`) lalu memutar rotasi animasi `.vrma` otomatis saat diam. Buka **Pengaturan → Avatar → Gerakan** untuk memilih animasi tertentu atau **Pratinjau gerakan** untuk demo gestur mendengarkan, berpikir, dan berbicara.

---

## 📁 Struktur Proyek

```text
raiden_project-ai-3d/
├── character_config.yaml               # Konfigurasi provider cepat (tanpa secret), prompt, Whisper & SoVITS
├── character_config.local.example.yaml # Template API key lokal (salin ke character_config.local.yaml)
├── voice_profiles.json                 # Profil 3 suara Jepang: Raiden Ei, Makoto, dan Shogun
├── pyrefly.toml                        # Konfigurasi type-checker Pyrefly (Python 3.13, 0 errors)
├── start_raiden.bat / stop_raiden.bat  # Launcher & penghenti proses aman berbasis PID
├── install_web.bat                     # Installer otomatis lingkungan Python 3.13 (.venv)
├── client/
│   ├── index.html                      # UI utama, quick voice switcher, & panel pengaturan
│   ├── app.js                          # Scene Three.js/VRM, ekspresi wajah, lip-sync & mixer animasi
│   ├── conversation.js                 # Streaming SSE, sinkronisasi teks-suara 60fps, VAD & mic
│   ├── natural-motion.js               # Postur hidup, idle poise, thinking/speaking gestures & leg IK
│   ├── models/ & animations/           # Avatar .vrm dan animasi .vrma
│   └── vendor/                         # Three.js & three-vrm lokal (bebas ketergantungan CDN)
├── server/
│   ├── config.py                       # Loader YAML + merge character_config.local.yaml + ekspansi ${ENV}
│   ├── web_api.py                      # FastAPI SSE streaming, antrean TTS, retry anti-senyap, ASR & health
│   ├── storage.py                      # Penyimpanan percakapan & memori SQLite WAL transaksional
│   ├── voices.py                       # Profil suara, gaya ucapan & konversi kana → viseme
│   ├── conversation_policy.py          # Kebijakan topik, anggaran panjang jawaban & pemilih riwayat
│   ├── launcher.py                     # Startup/readiness checker & pemilihan GPU/CPU VRAM-aware
│   ├── check_installation.py           # Diagnostik dependensi, suara referensi & engine
│   └── process/
│       ├── llm_funcs/llm_scr.py        # Client async, non-thinking payload, TTFT failover & TLS warmup
│       ├── tts_func/sovits_ping.py     # Payload GPT-SoVITS (`cut0`, single-phrase optimal)
│       └── asr_func/asr_push_to_talk.py# Transkripsi Faster-Whisper lokal
├── character_files/                    # Audio referensi WAV 32kHz & provenance JSON (Ei, Makoto, Shogun)
├── tests/                              # Suite regresi Python (40 test) & fisika gerak Node (11 test)
└── docs/                               # Bukti audit, benchmark & screenshot aplikasi
```

---

## ✅ Pemeriksaan & Pengujian

```powershell
# 1. Cek instalasi, file vendor & validitas 3 referensi suara
py -B server\check_installation.py

# 2. Self-check konfigurasi & pipeline
py -B server\test_pipeline.py

# 3. Suite unit test Python (routing, failover, storage, API, suara Ei/Makoto/Shogun)
py -B -m unittest discover -s tests -v

# 4. Suite fisika & kelincahan gerak avatar (Node.js)
node tests/natural-motion.mjs

# 5. Cek analisis statis Pyrefly (0 errors)
pyrefly check
```

---

## 📜 Kredit & Sumber Suara

- **Referensi Suara Raiden Ei**: Dialog Jepang resmi bagian `#Ei` (*Receiving a Gift 01 & 02*) dari [Genshin Impact Wiki (Raiden Shogun/Voice-Overs/Japanese#Ei)](https://genshin-impact.fandom.com/wiki/Raiden_Shogun/Voice-Overs/Japanese#Ei) — hash & verifikasi Whisper tercatat di [`character_files/ei-source.json`](character_files/ei-source.json).
- **Referensi Suara Raiden Makoto**: Dialog Jepang quest *Radiant Sakura* (`vo_SGLQ103_4_makoto_04.wem`) dari dataset [rAVEUK/genshin-voice](https://huggingface.co/datasets/rAVEUK/genshin-voice/viewer/default/train?row=6512) — hash & provenance tercatat di [`character_files/makoto-source.json`](character_files/makoto-source.json).
- **Aset Karakter**: Genshin Impact / HoYoverse.
- **Engine & Library**: [GPT-SoVITS](https://github.com/RVC-Boss/GPT-SoVITS) · [three-vrm](https://github.com/pixiv/three-vrm) · [faster-whisper](https://github.com/SYSTRAN/faster-whisper) · Fondasi awal: Project Riko oleh Just Rayen.
