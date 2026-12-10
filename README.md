# HRS Idea Auto

Bot Telegram untuk memeriksa halaman penawaran trial Idea.ai dan menautkan akun Idea.ai lewat browser di VPS.

- `/trial` atau tombol Cek ulang: membuka Chromium baru dan mengirim tangkapan layar halaman publik Idea.ai.
- **Set Akun**: kirim `email|password`, bot membuka beranda `IDEA_LOGIN_URL`, menekan tombol "Log in" di header, lalu mengisi modal auth. Pilih mode **Masuk** (akun yang sudah ada) atau **Daftar** (akun baru, termasuk mencentang persetujuan Privacy Policy) lewat tombol di bawah pesan, lalu tekan **Kirim form**. Hasil dibaca dari halaman: modal tertutup berarti berhasil, teks penolakan situs (mis. "The password you entered … is incorrect") diteruskan apa adanya ke Telegram, dan permintaan verifikasi email dilaporkan sebagai akun dibuat (bukan gagal). Bot menunggu sampai `IDEA_RESULT_TIMEOUT_S` detik (bawaan 45) sampai ada tanda pasti, karena situs kadang butuh puluhan detik dan tidak mengubah URL. Bila situs meminta OTP, bot menunggu kode 4–8 digit dengan batas `IDEA_OTP_MAX` percobaan dan `IDEA_OTP_TIMEOUT_MIN` menit.
- **Pengisian mirip manusia**: kolom email, sandi, dan OTP diklik dan diketik per karakter dengan jeda acak, kursor digerakkan dulu ke elemen, dan ada jeda sebelum menekan tombol. Chromium juga dijalankan tanpa tanda `navigator.webdriver`.
- **Coba isi ulang** selalu memulai dari nol: folder sesi browser chat itu dihapus, Chromium dijalankan ulang, lalu modal login/daftar dibuka dan diisi kembali. Hal yang sama dilakukan bot otomatis saat pindah proxy.
- **Set VCC** dan **Mulai Proses**: penanda lokal dan pemeriksaan halaman publik; checkout dan pengisian kartu belum diotomatiskan.
- **🧬 Fingerprint**: atur zona waktu browser (`Asia/Jakarta`, `Europe/Berlin`, …) dan daftar proxy (maksimal 20). Proxy aktif dipakai saat Set Akun. Bila situs menandai browser sebagai bot, bot otomatis pindah ke proxy berikutnya dan mengulang login dengan sesi browser baru, maksimal 3 kali. Pengaturan disimpan per chat di `data/fingerprint-<chatId>.json`, ditulis atomik (file sementara lalu rename) dan disalin ke `~/.hrs-idea/` supaya tidak hilang saat panel restart atau redeploy; bila file utama hilang, salinan itu dipulihkan otomatis. Ubah lokasi lewat `IDEA_DATA_DIR` dan `IDEA_DATA_BACKUP_DIR`.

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
