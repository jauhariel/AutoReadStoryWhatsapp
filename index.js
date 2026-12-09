// Patch Baileys HARUS dijalankan sebelum paketnya di-require: patch menulis
// ulang berkas di node_modules, dan itu hanya berpengaruh kalau modul belum
// dimuat ke memori. Karena itu baris ini diletakkan paling atas.
const { patchGroupStatusMedia } = require("./utils/baileysPatch");
const patchResult = patchGroupStatusMedia();

const {
  makeWASocket,
  DisconnectReason,
  useMultiFileAuthState,
  Browsers,
  jidNormalizedUser,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  prepareWAMessageMedia,
  generateWAMessageFromContent,
  normalizeMessageContent,
} = require("@whiskeysockets/baileys");
const pino = require("pino");
const readline = require("readline");
const qrcode = require("qrcode-terminal");
const fs = require("fs");
const path = require("path");
const colors = require("colors");
const moment = require("moment-timezone");
const { randomBytes } = require("crypto");

let useCode = true;
let loggedInNumber;

// laporkan hasil patch Baileys supaya kegagalan tidak diam-diam
if (patchResult.applied) {
  console.log("[patch] Baileys: status grup media diperbaiki (mediatype tidak lagi hilang).");
} else if (!patchResult.alreadyPatched) {
  console.error(
    `[patch] Gagal memperbaiki status grup media: ${patchResult.reason}\n` +
      "[patch] Status grup berupa gambar/video/audio mungkin tidak tampil.",
  );
}

function logCuy(message, type = "green") {
  moment.locale(lang);
  const now = moment().tz("Asia/Jakarta");
  console.log(
    `\n${now.format(" dddd ").bgRed}${
      now.format(" D MMMM YYYY ").bgYellow.black
    }${now.format(" HH:mm:ss ").bgWhite.black}\n`,
  );
  console.log(`${message.bold[type]}`);
}

const configPath = path.join(__dirname, "config.json");
let config = JSON.parse(fs.readFileSync(configPath, "utf-8"));

let {
  autoReadStatus,
  autoLikeStatus,
  downloadMediaStatus,
  sensorNomor,
  antiTelpon,
  autoKickStory,
  blackList,
  whiteList,
  emojis,
} = config;

const updateConfig = (key, value) => {
  config[key] = value;
  fs.writeFileSync(configPath, JSON.stringify(config, null, 4), "utf-8");
};

const locales = {
  id: require("./locales/id"),
  en: require("./locales/en"),
};
let lang = locales[config.language] ? config.language : "id";
const t = (key, ...args) => {
  const value = locales[lang][key] ?? locales.id[key];
  return typeof value === "function" ? value(...args) : value;
};

let welcomeMessage = false;

// ===== kontak & post story =====
const contactsPath = path.join(__dirname, "contacts.json");
let contacts = {};

// muat kontak tersimpan dari sesi sebelumnya
if (fs.existsSync(contactsPath)) {
  try {
    contacts = JSON.parse(fs.readFileSync(contactsPath, "utf-8"));
  } catch {
    contacts = {};
  }
}

let contactsSyncedNotified = false;

const saveContacts = () => {
  fs.writeFileSync(contactsPath, JSON.stringify(contacts, null, 4), "utf-8");
};

// kumpulkan kontak dari event baileys, hanya simpan nomor personal (@s.whatsapp.net)
const collectContacts = (list) => {
  let added = 0;
  for (const c of list) {
    if (!c || typeof c.id !== "string") continue;
    const jid = c.id;
    if (!jid.endsWith("@s.whatsapp.net")) continue;
    if (jid.startsWith(`${loggedInNumber}@`)) continue;

    const number = jid.split("@")[0].split(":")[0];
    if (!number || !/^\d+$/.test(number)) continue;

    const name = c.notify || c.name || c.verifiedName || c.username || null;
    if (contacts[number]) {
      // perbarui nama jika sebelumnya kosong
      if (!contacts[number].name && name) {
        contacts[number].name = name;
        added++;
      }
    } else {
      contacts[number] = { name };
      added++;
    }
  }
  if (added > 0) saveContacts();
  return added;
};

// beri tahu sekali ke pemilik bot bahwa kontak sudah tersinkron
const notifyContactsSynced = async (sock) => {
  if (contactsSyncedNotified) return;
  contactsSyncedNotified = true;
  const count = Object.keys(contacts).length;
  logCuy(t("contactsSyncedLog", count), "blue");
  await sock
    .sendMessage(`${loggedInNumber}@s.whatsapp.net`, {
      text: t("contactsSynced", count),
    })
    .catch(() => {});
};

// balas ke chat pribadi pemilik bot, mengutip pesan perintahnya.
// Quote dari grup ke chat pribadi didukung: Baileys mengisi contextInfo.remoteJid
// dengan chat asal kutipan, sehingga WhatsApp menampilkan pesan yang dibalas.
const replyToOwner = async (sock, msg, text) => {
  const ownerJid = `${loggedInNumber}@s.whatsapp.net`;
  await sock.sendMessage(ownerJid, { text }, { quoted: msg });
};

const statusPosterBusy = { value: false };

// kirim pesan ke status/story: audio pakai sendMessage (sudah didukung),
// media & teks pakai relayMessage + statusJidList (kontak tertentu)
const postStatus = async (sock, content, statusJidList) => {
  const options = { statusJidList: statusJidList || [] };

  if (content.audio) {
    // audio status dikirim langsung ke status@broadcast
    return sock.sendMessage("status@broadcast", {
      audio: content.audio,
      ptt: true,
      statusJidList: options.statusJidList,
    });
  }

  let message;
  if (content.text) {
    // status teks (font & warna seperti di WhatsApp)
    message = generateWAMessageFromContent(
      "status@broadcast",
      {
        extendedTextMessage: {
          text: content.text,
          textArgb: content.textColor ?? 0,
          backgroundArgb: content.backgroundColor ?? 0,
          font: content.font ?? 0,
        },
      },
      {},
    );
  } else {
    // upload media lalu bungkus ke pesan status
    const mediaType = content.image ? "image" : "video";
    const prepared = await prepareWAMessageMedia(
      { [mediaType]: content[mediaType], caption: content.caption },
      { upload: sock.waUploadToServer, logger: pino({ level: "fatal" }) },
    );
    message = generateWAMessageFromContent("status@broadcast", prepared, {});
  }

  // WA memvalidasi status dengan messageSecret di messageContextInfo
  message.message.messageContextInfo = {
    ...(message.message.messageContextInfo || {}),
    messageSecret: randomBytes(32),
  };

  await sock.relayMessage("status@broadcast", message.message, options);
  return message.key.id;
};

// ===== group status =====
// group status = status yang hanya bisa dilihat oleh member grup (bukan status@broadcast)
const GROUP_CACHE_TTL_MS = 5 * 60 * 1000;
let groupCache = { fetchedAt: 0, groups: [] };

const getParticipatingGroups = async (sock, force = false) => {
  if (!force && Date.now() - groupCache.fetchedAt < GROUP_CACHE_TTL_MS) {
    return groupCache.groups;
  }
  try {
    const participating = await sock.groupFetchAllParticipating();
    groupCache = {
      fetchedAt: Date.now(),
      groups: Object.values(participating || {}),
    };
  } catch (error) {
    logCuy(`Gagal mengambil daftar grup: ${error?.message || error}`, "red");
    // pakai cache lama jika masih ada
    if (groupCache.groups.length === 0) throw error;
  }
  return groupCache.groups;
};

const formatGroupList = (groups) =>
  groups
    .map((g) => `\u25CF ${g.subject || "-"} : ${g.id.split("@")[0]}`)
    .join("\n");

// cari grup berdasarkan id atau nama (exact dulu, lalu partial)
const resolveGroup = async (sock, query) => {
  const search = async (groups) => {
    const q = query.trim();
    const qLower = q.toLowerCase();
    const qId = q.replace(/@g\.us$/i, "").replace(/\D/g, "");

    const byId = groups.filter(
      (g) =>
        g.id === q ||
        g.id.split("@")[0] === q ||
        (qId && g.id.split("@")[0] === qId),
    );
    if (byId.length >= 1) return { matches: byId, exact: true };

    const byExactName = groups.filter(
      (g) => (g.subject || "").trim().toLowerCase() === qLower,
    );
    if (byExactName.length >= 1) return { matches: byExactName, exact: true };

    const byName = groups.filter((g) =>
      (g.subject || "").toLowerCase().includes(qLower),
    );
    return { matches: byName, exact: false };
  };

  let result = await search(await getParticipatingGroups(sock));
  if (result.matches.length === 0) {
    // mungkin baru join grup, ambil ulang daftar terbaru
    result = await search(await getParticipatingGroups(sock, true));
  }
  return {
    group: result.matches.length === 1 ? result.matches[0] : null,
    matches: result.matches,
    exact: result.exact,
  };
};

const postGroupStatus = async (sock, groupJid, content) => {
  if (content.audio) {
    // voice note status grup; mimetype asli dipertahankan agar tampil sebagai rekaman
    return sock.sendMessage(
      groupJid,
      {
        audio: content.audio,
        mimetype: content.mimetype || "audio/mp4",
        ptt: true,
      },
      { groupStatus: true },
    );
  }

  if (content.text) {
    // status teks butuh warna & font seperti di WhatsApp
    return sock.sendMessage(
      groupJid,
      { text: content.text },
      { groupStatus: true, backgroundColor: "#1d6ef5", font: 1 },
    );
  }

  const mediaType = content.image ? "image" : "video";
  return sock.sendMessage(
    groupJid,
    { [mediaType]: content[mediaType], caption: content.caption },
    { groupStatus: true },
  );
};

// ambil konten story dari media yang dikirim/reply, audio yang direply, atau teks
const extractStoryContent = async (msg, contentText) => {
  const selfImage = msg.message.imageMessage;
  const selfVideo = msg.message.videoMessage;
  const quotedImage = msg.quoted?.quotedMessage?.imageMessage;
  const quotedVideo = msg.quoted?.quotedMessage?.videoMessage;
  const quotedAudio = msg.quoted?.quotedMessage?.audioMessage;

  if (selfImage || selfVideo) {
    // foto/video yang dikirim langsung dengan caption perintah
    const buffer = await downloadMediaMessage(
      msg,
      "buffer",
      {},
      { logger: pino({ level: "fatal" }) },
    );
    return {
      [selfImage ? "image" : "video"]: Buffer.from(buffer),
      caption: contentText || undefined,
    };
  }

  if (quotedImage || quotedVideo) {
    const buffer = await downloadMediaMessage(
      {
        message: {
          [quotedImage ? "imageMessage" : "videoMessage"]:
            quotedImage || quotedVideo,
        },
        key: msg.quoted.key,
      },
      "buffer",
      {},
      { logger: pino({ level: "fatal" }) },
    );
    return {
      [quotedImage ? "image" : "video"]: Buffer.from(buffer),
      caption: contentText || undefined,
    };
  }

  if (quotedAudio) {
    const buffer = await downloadMediaMessage(
      {
        message: { audioMessage: quotedAudio },
        key: msg.quoted.key,
      },
      "buffer",
      {},
      { logger: pino({ level: "fatal" }) },
    );
    return {
      audio: Buffer.from(buffer),
      mimetype: quotedAudio.mimetype || "audio/mp4",
    };
  }

  if (contentText) return { text: contentText };
  return null;
};

// ===== alur login =====
// true setelah pengguna memilih mode login, supaya pertanyaan tidak diulang
// saat koneksi reconnect.
let loginModeChosen = false;
let qrInstructionsShown = false;

// tanya bahasa & mode login. Dijalankan SEBELUM socket dibuat: kalau socket
// dibuat lebih dulu lalu pengguna memilih QR, socket lama tetap hidup dan
// bersaing dengan socket baru untuk file sesi yang sama.
const askLoginMode = () =>
  new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    // pemilihan bahasa saat pertama kali login (ditampilkan dua bahasa karena bahasa belum dipilih)
    console.log(
      "\nPilih bahasa / Choose language:\n  1. Bahasa Indonesia\n  2. English"
        .cyan.bold,
    );
    rl.question("Ketik 1 atau 2 / Type 1 or 2: ".yellow.bold, (answer) => {
      lang = answer.trim() === "2" ? "en" : "id";
      updateConfig("language", lang);
      logCuy(t("langChangedLog", lang), "blue");
      logCuy(t("loginPrompt"), "cyan"); // pesan untuk yang menggunakan panel

      const askPairingCode = () => {
        rl.question(t("pairingQuestion").yellow.bold, (answer) => {
          const choice = answer.trim().toLowerCase();
          if (choice === "y" || choice === "") {
            rl.close();
            resolve(true); // pakai pairing code
          } else if (choice === "n") {
            rl.close();
            resolve(false); // pakai QR
          } else {
            logCuy(t("invalidInput"), "red");
            askPairingCode();
          }
        });
      };
      askPairingCode();
    });
  });

// requestPairingCode mengirim stanza lewat WebSocket, jadi tunggu sampai
// koneksi benar-benar terbuka sebelum memintanya.
const waitForSocketOpen = async (sock, timeoutMs = 20000) => {
  const startedAt = Date.now();
  while (!sock.ws?.isOpen) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(t("pairingSocketTimeout"));
    }
    await new Promise((r) => setTimeout(r, 250));
  }
};

async function connectToWhatsApp() {
  const sessionPath = path.join(__dirname, "sessions");
  const sessionExists =
    fs.existsSync(sessionPath) && fs.readdirSync(sessionPath).length > 0;

  const { state, saveCreds } = await useMultiFileAuthState("sessions");
  const { version, isLatest } = await fetchLatestBaileysVersion();

  // Tanyakan mode login sebelum socket dibuat, hanya saat pertama kali login.
  if (!sessionExists && !loginModeChosen) {
    useCode = await askLoginMode();
    loginModeChosen = true;
  }

  const sock = makeWASocket({
    version,
    logger: pino({ level: "silent" }),
    auth: state,
    defaultQueryTimeoutMs: undefined,
    keepAliveIntervalMs: 30000,
    browser: Browsers.macOS("Chrome"),
    shouldSyncHistoryMessage: () => true,
    syncFullHistory: true,
    generateHighQualityLinkPreview: true,
  });

  // minta pairing code setelah socket terbuka, bukan saat masih menghubung
  if (useCode && !sessionExists) {
    waitForSocketOpen(sock)
      .then(async () => {
        const rl = readline.createInterface({
          input: process.stdin,
          output: process.stdout,
        });
        logCuy(t("enterNumberNote"), "cyan"); // pesan untuk yang menggunakan panel

        const askWaNumber = () => {
          rl.question(t("enterNumberPrompt").yellow.bold, async (waNumber) => {
            if (!/^\d+$/.test(waNumber)) {
              logCuy(t("numberDigitsOnly"), "red");
              askWaNumber();
              return;
            }
            try {
              const code = await sock.requestPairingCode(waNumber, "AUTOREAD");
              console.log(t("pairingCodeNotice").blue.bold, code.bold.red);
            } catch (error) {
              logCuy(t("pairingCodeFail", error?.message || error), "red");
            }
            rl.close();
          });
        };
        askWaNumber();
      })
      .catch((error) => {
        logCuy(t("pairingCodeFail", error?.message || error), "red");
        logCuy(t("qrFallback"), "yellow");
      });
  }

  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;

    // Baileys 7.x tidak lagi mencetak QR sendiri (printQRInTerminal deprecated);
    // QR dikirim lewat event connection.update dan harus kita render manual.
    if (qr && !useCode) {
      if (!qrInstructionsShown) {
        logCuy(t("qrInstructions"), "cyan");
        qrInstructionsShown = true;
      }
      qrcode.generate(qr, { small: true });
    }

    if (connection === "close") {
      const shouldReconnect =
        lastDisconnect.error?.output.statusCode !== DisconnectReason.loggedOut;
      if (shouldReconnect) {
        logCuy(t("reconnecting"), "cyan");
        connectToWhatsApp();
      } else {
        logCuy(t("loggedOut"), "red");
        fs.rmSync(sessionPath, { recursive: true, force: true });
        connectToWhatsApp();
      }
    } else if (connection === "open") {
      logCuy(t("connected"));
      loggedInNumber = sock.user.id.split("@")[0].split(":")[0];
      let displayedLoggedInNumber = loggedInNumber;
      if (sensorNomor) {
        displayedLoggedInNumber =
          displayedLoggedInNumber.slice(0, 3) +
          "****" +
          displayedLoggedInNumber.slice(-2);
      }
      let messageInfo = t("welcome", {
        number: displayedLoggedInNumber,
        autoReadStatus,
        autoLikeStatus,
        downloadMediaStatus,
        sensorNomor,
        antiTelpon,
        autoKickStory,
      });
      console.log(
        t("loggedInConsole").green.bold,
        displayedLoggedInNumber.yellow.bold,
      );
      console.log(
        t("botActiveConsole").green.bold,
        "github.com/Jauhariel\n".red.bold,
      );

      if (!welcomeMessage) {
        setTimeout(async () => {
          await sock.sendMessage(`${loggedInNumber}@s.whatsapp.net`, {
            text: messageInfo,
          });
          welcomeMessage = true;
        }, 5000);
      }
    }
  });
  sock.ev.on("creds.update", saveCreds);

  // sync kontak dari history sync (daftar kontak hp) — dipanggil bertahap saat login
  sock.ev.on("messaging-history.set", async ({ contacts: contactList }) => {
    try {
      const added = collectContacts(contactList || []);
      if (added > 0) {
        logCuy(t("contactsSavedLog", added, Object.keys(contacts).length), "cyan");
      }
      // history sync dianggap lengkap setelah progress 100% / isLatest
      if (Object.keys(contacts).length > 0) {
        await notifyContactsSynced(sock);
      }
    } catch (error) {
      logCuy(`Error saving contacts: ${error}`, "red");
    }
  });

  // kontak juga bisa datang dari push name (saat kontak ngirim pesan) — opsional
  sock.ev.on("contacts.upsert", async (contactList) => {
    try {
      collectContacts(contactList || []);
    } catch (error) {
      logCuy(`Error saving contacts: ${error}`, "red");
    }
  });

  sock.ev.on("call", (call) => {
    const { id, status, from } = call[0];
    if (status === "offer" && antiTelpon) return sock.rejectCall(id, from);
  });

  sock.ev.on("messages.upsert", async ({ messages }) => {
    const msg = messages[0];
    if (!msg.message) return;

    msg.type = msg.message.imageMessage
      ? "imageMessage"
      : msg.message.videoMessage
        ? "videoMessage"
        : msg.message.audioMessage
          ? "audioMessage"
          : msg.message.extendedTextMessage
            ? "extendedTextMessage"
            : Object.keys(msg.message)[0];

    msg.text =
      msg.type === "conversation"
        ? msg.message.conversation
        : msg.type === "extendedTextMessage"
          ? msg.message.extendedTextMessage.text
          : msg.message[msg.type]?.caption || "";

    msg.isQuoted =
      msg.type === "extendedTextMessage"
        ? msg.message.extendedTextMessage.contextInfo?.quotedMessage
        : msg.type === "imageMessage"
          ? msg.message.imageMessage.contextInfo?.quotedMessage
          : msg.type === "videoMessage"
            ? msg.message.videoMessage.contextInfo?.quotedMessage
            : msg.type === "audioMessage"
              ? msg.message.audioMessage.contextInfo?.quotedMessage
              : null;

    msg.quoted = msg.isQuoted
      ? msg.message.extendedTextMessage?.contextInfo ||
        msg.message.imageMessage?.contextInfo ||
        msg.message.videoMessage?.contextInfo ||
        msg.message.audioMessage?.contextInfo
      : null;

    const prefixes = [".", "#", "!", "/"];
    let prefix = prefixes.find((p) => msg.text.startsWith(p));

    if (prefix && msg.key.fromMe) {
      msg.cmd = msg.text.trim().split(" ")[0].replace(prefix, "").toLowerCase();

      msg.args = msg.text.trim().replace(/^\S+/, "").trim().split("|");

      async function validateNumber(commandname, type, sc, data) {
        if (!data) {
          await sock.sendMessage(
            `${loggedInNumber}@s.whatsapp.net`,
            {
              text: t("numberMissing", commandname, type, sc),
            },
            { quoted: msg },
          );
          return false;
        }
        if (!/^\d+$/.test(data)) {
          await sock.sendMessage(
            `${loggedInNumber}@s.whatsapp.net`,
            {
              text: t("numberInvalid", commandname, type, sc),
            },
            { quoted: msg },
          );
          return false;
        }
        // if (!data.startsWith("62")) {
        //   await sock.sendMessage(
        //     `${loggedInNumber}@s.whatsapp.net`,
        //     {
        //       text: `Nomor harus diawali dengan 62.\ncontoh ketik :\n\`${commandname} blacklist 628123456789\`\n\nArgumen yang tersedia:\n\n\`${commandname} blacklist nomornya\`\nuntuk ${type} nomor ${sc} blacklist\n\n\`${commandname} whitelist nomornya\`\nuntuk ${type} nomor ${sc} whitelist`,
        //     },
        //     { quoted: msg }
        //   );
        //   return false;
        // }
        return true;
      }

      // command
      switch (msg.cmd) {
        case "on":
          msg.args[0].trim() === ""
            ? await sock.sendMessage(
                `${loggedInNumber}@s.whatsapp.net`,
                {
                  text: t("onHelp"),
                },
                { quoted: msg },
              )
            : msg.args.forEach(async (arg) => {
                switch (arg.trim().toLowerCase()) {
                  case "autoread":
                    autoReadStatus = true;
                    updateConfig("autoReadStatus", true);
                    logCuy(t("featureOnLog", t("featAutoread")), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      { text: t("featureOn", t("featAutoread")) },
                      { quoted: msg },
                    );
                    break;
                  case "autolike":
                    autoLikeStatus = true;
                    updateConfig("autoLikeStatus", true);
                    logCuy(t("featureOnLog", t("featAutolike")), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      { text: t("featureOn", t("featAutolike")) },
                      { quoted: msg },
                    );
                    break;
                  case "dlmedia":
                    downloadMediaStatus = true;
                    updateConfig("downloadMediaStatus", true);
                    logCuy(t("featureOnLog", t("featDlmedia")), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      { text: t("featureOn", t("featDlmedia")) },
                      { quoted: msg },
                    );
                    break;
                  case "sensornomor":
                  case "sensornumber":
                    sensorNomor = true;
                    updateConfig("sensorNomor", true);
                    logCuy(t("featureOnLog", t("featSensornomor")), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      { text: t("featureOn", t("featSensornomor")) },
                      { quoted: msg },
                    );
                    break;
                  case "antitelpon":
                  case "anticall":
                    antiTelpon = true;
                    updateConfig("antiTelpon", true);
                    logCuy(t("featureOnLog", t("featAntitelpon")), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      { text: t("featureOn", t("featAntitelpon")) },
                      { quoted: msg },
                    );
                    break;
                  case "kickstory":
                    autoKickStory = true;
                    updateConfig("autoKickStory", true);
                    logCuy(t("featureOnLog", t("featKickstory")), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      { text: t("featureOn", t("featKickstory")) },
                      { quoted: msg },
                    );
                    break;
                  default:
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      {
                        text: t("invalidFeatureArg", arg),
                      },
                      { quoted: msg },
                    );
                    break;
                }
              });
          break;
        case "off":
          msg.args[0].trim() === ""
            ? await sock.sendMessage(
                `${loggedInNumber}@s.whatsapp.net`,
                {
                  text: t("offHelp"),
                },
                { quoted: msg },
              )
            : msg.args.forEach(async (arg) => {
                switch (arg.trim().toLowerCase()) {
                  case "autoread":
                    autoReadStatus = false;
                    updateConfig("autoReadStatus", false);
                    logCuy(t("featureOffLog", t("featAutoread")), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      { text: t("featureOff", t("featAutoread")) },
                      { quoted: msg },
                    );
                    break;
                  case "autolike":
                    autoLikeStatus = false;
                    updateConfig("autoLikeStatus", false);
                    logCuy(t("featureOffLog", t("featAutolike")), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      { text: t("featureOff", t("featAutolike")) },
                      { quoted: msg },
                    );
                    break;
                  case "dlmedia":
                    downloadMediaStatus = false;
                    updateConfig("downloadMediaStatus", false);
                    logCuy(t("featureOffLog", t("featDlmedia")), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      { text: t("featureOff", t("featDlmedia")) },
                      { quoted: msg },
                    );
                    break;
                  case "sensornomor":
                  case "sensornumber":
                    sensorNomor = false;
                    updateConfig("sensorNomor", false);
                    logCuy(t("featureOffLog", t("featSensornomor")), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      { text: t("featureOff", t("featSensornomor")) },
                      { quoted: msg },
                    );
                    break;
                  case "antitelpon":
                  case "anticall":
                    antiTelpon = false;
                    updateConfig("antiTelpon", false);
                    logCuy(t("featureOffLog", t("featAntitelpon")), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      { text: t("featureOff", t("featAntitelpon")) },
                      { quoted: msg },
                    );
                    break;
                  case "kickstory":
                    autoKickStory = false;
                    updateConfig("autoKickStory", false);
                    logCuy(t("featureOffLog", t("featKickstory")), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      { text: t("featureOff", t("featKickstory")) },
                      { quoted: msg },
                    );
                    break;
                  default:
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      {
                        text: t("invalidFeatureArg", arg),
                      },
                      { quoted: msg },
                    );
                    break;
                }
              });
          break;
        case "add":
          msg.args[0].trim() === ""
            ? await sock.sendMessage(
                `${loggedInNumber}@s.whatsapp.net`,
                {
                  text: t("addHelp"),
                },
                { quoted: msg },
              )
            : msg.args.forEach(async (arg) => {
                const [list, data] = arg.trim().split(" ");
                if (list === "emojis") {
                  const emojiSegments = data ? [...new Intl.Segmenter().segment(data)].map(s => s.segment) : [];
                  if (!data || emojiSegments.length === 0) {
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      {
                        text: t("emojiRequired", "#add"),
                      },
                      { quoted: msg },
                    );
                    return;
                  }
                  if (emojiSegments.length > 1) {
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      {
                        text: t("emojiOnlyOne", "#add"),
                      },
                      { quoted: msg },
                    );
                    return;
                  }
                  if (!emojis.includes(data)) {
                    emojis.push(data);
                    updateConfig("emojis", emojis);
                    logCuy(t("emojiAddedLog", data), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      {
                        text: t("emojiAdded", data),
                      },
                      { quoted: msg },
                    );
                  } else {
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      { text: t("emojiExists", data) },
                      { quoted: msg },
                    );
                  }
                } else if (list === "blacklist") {
                  const isValid = await validateNumber(
                    "#add",
                    t("actionAdd"),
                    t("prepTo"),
                    data,
                  );
                  if (!isValid) return;
                  let displayNumber = data;
                  if (sensorNomor) {
                    displayNumber =
                      displayNumber.slice(0, 3) +
                      "****" +
                      displayNumber.slice(-2);
                  }
                  if (!blackList.includes(data)) {
                    blackList.push(data);
                    updateConfig("blackList", blackList);
                    logCuy(t("numberAddedLog", displayNumber, "blacklist"), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      {
                        text: t("numberAdded", displayNumber, "blacklist"),
                      },
                      { quoted: msg },
                    );
                  } else {
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      { text: t("numberExists", displayNumber, "blacklist") },
                      { quoted: msg },
                    );
                  }
                } else if (list === "whitelist") {
                  const isValid = await validateNumber(
                    "#add",
                    t("actionAdd"),
                    t("prepTo"),
                    data,
                  );
                  if (!isValid) return;
                  let displayNumber = data;
                  if (sensorNomor) {
                    displayNumber =
                      displayNumber.slice(0, 3) +
                      "****" +
                      displayNumber.slice(-2);
                  }
                  if (!whiteList.includes(data)) {
                    whiteList.push(data);
                    updateConfig("whiteList", whiteList);
                    logCuy(t("numberAddedLog", displayNumber, "whitelist"), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      {
                        text: t("numberAdded", displayNumber, "whitelist"),
                      },
                      { quoted: msg },
                    );
                  } else {
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      { text: t("numberExists", displayNumber, "whitelist") },
                      { quoted: msg },
                    );
                  }
                } else {
                  await sock.sendMessage(
                    `${loggedInNumber}@s.whatsapp.net`,
                    {
                      text: t("invalidListArg", arg),
                    },
                    { quoted: msg },
                  );
                }
              });
          break;
        case "remove":
          msg.args[0].trim() === ""
            ? await sock.sendMessage(
                `${loggedInNumber}@s.whatsapp.net`,
                {
                  text: t("removeHelp"),
                },
                { quoted: msg },
              )
            : msg.args.forEach(async (arg) => {
                const [list, data] = arg.trim().split(" ");
                if (list === "emojis") {
                  const emojiSegments = data ? [...new Intl.Segmenter().segment(data)].map(s => s.segment) : [];
                  if (!data || emojiSegments.length === 0) {
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      {
                        text: t("emojiRequired", "#remove"),
                      },
                      { quoted: msg },
                    );
                    return;
                  }
                  if (emojiSegments.length > 1) {
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      {
                        text: t("emojiOnlyOne", "#remove"),
                      },
                      { quoted: msg },
                    );
                    return;
                  }
                  if (emojis.length === 1) {
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      {
                        text: t("emojiLast"),
                      },
                      { quoted: msg },
                    );
                    return;
                  }
                  if (emojis.includes(data)) {
                    emojis = emojis.filter((n) => n !== data);
                    updateConfig("emojis", emojis);
                    logCuy(t("emojiRemovedLog", data), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      {
                        text: t("emojiRemoved", data),
                      },
                      { quoted: msg },
                    );
                  } else {
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      {
                        text: t("emojiNotFound", data),
                      },
                      { quoted: msg },
                    );
                  }
                } else if (list === "blacklist") {
                  const isValid = await validateNumber(
                    "#remove",
                    t("actionRemove"),
                    t("prepFrom"),
                    data,
                  );
                  if (!isValid) return;
                  let displayNumber = data;
                  if (sensorNomor) {
                    displayNumber =
                      displayNumber.slice(0, 3) +
                      "****" +
                      displayNumber.slice(-2);
                  }
                  if (blackList.includes(data)) {
                    blackList = blackList.filter((n) => n !== data);
                    updateConfig("blackList", blackList);
                    logCuy(t("numberRemovedLog", displayNumber, "blacklist"), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      {
                        text: t("numberRemoved", displayNumber, "blacklist"),
                      },
                      { quoted: msg },
                    );
                  } else {
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      {
                        text: t("numberNotFound", displayNumber, "blacklist"),
                      },
                      { quoted: msg },
                    );
                  }
                } else if (list === "whitelist") {
                  const isValid = await validateNumber(
                    "#remove",
                    t("actionRemove"),
                    t("prepFrom"),
                    data,
                  );
                  if (!isValid) return;
                  let displayNumber = data;
                  if (sensorNomor) {
                    displayNumber =
                      displayNumber.slice(0, 3) +
                      "****" +
                      displayNumber.slice(-2);
                  }
                  if (whiteList.includes(data)) {
                    whiteList = whiteList.filter((n) => n !== data);
                    updateConfig("whiteList", whiteList);
                    logCuy(t("numberRemovedLog", displayNumber, "whitelist"), "blue");
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      {
                        text: t("numberRemoved", displayNumber, "whitelist"),
                      },
                      { quoted: msg },
                    );
                  } else {
                    await sock.sendMessage(
                      `${loggedInNumber}@s.whatsapp.net`,
                      {
                        text: t("numberNotFound", displayNumber, "whitelist"),
                      },
                      { quoted: msg },
                    );
                  }
                } else {
                  await sock.sendMessage(
                    `${loggedInNumber}@s.whatsapp.net`,
                    {
                      text: t("invalidListArg", arg),
                    },
                    { quoted: msg },
                  );
                }
              });
          break;
        case "menu":
          const menuMessage = t("menu");

          await sock.sendMessage(
            `${loggedInNumber}@s.whatsapp.net`,
            { text: menuMessage },
            { quoted: msg },
          );
          break;
        case "viewonce":
          if (msg.isQuoted && msg.quoted && msg.quoted.quotedMessage) {
            if (msg.quoted.quotedMessage.imageMessage) {
              let buffer = await downloadMediaMessage(
                {
                  message: {
                    imageMessage: msg.quoted.quotedMessage.imageMessage,
                  },
                  key: msg.quoted.key,
                },
                "buffer",
                {},
                {
                  logger: pino({ level: "fatal" }),
                },
              );

              await sock.sendMessage(
                `${loggedInNumber}@s.whatsapp.net`,
                {
                  image: Buffer.from(buffer),
                },
                { quoted: msg },
              );

              logCuy(t("viewonceImageLog"), "blue");

              buffer = null;
            } else if (msg.quoted.quotedMessage.videoMessage) {
              let buffer = await downloadMediaMessage(
                {
                  message: {
                    videoMessage: msg.quoted.quotedMessage.videoMessage,
                  },
                  key: msg.quoted.key,
                },
                "buffer",
                {},
                {
                  logger: pino({ level: "fatal" }),
                },
              );

              await sock.sendMessage(
                `${loggedInNumber}@s.whatsapp.net`,
                {
                  video: Buffer.from(buffer),
                },
                { quoted: msg },
              );

              logCuy(t("viewonceVideoLog"), "blue");

              buffer = null;
            } else if (msg.quoted.quotedMessage.audioMessage) {
              let buffer = await downloadMediaMessage(
                {
                  message: {
                    audioMessage: msg.quoted.quotedMessage.audioMessage,
                  },
                  key: msg.quoted.key,
                },
                "buffer",
                {},
                {
                  logger: pino({ level: "fatal" }),
                },
              );

              await sock.sendMessage(
                `${loggedInNumber}@s.whatsapp.net`,
                {
                  audio: Buffer.from(buffer),
                },
                { quoted: msg },
              );

              logCuy(t("viewonceAudioLog"), "blue");

              buffer = null;
            } else {
              await sock.sendMessage(
                `${loggedInNumber}@s.whatsapp.net`,
                {
                  text: t("viewonceInvalid"),
                },
                { quoted: msg },
              );
              logCuy(t("viewonceInvalid"), "yellow");
            }
          } else {
            await sock.sendMessage(
              `${loggedInNumber}@s.whatsapp.net`,
              {
                text: t("viewonceNoQuote"),
              },
              { quoted: msg },
            );
          }
          break;
        case "info":
          const infoMessage = t("info", {
            autoReadStatus,
            autoLikeStatus,
            downloadMediaStatus,
            sensorNomor,
            antiTelpon,
            autoKickStory,
          });

          const formatList = (list) =>
            list
              .map((number, index) => {
                let displayNumber = number;
                if (sensorNomor) {
                  displayNumber =
                    displayNumber.slice(0, 3) +
                    "****" +
                    displayNumber.slice(-2);
                }
                return `\u25CF ${displayNumber}`;
              })
              .join("\n");
          const formatEmojiList = (list) =>
            list.map((emoji, index) => `${emoji}`).join(", ");

          const blacklistMessage =
            blackList.length > 0
              ? t("blacklistList", formatList(blackList))
              : t("blacklistEmpty");
          const whitelistMessage =
            whiteList.length > 0
              ? t("whitelistList", formatList(whiteList))
              : t("whitelistEmpty");
          const emojisMessage =
            emojis.length > 0
              ? t("emojisList", formatEmojiList(emojis))
              : t("emojisEmpty");
          const listMessage =
            "\n\n" +
            blacklistMessage +
            "\n\n" +
            whitelistMessage +
            "\n\n" +
            emojisMessage +
            t("infoFooter");

          await sock.sendMessage(
            `${loggedInNumber}@s.whatsapp.net`,
            { text: infoMessage + listMessage },
            { quoted: msg },
          );
          break;
        case "lang": {
          const targetLang = msg.args[0].trim().toLowerCase();
          if (targetLang !== "id" && targetLang !== "en") {
            await sock.sendMessage(
              `${loggedInNumber}@s.whatsapp.net`,
              { text: t("langHelp", lang) },
              { quoted: msg },
            );
            break;
          }
          lang = targetLang;
          updateConfig("language", lang);
          logCuy(t("langChangedLog", lang), "blue");
          await sock.sendMessage(
            `${loggedInNumber}@s.whatsapp.net`,
            { text: t("langChanged", lang) },
            { quoted: msg },
          );
          break;
        }
        case "poststory": {
          const totalContacts = Object.keys(contacts).length;

          if (statusPosterBusy.value) {
            await sock.sendMessage(
              `${loggedInNumber}@s.whatsapp.net`,
              { text: t("postStoryBusy") },
              { quoted: msg },
            );
            break;
          }

          // pisahkan teks dan daftar nomor: #poststory teksnya | nomor1,nomor2
          // segmen terakhir setelah | dianggap daftar nomor hanya jika ada angkanya
          const rawText = msg.text.replace(/^\S+/, "").trim();
          let segments = rawText.split("|").map((s) => s.trim());
          let targetNums = [];
          let invalidTarget = "";
          if (segments.length > 1) {
            const last = segments[segments.length - 1];
            if (/\d/.test(last)) {
              const nums = last
                .split(",")
                .map((n) => n.replace(/\D/g, ""))
                .filter((n) => n.length > 5);
              if (nums.length > 0) {
                targetNums = nums;
                segments = segments.slice(0, -1);
              } else {
                invalidTarget = last;
              }
            }
          }
          const contentText = segments.join(" | ").trim();

          if (invalidTarget) {
            await sock.sendMessage(
              `${loggedInNumber}@s.whatsapp.net`,
              { text: t("postStoryInvalidTarget", invalidTarget) },
              { quoted: msg },
            );
            break;
          }

          // tentukan target: default semua kontak, atau nomor tertentu
          let targetJids;
          if (targetNums.length > 0) {
            targetJids = targetNums.map((n) => `${n}@s.whatsapp.net`);
          } else if (totalContacts === 0) {
            await sock.sendMessage(
              `${loggedInNumber}@s.whatsapp.net`,
              { text: t("postStoryNoContacts") },
              { quoted: msg },
            );
            break;
          } else {
            targetJids = Object.keys(contacts).map((n) => `${n}@s.whatsapp.net`);
          }

          // sumber konten: media yang dikirim/reply, audio yang direply, atau teks
          let content = null;

          try {
            content = await extractStoryContent(msg, contentText);
          } catch (error) {
            logCuy(`Error downloading media: ${error}`, "red");
            await sock.sendMessage(
              `${loggedInNumber}@s.whatsapp.net`,
              { text: t("postStoryFail", error?.message || error) },
              { quoted: msg },
            );
            break;
          }

          if (!content) {
            await sock.sendMessage(
              `${loggedInNumber}@s.whatsapp.net`,
              { text: t("postStoryHelp") },
              { quoted: msg },
            );
            break;
          }

          statusPosterBusy.value = true;
          try {
            await postStatus(sock, content, targetJids);
            const kind = content.text
              ? t("postStoryKindText")
              : content.image
                ? t("postStoryKindImage")
                : content.audio
                  ? t("postStoryKindAudio")
                  : t("postStoryKindVideo");
            logCuy(
              t("postStorySuccessLog", kind, targetJids.length),
              "green",
            );
            await sock.sendMessage(
              `${loggedInNumber}@s.whatsapp.net`,
              { text: t("postStorySuccess", targetJids.length, totalContacts) },
              { quoted: msg },
            );
          } catch (error) {
            logCuy(`Error posting story: ${error}`, "red");
            await sock.sendMessage(
              `${loggedInNumber}@s.whatsapp.net`,
              { text: t("postStoryFail", error?.message || error) },
              { quoted: msg },
            );
          } finally {
            statusPosterBusy.value = false;
          }
          break;
        }
        case "listkontak": {
          const totalContacts = Object.keys(contacts).length;
          const searchArg = (msg.args[0] || "").trim().toLowerCase();

          if (totalContacts === 0) {
            await sock.sendMessage(
              `${loggedInNumber}@s.whatsapp.net`,
              { text: t("postStoryNoContacts") },
              { quoted: msg },
            );
            break;
          }

          if (searchArg) {
            // cari kontak berdasarkan nama atau nomor
            const matches = Object.entries(contacts)
              .filter(
                ([number, c]) =>
                  number.includes(searchArg.replace(/\D/g, "") || "\u0000") ||
                  (c.name || "").toLowerCase().includes(searchArg),
              )
              .slice(0, 20);
            if (matches.length === 0) {
              await sock.sendMessage(
                `${loggedInNumber}@s.whatsapp.net`,
                { text: t("contactSearchEmpty", searchArg) },
                { quoted: msg },
              );
            } else {
              const listText = matches
                .map(([number, c]) => `\u25CF ${c.name || "-"} : ${number}`)
                .join("\n");
              await sock.sendMessage(
                `${loggedInNumber}@s.whatsapp.net`,
                { text: t("contactSearchResult", searchArg, matches.length, listText) },
                { quoted: msg },
              );
            }
          } else {
            await sock.sendMessage(
              `${loggedInNumber}@s.whatsapp.net`,
              { text: t("contactCount", totalContacts) },
              { quoted: msg },
            );
          }
          break;
        }
        case "postgroupstory": {
          const inGroup = msg.key.remoteJid?.endsWith("@g.us");
          const currentGroupJid = inGroup ? msg.key.remoteJid : null;

          if (statusPosterBusy.value) {
            await replyToOwner(sock, msg, t("postStoryBusy"));
            break;
          }

          // format: #postgroupstory teksnya | nama/id grup (di chat pribadi)
          // atau  : #postgroupstory teksnya (dikirim di dalam grup)
          // segmen terakhir hanya dianggap nama grup jika benar-benar cocok dengan grup
          const rawText = msg.text.replace(/^\S+/, "").trim();
          const segments = rawText.split("|").map((s) => s.trim());
          let contentText = rawText;
          let targetGroup = null;

          if (segments.length > 1 && segments[segments.length - 1]) {
            const groupQuery = segments[segments.length - 1];
            const { group, matches, exact } = await resolveGroup(
              sock,
              groupQuery,
            ).catch(() => ({ group: null, matches: [], exact: false }));

            // di dalam grup, hanya cocok persis yang dianggap target grup
            const isTarget = group && (!currentGroupJid || exact);
            if (isTarget) {
              targetGroup = group;
              contentText = segments.slice(0, -1).join(" | ").trim();
            } else if (!currentGroupJid) {
              // di chat pribadi, user jelas berniat menargetkan grup tertentu
              const hint =
                matches.length > 1
                  ? t(
                      "groupStoryAmbiguous",
                      groupQuery,
                      formatGroupList(matches.slice(0, 20)),
                    )
                  : t("groupStoryNotFound", groupQuery);
              await replyToOwner(sock, msg, hint);
              break;
            }
            // di dalam grup dengan nama tidak persis: "|" dianggap teks biasa
          }

          if (!targetGroup && currentGroupJid) {
            const metadata = await sock
              .groupMetadata(currentGroupJid)
              .catch(() => null);
            targetGroup = metadata
              ? { id: metadata.id, subject: metadata.subject }
              : { id: currentGroupJid, subject: currentGroupJid };
          }

          if (!targetGroup) {
            await replyToOwner(sock, msg, t("groupStoryHelp"));
            break;
          }

          // sumber konten: media yang dikirim/reply, audio yang direply, atau teks
          let content = null;
          try {
            content = await extractStoryContent(msg, contentText);
          } catch (error) {
            logCuy(`Error downloading media: ${error}`, "red");
            await replyToOwner(
              sock,
              msg,
              t("postStoryFail", error?.message || error),
            );
            break;
          }

          if (!content) {
            await replyToOwner(sock, msg, t("groupStoryHelp"));
            break;
          }

          statusPosterBusy.value = true;
          try {
            await postGroupStatus(sock, targetGroup.id, content);
            const kind = content.text
              ? t("postStoryKindText")
              : content.image
                ? t("postStoryKindImage")
                : content.audio
                  ? t("postStoryKindAudio")
                  : t("postStoryKindVideo");
            logCuy(t("groupStorySuccessLog", kind, targetGroup.subject), "green");
            await replyToOwner(
              sock,
              msg,
              t("groupStorySuccess", targetGroup.subject),
            );
          } catch (error) {
            logCuy(`Error posting group story: ${error}`, "red");
            await replyToOwner(
              sock,
              msg,
              t("postStoryFail", error?.message || error),
            );
          } finally {
            statusPosterBusy.value = false;
          }
          break;
        }
        case "listgrup": {
          const searchArg = (msg.args[0] || "").trim().toLowerCase();
          const groups = await getParticipatingGroups(sock).catch(() => []);

          if (groups.length === 0) {
            await replyToOwner(sock, msg, t("groupListEmpty"));
            break;
          }

          const matches = searchArg
            ? groups.filter(
                (g) =>
                  (g.subject || "").toLowerCase().includes(searchArg) ||
                  g.id.includes(searchArg.replace(/\D/g, "") || "\u0000"),
              )
            : groups;

          if (matches.length === 0) {
            await replyToOwner(sock, msg, t("groupSearchEmpty", searchArg));
            break;
          }

          await replyToOwner(
            sock,
            msg,
            t("groupList", matches.length, formatGroupList(matches.slice(0, 30))),
          );
          break;
        }
      }
    }

    if (autoKickStory) {
      if (msg.message.groupStatusMentionMessage && !msg.key.fromMe) {
        const groupId = msg.key.remoteJid;
        const participant =
          msg.key.participantAlt && !msg.key.participantAlt.includes("@lid")
            ? msg.key.participantAlt
            : msg.key.participant && !msg.key.participant.includes("@lid")
            ? msg.key.participant
            : msg.key.participant || msg.key.participantAlt;

        if (!participant) return;

        let resolvedParticipant = participant;
        if (participant.includes("@lid")) {
          const pn = await sock.signalRepository.lidMapping.getPNForLID(participant).catch(() => null);
          if (pn) resolvedParticipant = pn;
        }

        const groupMetadata = await sock.groupMetadata(groupId);
        const groupName = groupMetadata.subject;
        const botNumber = sock.user.id.split(":")[0] + "@s.whatsapp.net";
        const isAdmin = groupMetadata.participants.some(
          (member) => member.phoneNumber === botNumber && member.admin !== null,
        );

        if (isAdmin) {
          await sock.sendMessage(
            groupId,
            {
              text: t("kickTagMsg", resolvedParticipant.split("@")[0]),
              mentions: [resolvedParticipant],
            },
            { quoted: msg },
          );

          await sock.groupParticipantsUpdate(groupId, [resolvedParticipant], "remove");
          logCuy(t("kickLog", groupName), "red");
        } else {
          // await sock.sendMessage(
          //   `${loggedInNumber}@s.whatsapp.net`,
          //   {
          //     text: `terdeteksi ada yang tag grup di story, namun bot bukan admin jadi tidak bisa kick.`,
          //   },
          //   { quoted: msg }
          // );
          logCuy(t("notAdminLog", groupName), "yellow");
        }
      }
    }

    // group status: status yang diposting di dalam grup
    const isIncomingGroupStatus =
      !msg.key.fromMe &&
      !!msg.key.remoteJid?.endsWith("@g.us") &&
      (msg.isGroupStatus === true ||
        !!(
          msg.message.groupStatusMessageV2?.message ||
          msg.message.groupStatusMessage?.message
        ));

    if (isIncomingGroupStatus && autoReadStatus) {
      // unwrap groupStatusMessageV2 agar tipe kontennya terbaca
      const innerContent = normalizeMessageContent(msg.message);
      if (!innerContent || innerContent.reactionMessage) return;
      if (innerContent.protocolMessage) return;

      const groupJid = msg.key.remoteJid;
      const participantJid = msg.key.participant || msg.key.participantAlt || null;
      if (!participantJid) return;

      // pakai nomor telepon (bukan LID) agar blacklist/whitelist tetap bekerja
      let authorJid = participantJid;
      if (authorJid.includes("@lid")) {
        const pnJid = await sock.signalRepository.lidMapping
          .getPNForLID(authorJid)
          .catch(() => null);
        if (pnJid) authorJid = pnJid;
      }

      let senderNumber = authorJid.split("@")[0].split(":")[0];
      let displaySendernumber = senderNumber;
      const senderName = msg.pushName || t("unknown");

      if (sensorNomor) {
        displaySendernumber =
          displaySendernumber.slice(0, 3) +
          "****" +
          displaySendernumber.slice(-2);
      }

      if (blackList.includes(senderNumber)) {
        logCuy(
          t("groupStatusBlacklistedLog", senderName, displaySendernumber),
          "yellow",
        );
        return;
      }

      if (whiteList.length > 0 && !whiteList.includes(senderNumber)) {
        logCuy(
          t("groupStatusNotWhitelistedLog", senderName, displaySendernumber),
          "yellow",
        );
        return;
      }

      const groupName =
        (await sock
          .groupMetadata(groupJid)
          .then((m) => m.subject)
          .catch(() => null)) || groupJid;

      const emojiToReact = emojis[Math.floor(Math.random() * emojis.length)];

      // tandai sudah dibaca
      await sock.readMessages([msg.key]).catch(() => {});

      if (autoLikeStatus) {
        await sock
          .sendMessage(
            groupJid,
            {
              react: {
                key: {
                  remoteJid: groupJid,
                  id: msg.key.id,
                  participant: participantJid,
                  fromMe: false,
                },
                text: emojiToReact,
              },
            },
            { groupStatus: true },
          )
          .catch(() => {});
      }

      logCuy(
        t("groupStatusViewedLog", senderName, groupName, autoLikeStatus),
        "green",
      );

      const caption =
        innerContent.imageMessage?.caption ||
        innerContent.videoMessage?.caption ||
        innerContent.extendedTextMessage?.text ||
        t("noCaption");

      let messageContent = t(
        "groupStatusViewedMsg",
        senderName,
        groupName,
        displaySendernumber,
        autoLikeStatus,
      );

      if (downloadMediaStatus) {
        const mediaMessage = {
          message: innerContent,
          key: msg.key,
        };
        const mediaKind = innerContent.imageMessage
          ? "image"
          : innerContent.videoMessage
            ? "video"
            : innerContent.audioMessage
              ? "audio"
              : null;

        if (mediaKind) {
          try {
            const buffer = await downloadMediaMessage(
              mediaMessage,
              "buffer",
              {},
              { logger: pino({ level: "fatal" }) },
            );

            if (mediaKind === "audio") {
              await sock.sendMessage(`${loggedInNumber}@s.whatsapp.net`, {
                audio: Buffer.from(buffer),
              });
            } else {
              await sock.sendMessage(`${loggedInNumber}@s.whatsapp.net`, {
                [mediaKind]: Buffer.from(buffer),
                caption: t("groupStatusMediaCaption", messageContent, caption),
              });
            }
          } catch (error) {
            logCuy(`Error uploading group status media: ${error}`, "red");
            await sock.sendMessage(`${loggedInNumber}@s.whatsapp.net`, {
              text: messageContent,
            });
          }
        } else {
          await sock.sendMessage(`${loggedInNumber}@s.whatsapp.net`, {
            text: `${messageContent}\n\n${t("groupStatusTextCaption", caption)}`,
          });
        }
      } else {
        await sock.sendMessage(`${loggedInNumber}@s.whatsapp.net`, {
          text: messageContent,
        });
      }
    }

    // status
    if (
      msg.key.remoteJid === "status@broadcast" &&
      autoReadStatus
    ) {
      if (msg.message.reactionMessage) return;

      if (msg.message.protocolMessage) {
        logCuy(t("statusDeletedLog", msg.pushName || "?"), "red");
        return;
      }

      let senderJid =
        (msg.key.participant && !msg.key.participant.includes("@lid") ? msg.key.participant : null) ||
        (msg.key.participantAlt && !msg.key.participantAlt.includes("@lid") ? msg.key.participantAlt : null) ||
        (msg.key.remoteJidAlt && !msg.key.remoteJidAlt.includes("@lid") ? msg.key.remoteJidAlt : null) ||
        msg.key.participant ||
        msg.key.participantAlt ||
        msg.key.remoteJidAlt ||
        null;

      if (!senderJid) return;

      const originalParticipant = msg.key.participant || msg.key.participantAlt || null;

      if (senderJid.includes("@lid")) {
        const pnJid = await sock.signalRepository.lidMapping.getPNForLID(senderJid).catch(() => null);
        if (pnJid) senderJid = pnJid;
      }

      if (jidNormalizedUser(senderJid) === jidNormalizedUser(sock.user.id)) return;

      let senderNumber = senderJid.split("@")[0].split(":")[0];
      let displaySendernumber = senderNumber;
      const senderName = msg.pushName || t("unknown");

      if (sensorNomor) {
        displaySendernumber =
          displaySendernumber.slice(0, 3) +
          "****" +
          displaySendernumber.slice(-2);
      }

      if (blackList.includes(senderNumber)) {
        logCuy(t("statusBlacklistedLog", senderName, displaySendernumber), "yellow");
        return;
      }

      if (whiteList.length > 0 && !whiteList.includes(senderNumber)) {
        logCuy(
          t("statusNotWhitelistedLog", senderName, displaySendernumber),
          "yellow",
        );
        return;
      }

      const myself = jidNormalizedUser(sock.user.id);
      const emojiToReact = emojis[Math.floor(Math.random() * emojis.length)];

      {
        const receiptParticipant = originalParticipant || senderJid;
        await sock.sendReceipt(msg.key.remoteJid, receiptParticipant, [msg.key.id], 'read');

        if (autoLikeStatus) {
          await sock.sendMessage(
            msg.key.remoteJid,
            {
              react: {
                key: {
                  remoteJid: "status@broadcast",
                  id: msg.key.id,
                  participant: originalParticipant || senderJid,
                  fromMe: false,
                },
                text: emojiToReact,
              },
            },
            { statusJidList: [senderJid, myself] },
          );
        }

        logCuy(
          t("statusViewedLog", senderName, displaySendernumber, autoLikeStatus),
          "green",
        );

        const targetNumber = loggedInNumber;
        let messageContent = t("statusViewedMsg", senderName, displaySendernumber, autoLikeStatus);
        let caption =
          msg.message.imageMessage?.caption ||
          msg.message.videoMessage?.caption ||
          msg.message.extendedTextMessage?.text ||
          t("noCaption");

          if (downloadMediaStatus) {
            if (msg.type === "imageMessage" || msg.type === "videoMessage") {
              let mediaType = msg.type === "imageMessage" ? "image" : "video";
              messageContent = t(
                "mediaStatusViewedMsg",
                mediaType === "image" ? t("mediaImage") : t("mediaVideo"),
                senderName,
                displaySendernumber,
                autoLikeStatus,
              );

              try {
                let buffer = await downloadMediaMessage(
                  msg,
                  "buffer",
                  {},
                  {
                    logger: pino({ level: "fatal" }),
                  },
                );

                await sock.sendMessage(`${targetNumber}@s.whatsapp.net`, {
                  [mediaType]: Buffer.from(buffer),
                  caption: t("withCaption", messageContent, caption),
                });

                buffer = null;
              } catch (error) {
                logCuy(`Error uploading media: ${error}`, "red");
                await sock.sendMessage(`${targetNumber}@s.whatsapp.net`, {
                  text: t(
                    "mediaUploadFailMsg",
                    messageContent,
                    mediaType === "image" ? t("mediaImage") : t("mediaVideo"),
                    senderName,
                    displaySendernumber,
                  ),
                });
              }
            } else if (msg.type === "audioMessage") {
              messageContent = t(
                "audioStatusViewedMsg",
                senderName,
                displaySendernumber,
                autoLikeStatus,
              );

              await sock.sendMessage(`${targetNumber}@s.whatsapp.net`, {
                text: messageContent,
              });

              try {
                let buffer = await downloadMediaMessage(
                  msg,
                  "buffer",
                  {},
                  {
                    logger: pino({ level: "fatal" }),
                  },
                );

                await sock.sendMessage(`${targetNumber}@s.whatsapp.net`, {
                  audio: Buffer.from(buffer),
                  caption: "",
                });

                buffer = null;
              } catch (error) {
                logCuy(`Error uploading media: ${error}`, "red");
                await sock.sendMessage(`${targetNumber}@s.whatsapp.net`, {
                  text: t("audioUploadFailMsg", senderName, displaySendernumber),
                });
              }
            } else {
              messageContent = t(
                "textStatusViewedMsg",
                senderName,
                displaySendernumber,
                autoLikeStatus,
                caption,
              );

              await sock.sendMessage(`${targetNumber}@s.whatsapp.net`, {
                text: messageContent,
              });
            }
          }
        }
    }
  });
}

connectToWhatsApp();
