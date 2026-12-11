# HRS Idea Auto

Bot Telegram untuk memeriksa halaman penawaran trial Idea.ai dan menautkan akun Idea.ai lewat browser di VPS.

- `/trial` atau tombol Cek ulang: membuka Chromium baru dan mengirim tangkapan layar halaman publik Idea.ai.
- **Set Akun**: kirim `email|password`, bot membuka beranda `IDEA_LOGIN_URL`, menekan tombol "Log in" di header, lalu mengisi modal auth. Pilih mode **Masuk** (akun yang sudah ada) atau **Daftar** (akun baru, termasuk mencentang persetujuan Privacy Policy) lewat tombol di bawah pesan, lalu tekan **Kirim form**. Hasil dibaca dari halaman: modal tertutup berarti berhasil, teks penolakan situs (mis. "The password you entered … is incorrect") diteruskan apa adanya ke Telegram, dan permintaan verifikasi email dilaporkan sebagai akun dibuat (bukan gagal). Bot menunggu sampai `IDEA_RESULT_TIMEOUT_S` detik (bawaan 45) sampai ada tanda pasti, karena situs kadang butuh puluhan detik dan tidak mengubah URL. Bila situs meminta OTP, bot menunggu kode 4–8 digit dengan batas `IDEA_OTP_MAX` percobaan dan `IDEA_OTP_TIMEOUT_MIN` menit.
- **Pengisian mirip manusia**: kolom email, sandi, dan OTP diklik dan diketik per karakter dengan jeda acak, kursor digerakkan dulu ke elemen, dan ada jeda sebelum menekan tombol. Chromium juga dijalankan tanpa tanda `navigator.webdriver`.
- **Coba isi ulang** selalu memulai dari nol: job chat itu di antrean maupun yang sedang berjalan dibatalkan lebih dulu, folder sesi browser chat itu dihapus, Chromium dijalankan ulang, lalu modal login/daftar dibuka dan diisi kembali. Hal yang sama dilakukan bot otomatis saat pindah proxy.
- **Antrean & hemat resource (VPS 3 GB)**: maksimal `IDEA_MAX_BROWSER_JOBS` (bawaan 1) pekerjaan Chromium berjalan bersamaan; pekerjaan lain masuk antrean maksimal `IDEA_MAX_JOB_QUEUE` (bawaan 4) dan ditolak dengan pesan ramah saat penuh. Job yang menggantung lebih dari `IDEA_JOB_TIMEOUT_MIN` menit (bawaan 15; boleh pecahan, mis. `0.05` = 3 detik untuk pengujian) dihentikan. Chromium dijalankan dengan bendera hemat (`--disable-extensions`, `--mute-audio`, dan lainnya; matikan lewat `IDEA_DISABLE_CHEAP_FLAGS` bila diperlukan). `--disable-gpu` dan `--disable-software-rasterizer` tidak dipakai karena mematikan WebGL (SwiftShader), dan Chrome mobile/desktop sungguhan selalu punya WebGL.
- **Dashboard satu pesan**: progres Set Akun dikirim sebagai satu pesan yang diedit — bukan pesan foto baru — termasuk tangkapan layar (edit media). Update dibatasi `IDEA_EDIT_THROTTLE_MS` (bawaan 1500), `MESSAGE_NOT_MODIFIED` diabaikan, dan 429 Telegram ditunggu sesuai `retry_after`.
- **Monitoring ringan**: setiap `IDEA_MONITOR_S` detik (bawaan 60) bot mencatat `RSS/heap/Chromium/job` ke terminal bila ada yang aktif.
- **Set VCC** dan **Mulai Proses**: penanda lokal dan pemeriksaan halaman publik; checkout dan pengisian kartu belum diotomatiskan.
- **🧬 Fingerprint**: atur zona waktu browser (`Asia/Jakarta`, `Europe/Berlin`, …) dan daftar proxy (maksimal 20). Proxy aktif dipakai saat Set Akun. Sebelum browser login dibuka, bot mengecek proxy lewat `https://www.idea.ai/cdn-cgi/trace` dan melaporkan negara keluar serta IP-nya dalam satu pesan yang diedit (contoh: "Proxy 1.2.3.4:8080 (#1/1) login ke idea.ai dengan negara DE (IP …)"); kegagalan cek tidak menghentikan login. Bila negara proxy punya pemetaan zona waktu (39 negara, `COUNTRY_TZ` di bot.js), zona waktu browser otomatis disesuaikan dengan negara proxy dan perubahannya dilaporkan; browser sendiri menampilkan sidik jari yang konsisten (plugins Chrome asli, WebGL tanpa pengaku GPU palsu, viewport 1440x900 di semua sesi). Submenu ini juga punya tombol **🔍 Diagnostik** yang membuka browser sementara dengan peluncur dan sidik jari yang sama seperti sesi login (proxy, zona waktu, skrip stealth, Client Hints), lalu melaporkan dalam satu pesan yang diedit: build yang terpakai (channel `chromium` atau headless shell), negara/IP keluar proxy, UA, `navigator.webdriver`, Client Hints, jumlah plugins, layar vs viewport, renderer WebGL, dan `AudioContext` — beserta daftar hal yang perlu diperhatikan. Profil dibaca di halaman idea.ai yang sudah terbuka, karena `navigator.userAgentData` tidak ada di `about:blank`. Diagnostik hanya membaca; tidak mengubah sesi, proxy, atau sidik jari. Bila situs menandai browser sebagai bot, bot otomatis pindah ke proxy berikutnya dan mengulang login dengan sesi browser baru, maksimal 3 kali. Pengaturan disimpan per chat di `data/fingerprint-<chatId>.json`, ditulis atomik (file sementara lalu rename) dan disalin ke `~/.hrs-idea/` supaya tidak hilang saat panel restart atau redeploy; bila file utama hilang, salinan itu dipulihkan otomatis. Ubah lokasi lewat `IDEA_DATA_DIR` dan `IDEA_DATA_BACKUP_DIR`.

Semua selector auth dapat diganti lewat `.env` bila situs berubah.

Browser dijalankan dengan `channel: chromium` (headless baru) dan user agent Chrome biasa, karena headless shell bawaan menuliskan "HeadlessChrome" dan langsung dicurigai. Bila build chromium belum ada di server, bot otomatis mundur ke headless shell. Ubah lewat `IDEA_BROWSER_CHANNEL=none`, `IDEA_BROWSER_UA`, dan `IDEA_BROWSER_TZ`.

Mode **Daftar** masih bisa ditolak proteksi anti-bot Idea.ai ("We could not verify that you are human"); bot akan menyebutnya sebagai penolakan anti-bot, bukan salah sandi. Mode **Masuk** tidak terkena pemeriksaan itu.

Browser Playwright perlu dipasang di server: `npx playwright install chromium` (jangan `--only-shell`, karena `channel: chromium` butuh build penuh). Di container Pterodactyl, arahkan `TMPDIR` ke folder yang lega karena `/tmp` biasanya kecil.

## Jalankan di VPS

Gunakan Node.js 22.9 atau lebih baru. Dari direktori repo jalankan:

```sh
npm install
npx playwright install --with-deps chromium
cp -n .env.example .env
nano .env
npm start
```

Isi `BOT_TOKEN` menggunakan token BotFather di VPS. Isi `IDEA_TRIAL_URL` dengan halaman penawaran publik resmi yang ingin diperiksa. Buka chat pribadi bot lalu kirim `/trial`.
