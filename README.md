# Idea HRS untuk terminal VPS

Jalankan Chromium dari terminal dengan Node.js dan Playwright. CLI tidak memuat bot, tidak membaca `.env` Telegram, dan tidak memerlukan `BOT_TOKEN` atau `TELEGRAM_CHAT_ID`. Mode Telegram lama tersedia terpisah melalui [panduan bot](docs/telegram.md).

## Instalasi

Gunakan Node.js 22.9+ dengan npm. Untuk menjalankan semua tes gunakan Node.js 22.15+ atau 24 karena stub bot memakai `registerHooks`. Jalankan sebagai pengguna VPS biasa dengan direktori home privat. Dari direktori proyek jalankan

```sh
npm install
npx playwright install chromium
npm run cli
```

Untuk instalasi khusus CLI, gunakan `npm install --omit=optional` agar Telegraf tidak ikut diinstal. Jika pustaka sistem Chromium belum tersedia di Linux, gunakan `npx playwright install --with-deps chromium` pada sistem yang didukung. Pasang browser sebagai pengguna yang menjalankan CLI.

Headless adalah mode bawaan. `npm run cli -- --headed` memerlukan desktop atau display grafis pada mesin tempat proses berjalan. `npm run cli -- --headless` memaksa headless. Opsi ini hanya berlaku saat proses dimulai. Jika mesin sudah memiliki Google Chrome, `IDEA_CLI_CHANNEL=chrome npm run cli` memilih Chrome lokal melalui Playwright. Tanpa variabel itu CLI memakai channel `chromium`.

## Menggunakan dashboard

Pilih nomor lalu tekan Enter. Gunakan hanya pada situs dan akun yang boleh Anda akses. Jika melihat CAPTCHA, penolakan akses, atau pembatasan layanan, hentikan otomasi dan ikuti petunjuk resmi situs.

| Menu | Tindakan |
| --- | --- |
| 1 | Buka URL HTTP/HTTPS, atau tekan Enter untuk `https://www.idea.ai/`. Dashboard hanya menampilkan origin. Jangan letakkan rahasia di URL. |
| 2 | Klik satu elemen dengan selector Playwright, misalnya `#lanjut` atau `text=Masuk`. |
| 3 | Isi kolom seperti `input[name="nama"]`. Nilainya tidak ditampilkan. Ulangi untuk kolom lain. |
| 4 | Login di halaman aktif. Periksa alamat tujuan, pilih selector pengguna, sandi, dan tombol, lalu masukkan kredensial secara tersembunyi. |
| 5 | Masukkan OTP manual 4–8 digit, termasuk nol di depan. Isi selector tombol untuk mengirim, kosongkan untuk hanya mengisi. |
| 6 | Simpan PNG viewport ke direktori privat. Periksa lokasi yang tercetak di terminal. |
| 7 | Simpan mode, timeout, atau satu proxy tepercaya. Menyimpan pengaturan menutup sesi yang aktif. |
| 8 | Uji proxy dan tampilkan latensi tanpa membuka tab baru. |
| 9 | Tutup browser dan gateway, hapus sesi aktif dari memori. |
| 10 | Periksa teks penawaran trial pada halaman aktif. Fitur ini tidak mengonfirmasi kelayakan akun atau biaya. |
| 11 | Buka pendaftaran resmi Idea.ai, masukkan satu akun dalam format `email\|password` dan tunggu petunjuk verifikasi. |
| 12 | Buka login resmi Idea.ai, masukkan satu akun dalam format `email\|password` dan tunggu petunjuk verifikasi. |
| 0 | Keluar. Ctrl+C, EOF, SIGTERM, dan SIGHUP juga menutup sesi. |

### Login atau daftar di Idea.ai

Menu **12** membuka login akun yang sudah ada. Menu **11** membuat akun nyata. Keduanya membuka situs resmi secara langsung. Di terminal gunakan `npm run cli -- --login --headed` atau `npm run cli -- --register --headed`. Di VPS tanpa desktop ganti `--headed` dengan `--headless`.

Di Windows dengan Google Chrome dan Node.js terpasang, setelah `npm install` klik dua kali `idea.cmd` untuk membuka dashboard dengan browser terlihat. Dari PowerShell jalankan `.\idea.cmd --login`, `.\idea.cmd --register`, atau `.\idea.cmd --headless`. Perintah `.\idea.cmd test` menjalankan tes integrasi lokal.

1. Tunggu prompt **Email|password**. Ketik email sendiri, satu karakter `|`, lalu kata sandi. Seluruh baris disembunyikan. Pemisah pertama mengakhiri email sehingga sandi boleh mengandung `|`. Jangan sertakan sandi atau kode di argumen perintah.
2. Tekan Enter untuk mengizinkan program mengisi dan menekan **Log in** atau **Register for free** sekali. Baris kosong membatalkan tindakan. Bila ada persetujuan Privacy Policy, baca di situs sebelum memilih `y`.
3. Saat kolom OTP muncul, program langsung meminta kode di terminal. Masukkan 4–8 digit, termasuk nol awal. Jika situs mengirim tautan verifikasi, ikuti petunjuk pada email.
4. CLI menunggu respons hingga 45 detik per tahap. Jika hasil belum jelas, cek halaman dan email. Mengklik Register belum membuktikan akun berhasil dibuat. Tidak ada percobaan ulang otomatis atau pembacaan email.

#### Jika pendaftaran berhenti

CLI menampilkan tahap terakhir yang diketahui, misalnya **Sebelum klik Register**, **Sesudah klik Register**, atau **Tahap OTP**. Munculnya widget verifikasi saja belum membuktikan bahwa alamat IP diblokir.

- **Verifikasi manusia**. Dalam mode `--headed`, selesaikan pemeriksaan resmi di Chrome. Lanjutkan sendiri hingga muncul OTP atau hasil pendaftaran. Tekan Enter di terminal untuk memeriksa tab yang sama, atau ketik `q` untuk berhenti. Program tidak mengirim ulang formulir. Jika tanda verifikasi masih terlihat, proses berhenti. Mode headless tidak dapat menerima interaksi visual.
- **HTTP 403, 451 atau penolakan eksplisit**. Akses atau verifikasi ditolak. Ikuti petunjuk situs. CLI tidak berpindah proxy.
- **HTTP 429**. Batas permintaan tercapai. Ikuti waktu tunggu dari situs dan periksa status akun terlebih dahulu.
- **HTTP 407 saat cek proxy**. Periksa autentikasi proxy di menu 7. Pesan DNS, TLS, timeout, dan respons endpoint pemeriksaan dilaporkan terpisah.

### Contoh login pada halaman formulir biasa

1. Buka halaman lewat menu 1. Gunakan menu 6 untuk memeriksa tampilan bila perlu.
2. Pilih 4. Tekan Enter tiga kali untuk selector bawaan email, sandi dan tombol submit. Jika formulir berbeda, masukkan selector unik seperti `#username`, `#pass`, `#login`. Pada domain resmi Idea.ai, selector bawaan juga membuka modal dan memilih mode masuk.
3. Isi pengguna dan sandi. Status form terkirim hanya berarti tombol ditekan. Verifikasi hasil melalui halaman atau screenshot.
4. Saat diminta, pilih 5. Gunakan Enter untuk mendeteksi kolom OTP atau isi misalnya `#otp`. Masukkan selector tombol misalnya `#verify`, lalu ketik kode. Tidak ada pembacaan email, pengambilan OTP otomatis, atau pengiriman ulang otomatis.

Gunakan selector yang cocok dengan satu elemen. Menu login juga membaca variabel lingkungan `IDEA_SEL_EMAIL`, `IDEA_SEL_PASSWORD`, `IDEA_SEL_OPEN_AUTH`, `IDEA_SEL_MODE_LOGIN`, `IDEA_SEL_SUBMIT_LOGIN` dan `IDEA_SEL_OTP` bila diekspor ke proses. Jika situs berubah, gunakan menu 2 dan 3 untuk langkah terpisah.

## Pengaturan dan privasi

Pada Linux, CLI membuat `~/.config/idea-hrs/` dengan izin `0700`. File konfigurasi dan screenshot dibuat dengan izin `0600`. Gunakan `IDEA_CLI_DIR` untuk memilih direktori khusus di luar repositori. Windows menggunakan ACL pengguna. Pengaturan dapat dibuat dari menu 7. Contoh `config.json` yang ditulis secara atomik

```json
{
  "headless": true,
  "timeoutMs": 30000,
  "proxy": "",
  "proxyAuth": false
}
```

Timeout operasi dan pemeriksaan proxy dapat diatur dari 1000 sampai 60000 ms. File rusak, symlink, atau izin Unix yang terlalu luas menghentikan startup. Periksa file serta pemilik direktori jika ini terjadi. CLI tidak menyimpan sandi, OTP, nilai form, cookie sesi, atau kredensial proxy di konfigurasi. Input rahasia tidak bergema di TTY. Log bertanda waktu ditulis ke terminal tanpa isi form, URL lengkap, atau error mentah Playwright. Gunakan `NO_COLOR=1` untuk menonaktifkan warna.

Screenshot dibuat hanya atas permintaan dan menutupi elemen input, textarea, dan area edit biasa. Teks halaman, elemen khusus dan isi frame masih dapat berisi informasi pribadi. Hapus PNG saat tidak diperlukan. Hindari perekaman sesi dan log debug browser ketika menggunakan akun nyata.

## Proxy tepercaya

1. Pilih 7 → 3 dan masukkan alamat seperti `https://proxy.example.org:8443` tanpa username, sandi, path, atau query. Gunakan hanya server yang Anda kelola atau percayai. CLI mendukung upstream HTTP atau HTTPS. Utamakan HTTPS untuk autentikasi Basic karena HTTP biasa tidak mengenkripsi koneksi ke proxy.
2. Pilih `y` bila proxy memakai Basic, atau `t` jika tidak. Kredensial diminta secara tersembunyi setiap kali gateway baru diperlukan.
3. Jalankan 8. Pemeriksaan mengirim HEAD melalui gateway ke `https://example.com/` dan menerima HTTP 200–399 tanpa mengikuti redirect. Untuk endpoint yang Anda kelola, misalnya `IDEA_HEALTH_URL=https://status.example.org/health npm run cli`. Pastikan endpoint mendukung HEAD.
4. Buka halaman dengan 1. Hasil pemeriksaan dipakai selama 90 detik dan diperbarui sebelum aksi berikutnya. Jika pemeriksaan gagal, sesi ditutup. Periksa endpoint, timeout, dan otorisasi proxy. Untuk kembali ke koneksi langsung secara eksplisit gunakan 7 → 4.

Gateway memakai port acak di `127.0.0.1`, autentikasi lokal sementara, penerusan HTTP, dan tunnel CONNECT untuk HTTPS. Tidak ada pengambilan proxy publik, rotasi otomatis, atau fallback langsung jika proxy gagal. Respons navigasi 403, 429, 451 dan sejumlah tanda verifikasi menghentikan aksi di halaman itu. Deteksi tidak mencakup setiap bentuk pembatasan.

## Sumber daya dan pengujian

Untuk VPS 3 GB, CLI menjalankan satu pekerjaan setiap saat. Chromium baru diluncurkan ketika halaman dibuka, memakai satu konteks sementara dengan satu tab 1280×720. Popup, service worker dan media streaming dibatasi. Situs yang bergantung padanya mungkin tidak berfungsi penuh. Browser dan gateway dilepas setelah 10 menit menunggu di menu utama. RSS pada dashboard hanya mengukur proses Node. Pemakaian total mengikuti situs dan lingkungan VPS.

```sh
npm test
npm run test:integration
```

Tes unit dan regresi memakai stub, termasuk simulasi kegagalan Telegram tanpa mengirim token. Dua tes dependensi Telegraf asli dilewati bila paket opsional tidak ada. Tes integrasi menjalankan Chromium headless dengan situs, formulir, dan proxy sementara di loopback. Tes tidak memakai akun, proxy publik, atau situs Idea.ai asli.

Lihat [catatan arsitektur](docs/arsitektur.md) untuk pemisahan modul dan referensi PetaniProxy.
