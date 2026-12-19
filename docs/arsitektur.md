# Arsitektur Idea HRS

## Temuan awal

Pada [Idea HRS 2e4ff3c](https://github.com/oraikmencrut-beep/idea-auto-hrs/blob/2e4ff3c1fe5c0e4a807516172d1ecfebfe354d00/bot.js), satu modul menginisialisasi Telegraf, memeriksa BOT_TOKEN, mengelola chat dan antrean, serta menjalankan Playwright. Mengimpor fungsi browser langsung berarti menjalankan startup bot. Beberapa alur mencoba ulang dengan proxy lain atau beralih ke koneksi langsung saat proxy gagal. Tes menyalin satu file ke direktori sementara dan mengaitkan stub pada import.

## Pemisahan modul

- `cli.js` dan `src/terminal.js` mengelola menu, input tanpa echo, progres, log, dan sinyal.
- `src/runtime.js` mengatur siklus hidup satu sesi CLI. Pemeriksaan proxy dilakukan sesuai kebutuhan sehingga VPS idle tidak membuat permintaan berkala.
- `src/browser/session.js` menangani browser CLI tanpa ketergantungan pada chat, profil permanen, atau pengaturan fingerprint lama. `src/browser/idea.js` memuat selector, pola OTP dan pencarian trial bersama.
- `src/browser/registration.js` memeriksa domain resmi dan hasil pendaftaran. `src/register.js` menangani input, tahap penolakan, dan jeda interaksi manual. Hanya tanda verifikasi visual di mode headed yang memunculkan prompt pemeriksaan ulang. Pembatasan HTTP dan penolakan eksplisit menghentikan alur. Setelah interaksi manual, CLI membaca hasil di tab dan origin yang sama tanpa mengulangi klik Register.
- `src/browser/legacy.js` menampung operasi browser lama termasuk profil, konteks persisten, pembacaan hasil autentikasi, dan diagnostik. `bot.js` memetakan hasil ke pesan, keyboard dan sesi chat. Penolakan situs tidak memicu rotasi atau pengiriman ulang form. Tunnel yang gagal menghentikan sesi login.
- `src/config.js` menyaring nilai yang disimpan. Direktori CLI terpisah dari profil dan data bot. File konfigurasi diperbarui dengan rename pada direktori yang sama.
- `src/proxy.js` membuat gateway loopback per sesi. Browser mendapat kredensial acak lokal. Gateway membuat permintaan ke satu upstream yang dikonfigurasi dan mengganti autentikasi lokal dengan autentikasi upstream. Jalur HTTPS memakai CONNECT tanpa mendekripsi isi tunnel. Socket ditutup saat sesi berakhir.

## Referensi PetaniProxy

Analisis memakai [PetaniProxy 486cf88](https://github.com/itzluthfi/petani-proxy/tree/486cf88b6944c5ec11c9084d033d3aca2181ba1e/core) oleh itzluthfi. Implementasi Node.js ditulis untuk proyek ini. [Teks dan atribusi MIT](PetaniProxy-LICENSE.txt) disertakan.

| Modul referensi | Penerapan di CLI |
| --- | --- |
| `checker.py` dan `fast_validator.py` | Ukur latensi dan validasi respons dengan batas waktu. Satu target HEAD, verifikasi TLS tetap aktif. |
| `pool_scheduler.py` | Periksa ulang setelah 90 detik saat ada aksi. Hentikan sesi jika tidak sehat. |
| `server.py` dan [`proxy_bridge.py`](https://github.com/itzluthfi/petani-proxy/blob/486cf88b6944c5ec11c9084d033d3aca2181ba1e/core/proxy_bridge.py#L158-L197) | Pisahkan proxy pilihan dari gateway lokal. Batasi alamat dengar, jumlah koneksi dan lama menunggu upstream. Bedakan autentikasi proxy, CONNECT, TLS, DNS dan timeout saat pemeriksaan. Simpan hanya kategori kegagalan selama pemeriksaan, tanpa meneruskan pesan mentah proxy. |

Pool publik, pengisian otomatis, pemilihan acak, perpindahan proxy ketika diblokir, dan modul untuk melewati verifikasi tidak digunakan.
