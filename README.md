# HRS Idea Auto

Bot Telegram untuk memeriksa halaman penawaran trial Idea.ai dan menautkan akun Idea.ai lewat browser di VPS.

- `/trial` atau tombol Cek ulang: membuka Chromium baru dan mengirim tangkapan layar halaman publik Idea.ai.
- **Set Akun**: kirim `email|password`, bot membuka beranda `IDEA_LOGIN_URL`, menekan tombol "Log in" di header, lalu mengisi modal auth. Pilih mode **Masuk** (akun yang sudah ada) atau **Daftar** (akun baru, termasuk mencentang persetujuan Privacy Policy) lewat tombol di bawah pesan, lalu tekan **Kirim form**. Hasil dibaca dari halaman: modal tertutup berarti berhasil, teks penolakan situs (mis. "The password you entered … is incorrect") diteruskan apa adanya ke Telegram. Bila situs meminta OTP, bot menunggu kode 4–8 digit dengan batas `IDEA_OTP_MAX` percobaan dan `IDEA_OTP_TIMEOUT_MIN` menit.
- **Set VCC** dan **Mulai Proses**: penanda lokal dan pemeriksaan halaman publik; checkout dan pengisian kartu belum diotomatiskan.

Semua selector auth dapat diganti lewat `.env` bila situs berubah.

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
