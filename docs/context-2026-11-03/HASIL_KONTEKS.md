# Perluasan konteks percakapan

Prompt persona sudah diperbarui agar Raiden bisa membahas pengetahuan umum, sains, teknologi, belajar, pekerjaan, kreativitas, dan hubungan. Gaya persona tetap dipakai tanpa memaksa pertanyaan faktual menjadi percakapan romantis.

Topik dewasa seperti persetujuan dan kesehatan seksual diarahkan untuk dijawab secara informatif serta tanpa menghakimi. Mode percakapan erotis eksplisit tanpa batas tidak diaktifkan. Aturan provider tetap berlaku.

## Perubahan teknis

- Aturan lama yang memaksa dua baris dan satu sampai dua kalimat dihapus dari konfigurasi. Format keluaran aktif tetap STYLE, JP, dan ID, sehingga streaming, TTS, subtitle, serta gestur tetap kompatibel.
- Anggaran keluaran mengikuti maksud pertanyaan: 400 token untuk permintaan singkat, 700 untuk percakapan biasa, dan 1.400 untuk penjelasan. Angka ini batas keluaran, bukan target yang harus dihabiskan.
- Batas pembacaan riwayat meningkat dari 40 menjadi 80 pesan. Isi riwayat dibatasi 24.000 karakter dan dipilih sebagai pertukaran utuh yang paling baru. System prompt, fakta tersimpan, dan pesan baru ditambahkan terpisah. Batas karakter bukan pengukuran token yang persis.
- Subtitle penjelasan tidak lagi dipotong pada batas lama 1.800 karakter; batasnya kini 4.500 karakter, dengan ucapan Jepang maksimum 1.800 karakter.
- Instruksi ekstraksi ingatan membedakan pertanyaan edukasi/hipotetis dari fakta pribadi, serta meminta agar rincian intim, kesehatan, dan kredensial tidak disimpan. Ini instruksi untuk model ekstraksi; fakta yang sudah tersimpan sebelumnya tidak dihapus otomatis.
- Instruksi akurasi meminta model mengakui ketidakpastian, memisahkan fakta dari cerita, dan tidak mengaku telah menelusuri web. Aplikasi belum mempunyai pencarian web langsung.

## Hasil pemeriksaan

- Suite Python: 31 uji lulus, termasuk 8 uji baru untuk pemilihan konteks, konteks lebih lama, anggaran keluaran, kelanjutan penjelasan, dan subtitle panjang.
- Self-check `server/test_pipeline.py` lulus. Pemeriksaan ini memakai kegagalan suara tiruan, bukan bukti sintesis suara langsung.
- Evaluasi provider langsung memakai database sementara, tanpa TTS dan tanpa mengimpor riwayat asli. Sampel pengetahuan umum dan edukasi persetujuan dewasa menghasilkan JP dan ID lengkap. Pertanyaan informasi terbaru mendapat jawaban yang mengakui tidak ada data langsung. Lihat `live-evaluation.json`.
- Sampel pengetahuan awal masih memiliki klaim teknis yang kurang tepat. Prompt diperjelas agar mengutamakan definisi dan tidak menarik fakta dari analogi. Sampel akhir RAM/SSD memuat perbedaan penyimpanan sementara dan permanen; hasilnya tersimpan di `live-general-final.json`. Sampel ini bukan pembuktian akurasi semua topik.
- Pada sampel akhir tersebut, teks pertama muncul setelah 3.022 ms dan jawaban lengkap setelah 12.392 ms. Provider utama mengalami kegagalan HTTP, lalu failover ke GLM berhasil. Ini pengukuran keluaran teks, bukan waktu suara mulai diputar.
- Pengujian lewat browser bawaan mendapat jawaban langsung tentang persetujuan dalam hubungan dewasa. Tidak ada error JavaScript yang tercatat. Bukti: `browser-evaluation.json` dan `adult-informative-ui.jpg`. Suara dimatikan sementara untuk uji ini lalu diaktifkan kembali.
- Server web sudah dimulai ulang dengan konfigurasi dan prompt terbaru. Engine suara tidak diganti oleh perubahan ini.

Model tetap bisa keliru. Pengetahuan luas dan konteks lebih panjang tidak membuatnya mengetahui segala hal. Data terkini, isi tautan yang belum diberikan, dan keputusan yang memerlukan akurasi tinggi tetap membutuhkan sumber yang dapat diperiksa.
