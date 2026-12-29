# Gerakan tubuh Raiden — 3 November 2026

Gerak alami kini berjalan sebagai pengendali postur seluruh tubuh. Sebelumnya, animasi Idle dari berkas menutupi sebagian besar gerak tambahan. Pose lengan awal juga terlalu lurus, dan rotasi siku sebelumnya kurang sesuai dengan arah tekuk siku.

## Perilaku yang diterapkan

- Napas menggerakkan dada, bahu, dan tulang belakang dengan ritme yang sedikit bervariasi.
- Pinggul bergeser perlahan untuk memindahkan tumpuan. Kedua kaki dijaga pada tempatnya dengan IK dua ruas; lutut mengikuti perubahan postur.
- Saat mendengarkan: sedikit condong, mengangguk sesekali, tatapan dan kepala mengikuti perhatian. Saat berpikir: postur dan pandangan berubah lebih tenang.
- Saat berbicara: tangan bergantian memberi gestur menawarkan, menjelaskan, menenangkan, bertanya, atau membuka kedua tangan. Pergelangan dan jari mengikuti; kepala dan badan memberi penekanan kecil berdasarkan energi audio.
- Gestur mempunyai awalan, jeda, dan pelepasan. Pergantian keadaan serta interupsi mengembalikan tubuh ke posisi santai tanpa langsung melompat ke pose awal.
- Quaternion dan peredam berbasis waktu menjaga transisi pada 30/60 fps. Pose dari mixer dipulihkan sebelum lapisan gerak dihitung ulang, sehingga rotasi tidak menumpuk.
- Animasi manual tetap mendapat kendali ketika diputar. Animasi otomatis tidak dimulai selama percakapan atau pratinjau; saat percakapan dimulai, animasi berkas memudar menuju gerakan percakapan.
- Intensitas dapat diatur dari 0,35× sampai 1,35×. Reduced motion meniadakan gestur tangan dan mempertahankan gerakan napas kecil. Render berhenti ketika halaman tersembunyi.
- Pratinjau 13 detik menampilkan keadaan mendengarkan, berpikir, berbicara, lalu tenang, tanpa permintaan LLM/TTS dan tanpa mengaktifkan mikrofon.

## Verifikasi

`node tests/natural-motion.mjs`: **10/10 lulus**. Cakupannya tumpuan kaki selama simulasi 60 detik, rotasi yang tidak menumpuk, prioritas animasi manual, reduced motion, tulang opsional, model dengan skala/rotasi berbeda, perpindahan keadaan, pratinjau, interupsi, serta kesetaraan postur pada 30/60 fps. Ini pengujian rig sintetis, bukan pengukuran FPS render model Raiden.

`py -B -m unittest discover -s tests -v`: **23/23 lulus**. Pemeriksaan sintaks modul `app.js` dan `conversation.js` juga lulus.

Browser bawaan dipakai untuk pemeriksaan model Raiden asli:

- Napas/postur, anggukan mendengarkan, gestur berbicara, animasi manual, kembali ke mode alami, slider intensitas, dan reduced motion diperiksa.
- Ukuran 320×740 dan 1440×900: canvas sesuai viewport, tanpa overflow horizontal. Pada 320 piksel, seluruh tubuh dan gestur tangan tetap terlihat.
- Sampel diagnostik kaki mentah dan kaki normal pada gerakan alami menunjukkan drift **0,00 mm setelah pembulatan**. Penguncian kaki sengaja tidak menimpa animasi manual.
- Balasan Jepang Makoto diputar bersama gestur `offer`, gaya `warm`, dan lip-sync. Setelah selesai, avatar kembali ke idle.
- Satu permintaan sintesis panjang sebelumnya mengalami timeout. Proses suara milik aplikasi dipulihkan, lalu uji singkat berhasil. Uji berhasil itu mencatat teks pertama 920 ms, audio pertama siap 8.236 ms, seluruh permintaan 10.993 ms. Angka ini sampel lokal, bukan jaminan latensi setiap balasan. Kesiapan web dan suara kembali terkonfirmasi sesudahnya.

Bukti: `motion-tests.txt`, `browser-evidence.json`, `speaking.jpg`, `mobile-gesture-320.jpg`, `manual-wave.jpg`, `reduced-motion.jpg`, dan `live-speaking.jpg`.

Gerakan ini dibuat secara prosedural untuk percakapan, belum memakai motion capture atau memahami makna setiap kata. Arah gestur dipilih dari gaya balasan dan keadaan percakapan. Model Raiden diperiksa langsung; model unggahan lain tetap memerlukan pemeriksaan visual karena proporsi dan pakaian berbeda.

Salinan tiga berkas antarmuka sebelum perubahan tersedia di `backups/before-natural-motion/`.
