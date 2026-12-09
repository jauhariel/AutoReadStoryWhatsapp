// Patch Baileys: status grup media kehilangan atribut `mediatype`.
//
// MASALAH
//
// `sendMessage(jid, { image }, { groupStatus: true })` menghasilkan pesan yang
// benar dari sisi protobuf, tetapi WhatsApp tidak menampilkannya sebagai status
// grup. Status teks berhasil, gambar/video/audio selalu gagal.
//
// Penyebabnya di node_modules/.../lib/Socket/messages-send.js. Setelah pesan
// dibungkus groupStatusMessageV2, Baileys menghitung jenis media dari pesan
// yang SUDAH dibungkus:
//
//     const mediaType = getMediaType(message.pollCreationOptionImageMessage
//         ? (normalizeMessageContent(message) ?? message)
//         : (message.associatedChildMessage?.message ?? message));
//
// Untuk status grup, `message` hanya berisi satu key: `groupStatusMessageV2`.
// `getMediaType()` mencari imageMessage/videoMessage/audioMessage di level
// atas, jadi ia mengembalikan "" dan `extraAttrs['mediatype']` tidak pernah
// diisi. Node `<enc>` pun dikirim tanpa mediatype, dan server tidak mengenali
// payload sebagai media. Pesan teks tidak butuh atribut itu — itulah kenapa
// teks tetap berhasil.
//
// PERBAIKAN
//
// Cabang non-poll juga membuka wrapper dulu lewat normalizeMessageContent().
// Untuk pesan biasa hasilnya tidak berubah, karena fungsi itu mengembalikan
// key yang sama.
//
// Patch ini idempoten dan dijalankan setiap startup, jadi tetap berlaku
// setelah `npm install` ulang tanpa langkah manual.
const fs = require("fs");
const path = require("path");

const TARGET = path.join(
  __dirname,
  "..",
  "node_modules",
  "@whiskeysockets",
  "baileys",
  "lib",
  "Socket",
  "messages-send.js",
);

// Baris lama: cabang non-poll memakai message apa adanya (masih terbungkus).
const NEEDLE =
  "                : (message.associatedChildMessage?.message ?? message));";
// Baris baru: buka wrapper lebih dulu agar getMediaType melihat imageMessage.
const REPLACEMENT =
  "                : (normalizeMessageContent(message.associatedChildMessage?.message ?? message) ??\n" +
  "                    message.associatedChildMessage?.message ?? message));";

/**
 * Terapkan patch bila belum ada.
 * @returns {{ applied: boolean, alreadyPatched: boolean, reason?: string }}
 */
function patchGroupStatusMedia() {
  let src;
  try {
    src = fs.readFileSync(TARGET, "utf8");
  } catch (err) {
    return { applied: false, alreadyPatched: false, reason: err.message };
  }

  if (src.includes(REPLACEMENT)) {
    return { applied: false, alreadyPatched: true };
  }

  if (!src.includes(NEEDLE)) {
    // Versi Baileys berubah dan baris targetnya tidak ada lagi. Jangan
    // menebak-nebak: laporkan agar bisa diperiksa, bukan merusak file.
    return {
      applied: false,
      alreadyPatched: false,
      reason: "baris target tidak ditemukan (versi Baileys berbeda?)",
    };
  }

  const patched = src.replace(NEEDLE, REPLACEMENT);

  // Backup sekali saja, agar bisa dipulihkan manual bila perlu.
  const backup = `${TARGET}.orig`;
  if (!fs.existsSync(backup)) {
    try {
      fs.writeFileSync(backup, src, "utf8");
    } catch {}
  }

  fs.writeFileSync(TARGET, patched, "utf8");
  return { applied: true, alreadyPatched: false };
}

module.exports = {
  patchGroupStatusMedia,
  NEEDLE,
  REPLACEMENT,
  TARGET,
};
