# Analisis Project Raiden

Tanggal: 3 November 2026, WIB.

Prioritas pengguna: intonasi dan percakapan alami, respons cepat, aplikasi responsif, serta keandalan. Pembahasan Git disisihkan sesuai arahan pengguna. Tidak ada kode aplikasi atau konfigurasi yang diubah dalam audit ini.

## Penilaian utama

Fondasi proyek sudah dapat dipakai untuk pengembangan lanjutan: avatar VRM berhasil tampil, animasi berjalan, GPT-SoVITS lokal berhasil menghasilkan suara, dan Whisper berhasil membaca sampel suara yang dihasilkan. Pemisahan browser, API, dan engine suara sudah masuk akal untuk aplikasi companion lokal.

Perbaikan dengan dampak terbesar ada pada koordinasi percakapan: proses berat masih menahan server, persona dan memori tidak diperbarui ketika riwayat lama ada, serta balasan dan suara belum punya pengaturan giliran dan pembatalan. Untuk intonasi, aplikasi baru menggunakan satu referensi suara dan belum menghubungkan maksud percakapan dengan cara bicara atau ekspresi avatar.

Saya menyarankan mempertahankan FastAPI, Three.js/VRM, Whisper, dan GPT-SoVITS pada tahap awal. Menambah Redis, memecah menjadi banyak layanan, atau mengganti seluruh framework belum diperlukan untuk penggunaan lokal satu pengguna.

## Alur yang benar-benar diterapkan

```text
Teks browser ------------------------------+
                                           |
Mikrofon -> MediaRecorder -> WAV mono 16 kHz |
           -> Whisper di server -----------+-> LLM GLM/Gemini
                                              + riwayat JSON
                                              + prompt sistem tersimpan
                                              |
                                              v
                                      Pemisahan baris JP/ID
                                       |              |
                                       v              v
                                   Subtitle       Job TTS
                                                      |
                                        GPT-SoVITS untuk Jepang
                                        gTTS untuk non-Jepang
                                                      |
                                        Base64 -> polling browser
                                                      |
                                        Decode seluruh audio
                                                      |
                                        Suara + gerak bibir
```

Client utama adalah `client/app.js` (970 baris) dan `client/index.html`. Backend milik proyek berjumlah tujuh berkas Python, dengan `server/web_api.py` sebagai pintu masuk. `GPT-SoVITS/` adalah engine pihak ketiga; audit meninjau integrasi, API inferensi, dan konfigurasi lokalnya, bukan seluruh kode training/model upstream. `server/main_chat.py` merupakan jalur CLI lama dengan pengelolaan input dan suara tersendiri.

LLM saat ini memakai rotasi GLM/Gemini dan pindah provider ketika panggilan gagal. Jawaban diminta dalam dua baris JP/ID. Teks baru dikirim setelah jawaban LLM lengkap; ini belum streaming token. Audio juga baru dimainkan setelah sintesis dan decoding lengkap.

## Bukti pengujian

| Pemeriksaan | Hasil | Batas bukti |
|---|---|---|
| Parsing tujuh berkas Python | Lulus | Tidak membuktikan integrasi layanan |
| Self-check bawaan | 6/6 lulus | Saat itu SoVITS belum berjalan; tes terakhir menerima kegagalan koneksi sebagai lulus |
| Startup FastAPI manual | Berhasil pada 127.0.0.1:8000 | Launcher sekali klik tidak dijalankan |
| Startup GPT-SoVITS dari folder proyek | Berhasil pada 127.0.0.1:9880 | Konfigurasi CPU, v2 |
| Sintesis kalimat Jepang lokal | 7,780 detik menghasilkan audio 5,720 detik | Satu sampel, sintesis pertama setelah startup, bukan p50/p95 |
| Whisper base CPU float32 | Model dimuat 1,732 detik; transkripsi 1,509 detik | Audio sintetis Jepang, bukan mikrofon nyata atau pengujian bahasa Indonesia |
| Probe event loop LLM | Kerja tiruan 250 ms menunda heartbeat dari target 20 ms menjadi 251 ms | Tidak memanggil provider eksternal |
| Probe event loop TTS | Kerja tiruan 250 ms menunda heartbeat menjadi 250 ms | Menguji struktur pemanggilan, bukan lama inferensi sebenarnya |
| Probe prompt/memori | Riwayat tetap memakai `OLD_PERSONA` walau persona dan fakta baru tersedia | Berkas sementara; riwayat asli tidak diubah |
| Probe blending Three.js | Dua mixer terpisah menghasilkan posisi 10; satu mixer menghasilkan 15 sesuai campuran yang diharapkan | Reproduksi kecil dengan versi Three.js yang dipakai aplikasi |
| Browser desktop | Avatar dan animasi berhasil dimuat | Tidak menilai semua model dan seluruh animasi |
| Viewport 390 dan 320 CSS px | Kontrol keluar sisi kiri layar | Emulasi Chromium; bukan ponsel fisik |
| Viewport 768 CSS px | Kontrol yang diperiksa berada di dalam layar | Belum menguji keyboard virtual dan gestur fisik |
| Lighthouse snapshot mobile | Aksesibilitas 89; dua select tanpa label | Bukan audit WCAG lengkap dan bukan skor performa |

Tidak ada panggilan LLM berbayar/eksternal atau perekaman mikrofon dalam audit. Akurasi percakapan langsung, kualitas intonasi melalui penilaian pendengaran, ketahanan berjam-jam, dan p95 latensi belum diukur.

Artefak lokal:

- `voice-baseline.json`: waktu dan parameter lingkungan sintesis.
- `baseline-voice.wav`: hasil sintesis konfigurasi sekarang untuk didengarkan.
- `asr-baseline.json`: hasil transkripsi sampel tersebut.
- `ui-detector.json`: temuan detektor UI, yang tetap perlu dibaca dalam konteks.

## Temuan prioritas

P1 berarti berpengaruh besar pada penggunaan utama atau kesiapan aplikasi. P2 berarti perlu dibenahi pada tahap berikutnya. Terdapat enam temuan P1 dan empat belas temuan P2 di bawah; daftar ini tidak menghitung masalah Git.

| ID | Tingkat | Temuan dan dampak | Lokasi |
|---|---|---|---|
| F01 | P1 | Fungsi async memanggil LLM sinkron, Whisper, dan HTTP SoVITS secara langsung. Selama pekerjaan itu berjalan, event loop tidak bebas melayani pekerjaan lain. `create_task()` tidak memindahkan kode blocking ke thread. | `server/web_api.py:92,111,187,209` |
| F02 | P1 | `load_history()` mengembalikan system prompt yang sudah tersimpan. Persona, waktu, dan fakta terbaru dari `_system_message()` tidak dibangun kembali untuk tiap giliran. Riwayat asli juga terverifikasi tidak cocok dengan persona konfigurasi sekarang dan tidak mempunyai bagian fakta/waktu baru. | `server/process/llm_funcs/llm_scr.py:40,131,190` |
| F03 | P1 | Browser bisa mengirim beberapa pesan sekaligus; tidak ada ID giliran, antrean percakapan, atau pembatalan balasan usang. Audio source aktif tidak disimpan untuk dihentikan. Respons terlambat dapat menimpa subtitle dan audio dapat bertumpuk. | `client/app.js:672,722,754,774` |
| F04 | P1 | Client LLM dibuat tanpa timeout/retry khusus aplikasi. SDK terpasang memiliki default read timeout 600 detik dan dua retry. Failover baru dimulai setelah panggilan gagal, sehingga bukan jaminan perpindahan cepat. | `server/process/llm_funcs/llm_scr.py:90,159,193` |
| F05 | P1 | Launcher menunjuk `C:\Users\ibust\Downloads\GPT-SoVITS`, yang tidak ada; engine sebenarnya berada di dalam folder proyek. Launcher juga menunggu 40+6 detik tetap tanpa memeriksa kesiapan. Script stop memakai pola nama luas dan WMIC. | `start_raiden.bat:7,8,11`; `stop_raiden.bat:5,6` |
| F06 | P2 | Wrapper suara hanya mengirim teks, bahasa, satu path referensi, dan transkrip referensi. Parameter tempo, jeda, sampling, seed, dan streaming yang tersedia belum diekspos. Belum ada informasi emosi yang menghubungkan kalimat, suara, dan ekspresi. | `server/process/tts_func/sovits_ping.py:9`; `GPT-SoVITS/api_v2.py:154` |
| F07 | P2 | Mixer baru dibuat untuk setiap clip pada avatar yang sama. Bobot antar-mixer tidak menjadi satu campuran bersama; probe mereproduksi hasil yang berbeda. Callback akhir juga disimpan pada satu global `pendingEnd`, sehingga transisi yang bertumpuk sulit dikoordinasikan. | `client/app.js:303,307,332,456` |
| F08 | P2 | Viseme hanya memetakan sebagian kana, tidak menormalisasi katakana, dan tidak membaca kanji. `コンニチハ` dan `雷電将軍` menghasilkan daftar kosong. Mora disebar merata memakai timer frame, bukan timestamp suara. | `server/web_api.py:161`; `client/app.js:522,705` |
| F09 | P2 | Konversi rekaman ke WAV berada sebelum blok penanganan error pengiriman. Kegagalan decode bisa meninggalkan UI pada status memproses. MIME dipaksa menjadi webm, tidak ada batas durasi rekaman, dan state rekaman memakai global yang mudah bertabrakan. | `client/app.js:811,828,829,831` |
| F10 | P2 | Riwayat disimpan langsung ke JSON tanpa transaksi/atomic replace atau lock yang meliputi satu giliran. Endpoint clear berjalan melalui threadpool dan dapat bertabrakan dengan penulisan. Risiko konflik makin besar sesudah pemanggilan blocking dipindah dari event loop. | `server/process/llm_funcs/llm_scr.py:131,143,149,190` |
| F11 | P2 | Parser fakta memakai `split('```')[-1]`; respons JSON yang dibungkus code fence standar menjadi string kosong. Saat fakta mencapai 40, penyimpanan `facts[:40]` terus mempertahankan fakta awal dan membuang tambahan terbaru. | `server/process/llm_funcs/llm_scr.py:80,105,106` |
| F12 | P2 | Status LLM hanya berarti key terisi. Health SoVITS menganggap respons HTTP apa pun sebagai sehat; probe HTTP 500 tetap dilaporkan `sovits: true`. Dalam uji nyata, GET `/` engine membalas 404 dan badge tetap OK. | `server/web_api.py:38`; `client/app.js:891` |
| F13 | P2 | Job TTS berada di dict RAM tanpa TTL, antrean inferensi, atau pembatalan. Penghapusan saat jumlah >30 tidak menghentikan task yang sedang bekerja; task dapat menulis hasilnya kembali. Audio base64 menambah ukuran sekitar sepertiga. | `server/web_api.py:137,198,205`; `client/app.js:783` |
| F14 | P1 | Bar atas tidak wrap dan halaman menyembunyikan overflow. Pada 390 px, badge LLM/suara keluar layar; pada 320 px, sebagian select model juga keluar. Kamera hanya memperbarui aspect ratio sehingga framing perlu perhatian pada layar sempit. | `client/index.html:19,20,49`; `client/app.js:86` |
| F15 | P2 | Body chat dibaca sebagai JSON bebas. List menyebabkan HTTP 500; objek/list sebagai nilai `text` diubah menjadi string dan diterima. Audio dibaca seluruhnya tanpa batas ukuran/durasi. | `server/web_api.py:60,65,73` |
| F16 | P2 | Model default mengikuti urutan nama file bila `riko.vrm` tidak ada; model yang dimuat saat uji berukuran 13,05 MB. Clip dimuat ulang saat dipilih/berulang tanpa cache aplikasi. Dependensi JS dan model fallback membutuhkan layanan internet. | `server/web_api.py:227`; `client/app.js:27,351`; `client/index.html:173` |
| F17 | P2 | Setup belum reproducible: banyak versi tidak dikunci, `gTTS` dipakai tetapi tidak dicantumkan dalam dua requirements utama, dan instalasi engine bergantung penyesuaian lokal. Dokumentasi dan launcher menunjukkan lokasi berbeda. | `extra-req.txt`; `requirements.txt`; `install_reqs.sh`; `README.md` |
| F18 | P2 | Tes yang ada tidak menguji endpoint chat, pembatalan, failover dengan deadline, kerusakan history, job expiry, atau suara bertumpuk. Tidak ada pengukuran per tahap yang dapat menunjukkan sumber lambat. | `server/test_pipeline.py` |
| F19 | P2 | Dua select tidak memiliki accessible name, tombol ikon menghapus outline tanpa focus-visible pengganti, dan subtitle belum menjadi live region. Tombol mic/kirim 34x34 px, kurang nyaman untuk sentuh. Belum ada alternatif reduced motion. | `client/index.html:125,198,199,204` |
| F20 | P2 | Pemilihan model/animasi tidak memakai generation token; hasil load lama masih bisa diterapkan sesudah pilihan berubah. Blob URL upload tidak dicabut. Invalid VRM dan fallback gagal tidak memiliki pemulihan loading yang lengkap. | `client/app.js:130,140,351,393,885` |

## Membuat suara dan dialog lebih alami

### Mulai dari bahan suara dan cara mengucapkan kalimat

Referensi aktif `raiden_jp_ref.wav` berdurasi 8,9 detik, mono 16 kHz. Sekitar 37,1% frame 20 ms berada di bawah RMS 0,01. Ini ukuran energi, bukan diagnosis kualitas: sebagian bisa berupa jeda atau bunyi pelan yang memang diperlukan. Referensi perlu didengarkan dan transkripnya dicocokkan sebelum mengubahnya.

Siapkan beberapa referensi pendek yang bersih dari karakter/suara yang sama untuk gaya yang memang dibutuhkan: netral, hangat, bertanya, menenangkan, dan menggoda ringan. Durasi referensi harus mengikuti validasi engine lokal; versi ini memeriksa rentang 3 sampai 10 detik. Setiap referensi membutuhkan transkrip yang tepat. Potongan yang terlalu teatrikal akan membawa gaya tersebut ke percakapan sehari-hari.

Uji referensi sebagai pilihan per giliran, dengan netral sebagai fallback. Ini eksperimen prosodi yang perlu penilaian pendengaran; memilih referensi berlabel emosi tidak menjamin emosi hasil selalu tepat. `speed_factor` mengatur tempo dan parameter sampling mengatur proses generasi, bukan tombol pasti untuk marah/senang. API lokal tidak menyediakan kontrol pitch/emosi bebas yang bisa dijanjikan bekerja hanya dengan menambahkan field.

### Beri kontrak respons yang menghubungkan dialog, suara, dan avatar

Format dua baris saat ini cukup untuk subtitle sederhana, tetapi tidak membawa gaya bicara. Usulan struktur internal, belum implementasi:

```json
{
  "spoken_ja": "今日は大変だったね。少し休もう？",
  "subtitle_id": "Hari ini berat ya. Istirahat sebentar, yuk?",
  "emotion": "gentle",
  "intensity": 0.3,
  "gesture": "small_nod"
}
```

Backend harus memvalidasi struktur, membatasi daftar emosi/gestur, dan memakai fallback netral bila field tidak valid. Mapping di aplikasi memilih referensi suara, tempo yang telah diuji, ekspresi, dan gestur kecil. Jangan mengirim tag seperti `[sad]` mentah sebagai teks suara bila engine tidak mendukungnya.

Bangun kalimat Jepang dengan tanda baca dan panjang frasa yang masuk akal untuk diucapkan. Pertahankan konteks pembicaraan, kurangi sapaan berulang, dan gunakan pertanyaan balik saat membantu percakapan. Pembaruan prompt per giliran pada F02 harus selesai agar penyesuaian persona benar-benar dipakai.

### Atur giliran bicara dan sinkronisasi

Gunakan satu pengelola percakapan dengan state `idle`, `listening`, `transcribing`, `thinking`, `synthesizing`, `speaking`, dan `error`. Setiap giliran mempunyai ID dan cancellation token. Memulai giliran baru menghentikan pemutaran lama, mengabaikan respons usang, dan membatalkan pekerjaan yang masih bisa dibatalkan.

Tambahkan tombol hentikan suara lebih dulu. Fitur menyela saat berbicara dapat menyusul; perlu penanganan echo agar mikrofon tidak menganggap suara karakter sebagai ucapan pengguna. Untuk input suara, VAD dan deteksi akhir ucapan perlu diuji pada bahasa Indonesia, jeda berpikir, serta lingkungan berisik. Klik mulai/berhenti tetap tersedia sebagai kontrol manual.

Gerak bibir sebaiknya menggunakan timeline audio. Normalisasi katakana menjadi hiragana membantu coverage, lalu konversi kanji ke bacaan Jepang yang sesuai. Tahap awal dapat memakai estimasi berbasis bacaan dan energi suara, dengan batas akurasi yang jelas; penyelarasan fonem/timestamp perlu engine atau langkah alignment yang memang menghasilkan informasi itu.

## Mempercepat respons

1. **Bebaskan server terlebih dahulu.** Gunakan client jaringan async atau pindahkan operasi sinkron ke worker terbatas. Inferensi TTS sebaiknya punya antrean dengan batas jelas. Memindahkan semua hal ke thread tanpa batas berisiko membuat CPU/RAM berebut.
2. **Batasi waktu tunggu provider.** Tetapkan budget satu giliran, deadline per percobaan, retry terbatas untuk kegagalan sementara, dan cooldown provider bermasalah. Uji failover dengan kegagalan tiruan. Rotasi provider saat ini belum memilih berdasarkan latensi atau konsistensi suara/persona.
3. **Kirim teks lebih awal.** Streaming token atau potongan frasa memungkinkan subtitle mulai tampil sebelum jawaban lengkap. Jangan mengirim potongan yang belum stabil ke TTS atau membacakan terjemahan ID sebagai bagian suara JP.
4. **Alirkan audio per frasa setelah jalur dasarnya stabil.** API engine lokal mempunyai opsi streaming, tetapi wrapper saat ini membaca `response.content` dan browser mendecode seluruh buffer. Streaming memerlukan perubahan server dan player browser, termasuk batas frasa, antrean audio, pembatalan, dan penanganan jeda. Mengaktifkan satu flag saja belum cukup.
5. **Warm-up terukur.** Muat model saat startup yang terkontrol dan laporkan status siap. Cache referensi suara sudah ada di engine; bedakan waktu startup, inferensi pertama, dan inferensi berikutnya agar tidak mengoptimalkan tahap yang keliru.
6. **Evaluasi hardware setelah baseline.** Mesin ini memakai i5-12400F, RAM sekitar 16 GB, dan GTX 1650 dengan VRAM sekitar 4 GB. Venv engine berisi PyTorch `2.6.0+cpu`, sehingga GPU NVIDIA tidak dipakai untuk inferensi ini. Profil CUDA terpisah layak diuji untuk v2, dengan ukuran VRAM dan fallback CPU diperiksa; kecepatan maupun kecocokannya belum dibuktikan. Jangan langsung berpindah ke model lebih besar.

Nilai RTF sampel adalah 1,36: waktu sintesis lebih panjang daripada durasi suara. Nilai satu sampel ini menjelaskan keterbatasan pada kondisi uji tersebut; bukan perkiraan rata-rata semua percakapan. Streaming dapat memulai suara lebih awal, tetapi generasi yang terus lebih lambat daripada pemutaran juga dapat menyebabkan jeda.

## Menghaluskan avatar dan tampilan

Gunakan satu mixer untuk base animation avatar, dengan action yang melakukan crossfade bersama. Pisahkan kontribusi napas, kepala/mata, gestur, ekspresi, dan mulut sesuai bone/morph yang diizinkan. `proceduralMotion()` sekarang hanya dijalankan pada cabang tertentu; saat animasi file berjalan, gerakan kepala mengikuti kursor tidak ikut diterapkan melalui fungsi tersebut.

Pilih gestur berdasarkan isi kalimat dengan intensitas rendah dan cooldown. Rotasi animasi setiap sepuluh detik dapat terasa acak ketika konteks percakapan tidak cocok. Ekspresi senyum memang dinonaktifkan di kode karena membuka mulut pada model; perbaikannya memerlukan pengujian morph per model agar senyum dan lip-sync tidak saling menimpa.

Pertahankan avatar sebagai pusat layar. Ringkas pengaturan model/animasi ke panel yang bisa dibuka, terutama di layar sempit. Gunakan nama avatar yang ramah pengguna, bukan angka filename. Bedakan subtitle Jepang dan Indonesia, izinkan membuka riwayat percakapan, dan tampilkan transkrip suara agar pengguna bisa mengoreksi salah dengar.

Pada mobile, berikan layout sendiri untuk pengaturan, dukungan dynamic viewport/safe area, tombol sentuh yang nyaman, dan framing kamera yang mengikuti area yang tersedia. Tambahkan profil kualitas render, cache clip, serta penanganan tab tersembunyi. Batas device pixel ratio 2 dan disposal model lama yang sudah ada patut dipertahankan.

Penilaian heuristik UI awal: aksesibilitas 2/4, performa implementasi UI 2/4, pengaturan tema/token 2/4, responsivitas 1/4, dan integritas implementasi UI 2/4; total 9/20. Ini penilaian terbatas untuk permukaan browser, bukan skor kualitas model AI atau pengganti pengujian pengguna. Skor performa masih sementara karena tidak ada profiling GPU/memori menyeluruh.

Detektor UI menandai kontras badge/placeholder dan glow subtitle. Kontras perlu diperbaiki dan diukur pada latar avatar yang bervariasi. Glow subtitle punya fungsi keterbacaan dan tidak otomatis harus dihapus; temuan ini termasuk penilaian visual kontekstual, bukan bukti bug. Temuan glow ganda di output dihitung sebagai satu pola.

## Keandalan yang disarankan

- Untuk satu pengguna lokal, mulai dengan SQLite bertransaksi bagi percakapan dan memori, atau atomic write plus lock bila JSON masih dipertahankan. Simpan versi skema dan lakukan migrasi dengan backup. Pisahkan fakta permanen dari pesan percakapan.
- Bangun system prompt terbaru pada setiap permintaan dari persona, waktu aktual, dan fakta relevan. Memori perlu deduplikasi, koreksi/hapus, sumber percakapan, serta kebijakan fakta usang. Jangan biarkan pesan hasil ekstraksi mengambil alih instruksi sistem.
- Definisikan job `queued/running/done/failed/cancelled/expired`, batasi jumlah job dan ukuran audio, serta tetapkan TTL. Proses restart harus memberi hasil yang dapat dipahami browser untuk job yang hilang.
- Ganti badge biner dengan `configured`, `starting`, `ready`, `degraded`, dan `offline`. Readiness suara harus membuktikan engine/model siap memakai endpoint yang benar atau probe singkat yang di-cache. Jangan menghasilkan suara setiap health polling.
- Validasi JSON dengan model bertipe, batas panjang teks, format audio yang didukung, batas ukuran body, dan batas durasi audio. Error pengguna harus kembali sebagai 4xx yang jelas.
- Jadikan launcher relatif terhadap foldernya sendiri, periksa port dan readiness, cegah proses ganda, lalu simpan PID. Stop hanya PID milik aplikasi tersebut.
- Pisahkan dependensi web dan engine suara, kunci versi yang sudah diuji, dan sediakan pemeriksaan instalasi yang benar-benar mencoba import serta mendeteksi model/file yang diperlukan.
- Catat request ID, provider, waktu antrean, ASR, LLM, TTS, dan audio pertama tanpa menyimpan isi percakapan di log secara otomatis. Untuk penggunaan lokal, file log terstruktur dan pengukuran sederhana sudah cukup.

## Urutan pengerjaan yang saya sarankan

| Tahap | Pekerjaan | Hasil yang harus bisa dibuktikan |
|---|---|---|
| 1. Stabilkan fondasi | F01 sampai F05, validasi input, riwayat aman, health/readiness, penanganan error mic | Endpoint tetap merespons saat LLM/TTS lambat; pesan berurutan; perubahan persona/fakta masuk ke giliran berikutnya; launcher benar |
| 2. Perbaiki cara bicara | Audit transkrip referensi, beberapa referensi gaya, kontrak respons tervalidasi, preset tempo/sampling | Penilaian A/B pada kalimat sama menunjukkan gaya yang diinginkan, dengan fallback netral yang dapat diandalkan |
| 3. Selaraskan avatar | Satu mixer, lapisan ekspresi/gestur, lip-sync berdasarkan bacaan dan audio | Transisi tanpa perebutan bone; tidak ada mulut bergerak setelah suara berhenti; gestur sesuai konteks |
| 4. Kurangi waktu mulai | Streaming teks, audio per frasa, warm-up, benchmark CPU/GPU terpisah | Waktu teks/audio pertama membaik tanpa audio terputus atau respons lama muncul kembali |
| 5. Rapikan penggunaan harian | Mobile, pengaturan, riwayat/transkrip, kualitas render, aksesibilitas | Kontrol tetap terlihat di 320/390/768 px, bisa dipakai lewat keyboard, dan kegagalan punya tindakan pemulihan |

Target penerimaan yang diusulkan, belum hasil pengujian: feedback tombol/status dalam 100 ms; endpoint ringan tetap tersedia selama inferensi; tidak ada dua suara bertumpuk; pembatalan menghentikan audio lama dengan cepat; kegagalan provider berhenti pada budget waktu yang ditetapkan; fakta baru hadir di prompt berikutnya; dan pemakaian berulang tidak terus menambah job atau audio di RAM.

Waktu teks/audio pertama harus direkam untuk set kalimat pendek, sedang, dan panjang, lalu dihitung p50/p95. Target detik absolut ditetapkan setelah baseline beberapa giliran pada hardware ini, karena satu sampel TTS dan tidak adanya uji provider langsung belum cukup untuk menjanjikan latensi tertentu.

Untuk tindak lanjut UI melalui Impeccable, urutan yang sesuai adalah `$impeccable harden`, `$impeccable adapt`, `$impeccable optimize`, `$impeccable animate`, lalu `$impeccable polish`. Jalankan audit ulang setelah perubahan. Perbaikan backend dan prosodi tetap membutuhkan implementasi serta pengujian khusus di luar perintah UI tersebut.

## Rujukan teknis

- [FastAPI: concurrency dan async](https://fastapi.tiangolo.com/async/) menjelaskan bahwa fungsi utilitas sinkron yang dipanggil langsung tidak otomatis dipindahkan ke threadpool.
- [OpenAI Python SDK: timeout dan retry](https://github.com/openai/openai-python#timeouts) mendokumentasikan default yang perlu disesuaikan dengan kebutuhan chat. Nilai SDK terpasang juga diperiksa langsung saat audit.
- [Three.js: AnimationMixer](https://threejs.org/docs/pages/AnimationMixer.html) menjadi acuan pengelolaan action per objek. Probe dijalankan menggunakan Three.js 0.169.0 dari aplikasi ini.
- [GPT-SoVITS API upstream](https://github.com/RVC-Boss/GPT-SoVITS/blob/main/api_v2.py) sebagai rujukan API. Opsi dan perilaku dalam laporan ini ditentukan dari salinan lokal; branch upstream dapat berbeda.
