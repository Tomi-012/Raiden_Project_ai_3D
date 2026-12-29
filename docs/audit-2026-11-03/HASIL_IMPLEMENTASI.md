# Hasil implementasi Raiden

3 November 2026. Aplikasi lokal: http://127.0.0.1:8000.

## Hasil yang tersedia

Percakapan menggunakan streaming teks, sintesis per frasa, antrean pemutaran, serta ID giliran dan pembatalan. Teks tetap dapat dibaca jika suara gagal. Tombol Hentikan dan pengiriman pesan berikutnya menghentikan pemutaran lama. Klik mikrofon juga menyela karakter sebelum merekam, sehingga suara dari speaker tidak sengaja menjadi input percakapan baru.

Pilihan suara Jepang Shogun dan Makoto tersedia di Pengaturan. Kepribadian diatur terpisah. Makoto memakai rekaman dialog Makoto Jepang yang berbeda dari Shogun, bukan hasil perubahan pitch dari referensi Shogun. Dua referensi Makoto dibuat dari dua frasa dialog yang sama, menggunakan metadata speaker/bahasa, nama file quest, transkrip dataset, dan pemeriksaan batas frasa dengan Whisper. Provenance dan SHA-256 tersedia di `character_files/makoto-source.json`.

Server suara aktif menggunakan CUDA FP32 pada GTX 1650. Instalasi CUDA berada di `.runtime/gpu-python` dan tidak menimpa venv CPU. Launcher hanya memilih profil GPU yang sudah ditandai lulus pengujian. CPU tetap tersedia melalui `start_raiden_cpu.bat` dan sebagai fallback bila proses GPU gagal startup.

Kanvas dan overlay mengikuti wadah serta visual viewport. Kamera default menampilkan seluruh tubuh, dengan pilihan framing dekat. Perubahan ukuran jendela, tinggi kolom percakapan, dan visual viewport memperbarui framing. Dependensi browser tersedia lokal, sehingga pemuatan avatar tidak bergantung CDN JavaScript.

## Pemetaan temuan audit

| Temuan | Implementasi |
|---|---|
| F01: event loop tertahan | Transport LLM/TTS HTTP async; Whisper di thread; satu worker TTS dengan antrean terbatas |
| F02: prompt dan memori lama | System prompt persona/waktu/fakta dibangun per giliran; system prompt legacy tidak menjadi instruksi aktif |
| F03: respons/audio bertumpuk | ID giliran, AbortController, penghentian AudioBufferSource, pengabaian hasil usang, endpoint cancel |
| F04: timeout/failover lama | Deadline 24 detik, batas per percobaan, read timeout, tanpa retry SDK berlapis, cooldown provider |
| F05: launcher salah path | Path relatif proyek, readiness, registry PID dan waktu proses, stop hanya proses milik aplikasi |
| F06: cara bicara | Enam preset gaya, tempo yang dapat diatur, referensi Makoto terpisah dan variasi frasa lembut; kalimat dipecah pada batas ucapan |
| F07: blending | Satu mixer per avatar, action crossfade bersama, callback per action, perlindungan duplikasi action yang sama |
| F08: gerak bibir | Bacaan kanji/katakana via pykakasi, posisi mora mengikuti clock audio dan energi suara |
| F09: input suara | MIME yang didukung browser, WAV mono 16 kHz, batas 30 detik di client, deteksi jeda, cleanup stream, error conversion, Ubah ucapan |
| F10: storage | SQLite WAL, transaksi, revision guard setelah clear, migrasi pesan/fakta dari JSON tanpa menimpa sumber |
| F11: ekstraksi fakta | Parsing JSON dengan code fence, deduplikasi, 40 fakta terbaru, UI hapus/tambah fakta |
| F12: health | Probe engine di background; status cached siap/sibuk/offline; konfigurasi LLM dibedakan dari konektivitas aktual |
| F13: job/audio | Antrean 24 pekerjaan, expiry audio 180 detik, housekeeping, maksimum 32 audio/24 MB, WAV biner, tanpa polling/base64 |
| F14: responsif | ResizeObserver, visual viewport, fit bounding box avatar, panel pengaturan dan layout sempit |
| F15: validasi | Tipe teks ketat, panjang maksimal 2.000 karakter, batas body/audio, pemeriksaan WAV dan durasi, error 4xx |
| F16: aset/performa | Vendor JS lokal, cache clip, disposal model, pilihan kualitas 30/60 fps dan batas DPR, render berhenti saat tab tersembunyi |
| F17: dependensi | Lingkungan web terpisah, lock 47 distribusi web, installer Windows, manifest engine lama dipertahankan |
| F18: bukti pengujian | 23 tes regresi, self-check, diagnosis instalasi, percakapan provider langsung, benchmark CPU/GPU dan browser |
| F19: aksesibilitas | Label kontrol, focus-visible, status/live region, kontrol sentuh lebih besar, reduced motion, subtitle JP/ID terpisah |
| F20: pemuatan aset | Generation token model/animasi, hasil load usang diabaikan, blob URL dicabut, tombol pemulihan loading |

Pemeriksaan tambahan mendeteksi keluaran audio yang kosong/terlalu pelan. Worker mencoba ulang satu kali dengan sampling berbeda, lalu memberi pemberitahuan dan mempertahankan teks bila sintesis tetap gagal.

## Pengujian dan angka

| Pengujian | Hasil |
|---|---|
| `python -B -m unittest discover -s tests -v` | 23/23 lulus |
| `server/test_pipeline.py` | 6/6 lulus; outage suara menggunakan fixture, bukan menganggap koneksi mati sebagai kesiapan layanan |
| `server/check_installation.py --json` | Semua pemeriksaan instalasi dasar lulus |
| Browser bawaan, pemutaran Makoto | Balasan JP dan ID terlihat, suara masuk ke state berbicara, Hentikan mengembalikan state siap |
| Browser bawaan, layout | Geometri kanvas sama dengan viewport pada 320x740, 390x844, 768x1024, 1440x900, dan 2560x1280; kontrol utama yang diperiksa berada di dalam layar |
| Percakapan Makoto melalui provider + GPU | Teks pertama 0,943 detik; audio pertama siap 1,983 detik; seluruh respons server 1,993 detik |
| Endpoint status selama generasi | 2,6 / 1,7 / 1,5 ms pada tiga permintaan |
| Frasa GPU Shogun | Sintesis 1,854 detik; audio 3,84 detik; transkripsi pemeriksaan sesuai frasa |
| Frasa GPU Makoto | Sintesis 1,011 detik; audio 2,26 detik; transkripsi pemeriksaan sesuai frasa |
| ASR Indonesia | Sampel sintetis dikenali; satu kata akhir meleset (`sebentar` menjadi `sebentah`), sehingga kontrol koreksi transkrip tetap diperlukan |

Angka percakapan GPU adalah satu sampel singkat setelah engine siap, bukan p50/p95 atau jaminan semua pesan. Waktu audio siap juga tidak sama dengan durasi audionya. Angka RTF/sample sebelum perubahan tidak bisa dibandingkan sebagai benchmark tunggal yang identik karena preset, panjang audio hasil, state pemanasan, dan hardware inferensi berubah.

Tes provider langsung memeriksa Gemini dan GLM secara terpisah; keduanya memberi konten. Percakapan end-to-end dijalankan memakai database QA terpisah agar pesan pengujian tidak masuk ke riwayat asli. Berkas `chat_history.json` sumber tetap dipertahankan.

## Bukti lokal

- `regression-tests.txt`: hasil 23 tes.
- `installation-check.json`: diagnosis instalasi dasar.
- `final-gpu-conversation.json`: latensi percakapan GPU terakhir.
- `gpu-cpu-phrase-comparison.json`: perbandingan frasa dan hasil ASR pemeriksaan.
- `responsive-browser-check.json`: ukuran yang diminta dan ukuran aktual DOM/kanvas.
- `final-app.jpg`, `responsive-390.jpg`, `responsive-2560.jpg`: capture browser bawaan.
- `settings-makoto.jpg`: pilihan suara Makoto terlihat dan dipilih.
- `makoto-final-phrase.wav`: audio balasan percakapan GPU.

## Batas yang masih berlaku

Kualitas intonasi belum diberi skor oleh penilai pendengaran manusia. Enam preset mengatur cara generasi, tetapi tidak menjamin model mengekspresikan setiap emosi dengan tepat. Shogun tetap menggunakan referensi Jepang aslinya; Makoto memiliki dua potongan referensi. Variasi referensi ekspresif tambahan dapat ditambahkan melalui `style_references` setelah sumbernya diverifikasi.

Timing gerak bibir masih estimasi mora, bukan forced alignment fonem. Mode lanjut mendengarkan berjalan setelah karakter selesai; ini bukan perekaman dua arah terus-menerus selama karakter berbicara. Mikrofon fisik pengguna, ponsel fisik, keyboard virtual ponsel, serta ketahanan pemakaian berjam-jam belum diuji. Pengujian ukuran browser adalah emulasi viewport dan pemeriksaan DOM, bukan bukti gestur pada perangkat fisik.

GPU 4 GB memiliki ruang terbatas jika dipakai bersamaan aplikasi berat lain. Profil CPU tersedia tanpa mengubah instalasi GPU. Jika sintesis gagal saat aplikasi berjalan, balasan teks tetap tersedia; fallback CPU otomatis pada launcher berlaku untuk kegagalan startup GPU, bukan migrasi model tanpa jeda di tengah ucapan.

Backup sebelum perubahan ada pada `backups/before-conversation-upgrade/`. Proses QA pada port 8001 dan kandidat engine pada 9881 ditutup setelah pengujian; layanan pengguna tetap pada 8000 dan 9880.
