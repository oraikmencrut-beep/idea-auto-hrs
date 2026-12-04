# HRS Idea Auto

Bot Telegram untuk memeriksa halaman penawaran trial Idea.ai. Perintah `/trial` mengirim tangkapan layar halaman publik. Tombol Cek ulang membuka sesi Chromium baru. Login, OTP, dan checkout belum diimplementasikan.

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
