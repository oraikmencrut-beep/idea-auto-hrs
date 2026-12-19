# Mode Telegram lama

Mode ini terpisah dari `npm run cli`. Gunakan Node.js 22.9+ dengan Telegraf opsional terpasang.

```sh
npm install --include=optional
npx playwright install chromium
cp -n .env.example .env
chmod 600 .env
nano .env
npm start
```

Isi `BOT_TOKEN` hanya untuk bot. `IDEA_TRIAL_URL` dan `IDEA_LOGIN_URL` dibatasi ke HTTPS resmi Idea.ai. Bot menggunakan profil dan pengaturan per chat yang berbeda dari CLI.

- Kirim `/trial` dalam chat pribadi untuk memeriksa penawaran publik. Gunakan `/status` untuk melihat status dan `/batal` untuk menghentikan proses akun.
- **Set Akun** tetap memakai alur login atau daftar melalui pesan, tombol kirim, dan OTP. **Coba isi ulang** memulai profil baru. **Lepaskan** melalui `/lepaskan` menghapus sesi. **Set VCC** hanya penanda kesiapan dan tidak mengisi kartu otomatis.
- **Fingerprint** menyediakan pengaturan zona waktu, pemilihan manual proxy milik pengguna, dan diagnostik. Gunakan hanya proxy tepercaya. Ketika situs meminta verifikasi, hentikan otomasi dan gunakan jalur resmi. Tidak ada percobaan ulang otomatis dengan proxy lain atau koneksi langsung.
- `IDEA_MAX_BROWSER_JOBS`, `IDEA_MAX_JOB_QUEUE`, dan `IDEA_JOB_TIMEOUT_MIN` mengatur antrean bot. Selector, batas OTP, waktu tunggu hasil, dan lokasi data tersedia di `.env.example`.

Mode ini mengirim data lewat Telegram dan memakai file profil persisten. Pengaturan proxy lama dapat memuat kredensial dalam file lokal serta salinan cadangannya. Lindungi direktori `.sessions/`, `data/` dan `~/.hrs-idea/`. Untuk input rahasia yang tetap di terminal gunakan mode CLI.
