🌐 **[English](README.md)**

# Auto Read Story Whatsapp

Auto Read Story/Status WhatsApp adalah bot sederhana yang memungkinkan kamu melihat, menyukai, dan mendownload status/story teman-teman WhatsAppmu secara otomatis, sehingga kamu menjadi orang pertamax yang melihat dan menyukai storynyaw.

<div align="center">
  <img src="img/testing.jpg" alt="testing" width="500">
  <div>Melihat dan menyukai story secara otomatis</div>
  <br>
  <img src="img/testing2.jpeg" alt="testing" width="500">
  <div>Mendownload media(foto, video, dan audio) dari story secara otomatis jika fitur downloadMediaStatus diaktifkan</div>
  <br>
  <img src="img/testing3.jpeg" alt="testing" width="500">
  <div>Terdapat beberapa perintah (command) untuk mengaktifkan atau menonaktifkan fitur yang tersedia dengan mengetik #menu.</div>
</div>

## Fitur:

1. **Auto Read Status**: Melihat status secara otomatis jika fitur ini diaktifkan.
2. **Auto Like Status**: Menyukai status secara otomatis jika fitur ini diaktifkan.
3. **Download Media**: Mendownload media (foto, video, audio) dari status secara otomatis jika fitur ini diaktifkan.
4. **Sensor Nomor**: Menyensor nomor yang ada di dalam status jika fitur ini diaktifkan.
5. **Anti-Telpon**: Menolak panggilan telepon secara otomatis jika fitur ini diaktifkan.
6. **Auto Kick Story Grup**: Kick/mengeluarkan member yang terdeteksi mentag grup di story mereka.
7. **Blacklist**: Mengatur hanya nomor tertentu yang statusnya tidak akan dilihat.
8. **Whitelist**: Mengatur hanya nomor tertentu yang statusnya akan dilihat.
9. **Emojis**: Mengatur emoji yang digunakan untuk menyukai status.
10. **View Once**: Mengambil/mendownload foto, video, audio dari pesan yang hanya dapat dilihat sekali.
11. **Multi Bahasa**: Mengubah bahasa pesan bot dan terminal dengan `#lang` (`id`/`en`).
12. **Post Story**: Posting story/WhatsApp Status langsung dari bot — berupa teks, foto, video, atau audio. Bisa diposting ke semua kontak atau ke kontak tertentu saja. Kontak otomatis tersinkron dari HP kamu ke file `contacts.json`.
13. **Group Status**: Posting status ke dalam grup (hanya terlihat oleh member grup) berupa teks, foto, video, atau audio, plus auto read/like status grup yang masuk.

## Instalasi :

### Windows

1. Nodejs :<br>
   https://nodejs.org/id
2. Git :<br>
   https://git-scm.com/downloads

### Ubuntu/Debian

1. Nodejs :
   ```bash
   curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash && nvm install 22
   ```
2. Git :
   ```bash
   sudo apt update && sudo apt install -y git
   ```

### Termux (Android)

1. Nodejs + git :
   ```bash
   pkg update && pkg install git nodejs-lts
   ```

## Cara menjalankan bot :

1. Buka Terminal kesayangan kalian (⁠ ⁠╹⁠▽⁠╹⁠ ⁠) 👍
2. Clone repository dengan mengetik:
   ```bash
   git clone https://github.com/jauhariel/AutoReadStoryWhatsapp.git
   ```
3. Masuk ke dalam folder repository dengan mengetik:
   ```bash
   cd AutoReadStoryWhatsapp
   ```
4. Instal dependensi yang diperlukan dengan mengetik:
   ```bash
   npm i
   ```
5. Jalankan bot dengan mengetik:
   ```bash
   npm start
   ```
6. Enjoy
<hr>

## Posting story dengan bot :

Setelah login, bot akan otomatis mensinkronkan daftar kontak HP kamu ke file <strong>contacts.json</strong>. Tunggu sampai bot mengirim pemberitahuan "sinkronisasi kontak selesai" di chat, lalu kamu bisa memakai perintah berikut:

1. **Post story berupa teks** — ketik di chat bot:
   ```
   #poststory halo semua 👋
   ```
2. **Post story foto/video** — kirim foto/video di chat bot dengan caption `#poststory` (bisa ditambah caption: `#poststory captionnya`), atau reply foto/video dengan perintah `#poststory`.
3. **Post story audio** — reply pesan audio/voice note dengan perintah `#poststory`.
4. **Post story ke kontak tertentu saja** — tambahkan daftar nomor setelah tanda `|`:
   ```
   #poststory halo | 628123456789,628987654321
   ```
   Story hanya akan terlihat oleh nomor yang kamu daftarkan (seperti fitur "Bagikan dengan kontak pilihanku" di WhatsApp). Tanpa daftar nomor, story terlihat oleh semua kontak yang tersinkron.
5. **Cek daftar kontak** — ketik `#listkontak` untuk melihat jumlah kontak yang sudah tersinkron, atau `#listkontak budi` / `#listkontak 62812` untuk mencari kontak berdasarkan nama/nomor.

## Posting group status (status grup) :

Group status adalah status yang hanya bisa dilihat oleh member grup, seperti fitur "Bagikan ke grup" di WhatsApp.

1. **Post story grup berupa teks** — ketik di dalam grup tujuan:
   ```
   #postgroupstory halo semua 👋
   ```
2. **Post story grup foto/video** — kirim foto/video di grup dengan caption `#postgroupstory`, atau reply foto/video dengan perintah `#postgroupstory`.
3. **Post story grup audio** — reply pesan audio/voice note di grup dengan perintah `#postgroupstory`.
4. **Post ke grup lain dari chat pribadi bot** — tambahkan nama grup setelah tanda `|`:
   ```
   #postgroupstory halo semua | nama grup
   ```
5. **Cek daftar grup** — ketik `#listgrup` untuk melihat daftar grup yang kamu ikuti, atau `#listgrup kerja` untuk mencari grup berdasarkan nama.
<hr>

## Catatan

```js
   {
    "language": "id", // bahasa pesan bot & terminal: "id" (Indonesia) atau "en" (Inggris)
    "autoReadStatus": true, // ubah jadi false jika tidak ingin otomatis melihat status
    "autoLikeStatus": true, // ubah jadi false jika tidak ingin otomatis menyukai status
    "downloadMediaStatus": false, // ubah jadi true jika ingin mendownload media(foto, video, audio) dari status
    "sensorNomor": true, // ubah jadi false jika tidak ingin menyensor nomor yang ada di dalam status
    "antiTelpon": false, // ubah jadi true jika ingin mengaktifkan fitur anti-telepon
    "autoKickStory": false, // ubah jadi true jika ingin mengaktifkan fitur kick tag grup story
    "blackList": [ // nomor yang ada di dalam array ini tidak akan dilihat statusnya
        "628987654321",
        "628123456789"
    ],
    "whiteList": [], // jika array ini tidak kosong, hanya nomor yang ada di dalam array ini yang akan dilihat statusnya
    "emojis": [ // mengatur emoji yang digunakan untuk menyukai status
        "💚",
        "❤️",
        "👍"
    ]
   }
```

1. Kamu bisa menambahkan nomor yang tidak ingin kamu lihat story-nya secara otomatis di file <strong>config.json</strong> dengan menambahkan nomor pada array <strong>blackList</strong>.
2. Kamu bisa menambahkan hanya nomor tertentu yang ingin kamu lihat story-nya secara otomatis di file <strong>config.json</strong> dengan menambahkan nomor pada array <strong>whiteList</strong>.
3. Jika kamu ingin melihat story dari semua kontak, kosongkan array <strong>blackList</strong> dan <strong>whiteList</strong> yang ada di file <strong>config.json</strong>.

4. Ubah nilai <strong>autoReadStatus</strong> yang terdapat di file <strong>config.json</strong> menjadi false untuk menonaktifkan fitur auto-read pada status, atau ubah menjadi true untuk mengaktifkannya.

5. Ubah nilai <strong>autoLikeStatus</strong> yang terdapat di file <strong>config.json</strong> menjadi false untuk menonaktifkan fitur auto-like pada status, atau ubah menjadi true untuk mengaktifkannya.

6. Ubah nilai <strong>downloadMediaStatus</strong> yang terdapat di file <strong>config.json</strong> menjadi true untuk secara otomatis mendownload media (foto, video, audio) dari status, atau ubah menjadi false untuk menonaktifkan fitur tersebut.

7. Ubah nilai <strong>antiTelpon</strong> yang terdapat di file <strong>config.json</strong> menjadi true untuk mengaktifkan fitur anti-telepon, atau ubah menjadi false untuk menonaktifkannya.

8. Ubah nilai <strong>autoKickStory</strong> yang terdapat di file <strong>config.json</strong> menjadi true untuk mengaktifkan fitur kick member yg terdeteksi tag grup di story mereka, atau ubah menjadi false untuk menonaktifkannya.

9. Ubah nilai <strong>emojis</strong> yang terdapat di file <strong>config.json</strong> untuk mengatur emoji yang digunakan untuk menyukai status. Kamu bisa menambahkan atau mengubah emoji sesuai keinginan.

10. Ketik <strong>#lang en</strong> atau <strong>#lang id</strong> di chat bot untuk mengubah bahasa pesan bot dan terminal. Saat pertama kali dijalankan, terminal juga akan menanyakan pilihan bahasa.

11. Klik <strong>CTRL</strong> dan <strong>C</strong> pada keyboard secara bersamaan untuk memberhentikan bot!
12. Hapus folder <strong>sessions</strong> jika ingin login dengan nomor lain atau jika terjadi masalah login, seperti stuck di 'menghubungkan ke wangsaf', lalu jalankan ulang dengan mengetik:

```bash
npm start
```
