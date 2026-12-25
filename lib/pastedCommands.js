'use strict';
// Audio sticker, chat theme, sticker reactions and VIP group status. The command code follows the supplied snippets.
const { execFile } = require('node:child_process');
const os = require('node:os');
const { randomBytes } = require('node:crypto');
const { patchChatTheme: __stThemePatchServerFile } = require('./chatThemePatch');
const botSettings = require('./botSettings');

const NAMES = ['audiosticker', 'saudio', 'theme', 'chattheme', 'wallcolor', 'bubblecolor', 'chatbubble', 'bubblecolour', 'wallpaper', 'wall', 'setwallpaper', 'chatwallpaper', 'themecheck', 'themestatus', 'checktheme', 'setsticker', 'salvarfig', 'liststickers', 'listarfig', 'delsticker', 'stickreact', 'reactmsg', 'vipstatus'];

// Saved reaction stickers, in the shape the sticker commands expect.
const record = {
	database: {
		read: async () => ({ data: { stickerReactions: global.db.stickerReactions || [] } }),
		update: async (change) => {
			const data = { data: { stickerReactions: [...(global.db.stickerReactions || [])] } };
			change(data);
			const list = data.data.stickerReactions || [];
			while (list.length > 1 && list.reduce((n, s) => n + s.buffer.length, 0) > 8e6) list.shift();
			global.db.stickerReactions = list;
			await botSettings.saveStickers();
		},
	},
};

let loaded = null;
function load() {
	if (loaded) return loaded;
	const baileys = require('@whiskeysockets/baileys');
	const { proto, prepareWAMessageMedia, normalizeMessageContent, downloadMediaMessage, jidNormalizedUser, generateMessageIDV2 } = baileys;
	const silentLogger = require('pino')({ level: 'silent' });

if (!globalThis.asSessions) globalThis.asSessions = new Map();
const asSessions = globalThis.asSessions;
const asFs = require('node:fs/promises');
const asPath = require('node:path');
const AS_MAX = 25, AS_SESS = 60;

function asRun(args) {
  return new Promise((res, rej) => {
    execFile('ffmpeg', args, (err, stdout, stderr) => {
      if (err) { err.stderr = stderr; return rej(err); }
      res({ stdout, stderr });
    });
  });
}

function asPatch(p) {
  const M = p && p.Message;
  if (!M || M.asPatched) return;
  if (M.StickerMessage) {
    const enc = M.StickerMessage.encode;
    M.StickerMessage.encode = function (msg, w) {
      const audio = msg && msg.audioMessage;
      if (audio && Object.prototype.hasOwnProperty.call(msg, 'audioMessage')) delete msg.audioMessage;
      const out = enc.call(this, msg, w);
      if (audio && M.AudioMessage) {
        msg.audioMessage = audio;
        M.AudioMessage.encode(audio, w.uint32(210).fork()).ldelim();
      }
      return out;
    };
    if (typeof M.StickerMessage.fromObject === 'function') {
      const fromObj = M.StickerMessage.fromObject;
      M.StickerMessage.fromObject = function (o) {
        const msg = fromObj.call(this, o);
        if (o && o.audioMessage) msg.audioMessage = M.AudioMessage && M.AudioMessage.fromObject ? M.AudioMessage.fromObject(o.audioMessage) : o.audioMessage;
        return msg;
      };
    }
  }
  const encMsg = M.encode;
  M.encode = function (msg, w) {
    const asm = msg && msg.audioStickerMessage;
    if (asm) {
      if (Object.prototype.hasOwnProperty.call(msg, 'stickerMessage')) delete msg.stickerMessage;
      if (Object.prototype.hasOwnProperty.call(msg, 'audioStickerMessage')) delete msg.audioStickerMessage;
    }
    const out = encMsg.call(this, msg, w);
    if (asm && M.FutureProofMessage) {
      msg.audioStickerMessage = asm;
      M.FutureProofMessage.encode(asm, w.uint32(1074).fork()).ldelim();
    }
    return out;
  };
  if (typeof M.fromObject === 'function') {
    const fromObj = M.fromObject;
    M.fromObject = function (o) {
      const msg = fromObj.call(this, o);
      if (o && o.audioStickerMessage) {
        const inner = o.audioStickerMessage.message || o.audioStickerMessage;
        if (inner && inner.stickerMessage && o.audioStickerMessage.message && o.audioStickerMessage.message.stickerMessage && o.audioStickerMessage.message.stickerMessage.audioMessage) {
          inner.stickerMessage.audioMessage = o.audioStickerMessage.message.stickerMessage.audioMessage;
        }
        msg.audioStickerMessage = { message: inner };
        delete msg.stickerMessage;
        if (inner) Object.setPrototypeOf(msg, inner);
      }
      return msg;
    };
  }
  M.asPatched = true;
}
function asPatched() { try { asPatch(proto); } catch {} }

function asClear(key) {
  const ex = asSessions.get(key);
  if (ex && ex.timer) clearTimeout(ex.timer);
  asSessions.delete(key);
}

function asExifData(pack, author) {
  const json = { 'sticker-pack-id': 'com.esteams.audiosticker', 'sticker-pack-name': String(pack || ''), 'sticker-pack-publisher': String(author || ''), emojis: ['🔊'] };
  const head = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00]);
  const jb = Buffer.from(JSON.stringify(json), 'utf-8');
  const exif = Buffer.concat([head, jb]);
  exif.writeUIntLE(jb.length, 14, 4);
  return exif;
}

function asAddExif(webp, exif) {
  if (!Buffer.isBuffer(webp) || webp.length < 16 || webp.toString('ascii', 0, 4) !== 'RIFF' || webp.toString('ascii', 8, 12) !== 'WEBP') return webp;
  const chunks = [];
  let off = 12, hasVp8x = false, anim = false;
  while (off + 8 <= webp.length) {
    const id = webp.toString('ascii', off, off + 4);
    const size = webp.readUInt32LE(off + 4);
    const end = Math.min(webp.length, off + 8 + size + (size % 2));
    if (id === 'VP8X') hasVp8x = true;
    if (id === 'ANIM' || id === 'ANMF') anim = true;
    if (id !== 'EXIF') chunks.push(webp.subarray(off, end));
    off = end;
  }
  if (!hasVp8x) {
    const v = Buffer.alloc(18);
    v.write('VP8X', 0, 4, 'ascii');
    v.writeUInt32LE(10, 4);
    v[8] = 0x18;
    v.writeUIntLE(511, 12, 3);
    v.writeUIntLE(511, 15, 3);
    chunks.unshift(v);
  } else {
    for (const c of chunks) {
      if (c.toString('ascii', 0, 4) === 'VP8X' && c.length >= 18) {
        c[8] |= 0x08;
        if (anim) c[8] |= 0x02;
        break;
      }
    }
  }
  const pad = exif.length % 2 === 1 ? Buffer.from([0x00]) : Buffer.alloc(0);
  const h = Buffer.alloc(8);
  h.write('EXIF', 0, 4, 'ascii');
  h.writeUInt32LE(exif.length, 4);
  const body = Buffer.concat([...chunks, Buffer.concat([h, exif, pad])]);
  const out = Buffer.alloc(12);
  out.write('RIFF', 0, 4, 'ascii');
  out.writeUInt32LE(body.length + 4, 4);
  out.write('WEBP', 8, 4, 'ascii');
  return Buffer.concat([out, body]);
}

function asIsAnim(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) return false;
  if (buf.toString('ascii', 12, 16) === 'VP8X' && (buf[20] & 0x02) !== 0) return true;
  return buf.includes(Buffer.from('ANIM'));
}

async function asVideoWebp(buf) {
  const id = randomBytes(6).toString('hex');
  const inp = asPath.join(os.tmpdir(), 'as_vid_' + id + '.mp4');
  const outp = asPath.join(os.tmpdir(), 'as_out_' + id + '.webp');
  const tryOnce = async (fps, qv) => {
    await asRun(['-y', '-i', inp, '-t', '10', '-vf', 'fps=' + fps + ',scale=512:512:force_original_aspect_ratio=increase,crop=512:512,format=rgba,setsar=1', '-c:v', 'libwebp', '-lossless', '0', '-compression_level', '6', '-q:v', String(qv), '-loop', '0', '-preset', 'picture', '-an', '-vsync', '0', outp]);
    return await asFs.readFile(outp);
  };
  try {
    await asFs.writeFile(inp, buf);
    let webp = null;
    for (const [fps, qv] of [[10, 85], [10, 75], [10, 70], [10, 60], [8, 50], [8, 40]]) {
      webp = await tryOnce(fps, qv);
      if (webp.length <= 500 * 1024) break;
    }
    if (!webp || !asIsAnim(webp)) throw new Error('video did not animate — try a different video');
    return webp;
  } finally {
    await asFs.unlink(inp).catch(() => {});
    await asFs.unlink(outp).catch(() => {});
  }
}

async function asImageWebp(buf) {
  const id = randomBytes(6).toString('hex');
  const inp = asPath.join(os.tmpdir(), 'as_img_' + id + '.jpg');
  const outp = asPath.join(os.tmpdir(), 'as_img_out_' + id + '.webp');
  try {
    await asFs.writeFile(inp, buf);
    await asRun(['-y', '-i', inp, '-vf', 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512,format=rgba,setsar=1', '-c:v', 'libwebp', '-lossless', '0', '-q:v', '85', '-compression_level', '6', '-an', outp]);
    return await asFs.readFile(outp);
  } finally {
    await asFs.unlink(inp).catch(() => {});
    await asFs.unlink(outp).catch(() => {});
  }
}

async function asSticker(buf, kind, pack, author) {
  let webp = buf;
  if (kind === 'video') webp = await asVideoWebp(buf);
  else if (kind === 'image') webp = await asImageWebp(buf);
  return asAddExif(webp, asExifData(pack, author));
}

function asWave(seed, len) {
  const n = len || 64;
  const wf = Buffer.alloc(n);
  for (let i = 0; i < n; i++) {
    const b = seed && seed.length ? seed[(i * 19 + 7) % seed.length] : i * 11;
    wf[i] = 18 + (b % 76);
  }
  return wf;
}

function asDur(stderr) {
  const ms = [...String(stderr || '').matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
  if (!ms.length) return 0;
  const l = ms[ms.length - 1];
  const s = Number(l[1]) * 3600 + Number(l[2]) * 60 + Number(l[3]);
  return Number.isFinite(s) ? s : 0;
}

async function asOgg(buf, ext) {
  const id = randomBytes(6).toString('hex');
  const inp = asPath.join(os.tmpdir(), 'as_au_' + id + '.' + (ext || 'mp3'));
  const outp = asPath.join(os.tmpdir(), 'as_au_out_' + id + '.ogg');
  try {
    await asFs.writeFile(inp, buf);
    const { stderr } = await asRun(['-y', '-i', inp, '-vn', '-map', '0:a:0', '-t', String(AS_MAX), '-af', 'aresample=48000:async=1:first_pts=0', '-c:a', 'libopus', '-b:a', '48k', '-vbr', 'on', '-compression_level', '10', '-ac', '1', '-ar', '48000', '-application', 'audio', '-avoid_negative_ts', 'make_zero', '-f', 'ogg', outp]);
    const ogg = await asFs.readFile(outp);
    if (!ogg || ogg.length < 200) throw new Error('The audio output is empty or too short.');
    return { ogg, secs: asDur(stderr) };
  } finally {
    await asFs.unlink(inp).catch(() => {});
    await asFs.unlink(outp).catch(() => {});
  }
}

async function asAudio(sock, buf, ext, fallbackSecs) {
  const { ogg, secs } = await asOgg(buf, ext);
  const { audioMessage } = await prepareWAMessageMedia({ audio: ogg, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { upload: sock.waUploadToServer });
  const picked = secs > 0 ? secs : (fallbackSecs > 0 ? fallbackSecs : 5);
  audioMessage.seconds = Math.max(1, Math.min(AS_MAX, Math.round(picked)));
  audioMessage.ptt = true;
  audioMessage.mimetype = 'audio/ogg; codecs=opus';
  if (!audioMessage.waveform || !audioMessage.waveform.length) audioMessage.waveform = asWave(ogg);
  return audioMessage;
}

async function asSend(sock, chat, stickerBuf, animated, audioMsg) {
  asPatched();
  const prep = await prepareWAMessageMedia({ sticker: stickerBuf, isAnimated: animated }, { upload: sock.waUploadToServer });
  prep.stickerMessage.isAnimated = Boolean(animated);
  prep.stickerMessage.audioMessage = audioMsg;
  const payload = { __proto__: prep, audioStickerMessage: { message: prep }, messageContextInfo: { messageSecret: randomBytes(32) } };
  await sock.relayMessage(chat, payload, {});
}

function asDetect(msgObj) {
  if (!msgObj) return { kind: null, mime: '', seconds: 0 };
  let cur = normalizeMessageContent(msgObj) || msgObj;
  for (let i = 0; i < 6 && cur; i++) {
    const next = cur.ephemeralMessage?.message || cur.viewOnceMessageV2?.message || cur.viewOnceMessageV2Extension?.message || cur.viewOnceMessage?.message || cur.documentWithCaptionMessage?.message || cur.editedMessage?.message;
    if (!next) break;
    cur = next;
  }
  const type = Object.keys(cur).find((k) => /imageMessage|videoMessage|stickerMessage|audioMessage|documentMessage/i.test(k)) || '';
  const obj = cur[type] || cur.videoMessage || cur.imageMessage || cur.stickerMessage || cur.audioMessage || cur.documentMessage || null;
  const mime = String(obj?.mimetype || '').toLowerCase();
  const seconds = Number(obj?.seconds || 0);
  if (/video/i.test(mime) || /videoMessage/i.test(type)) return { kind: 'video', mime: mime || 'video/mp4', seconds };
  if (/webp/i.test(mime) || /stickerMessage/i.test(type)) return { kind: 'webp', mime: 'image/webp', seconds };
  if (/image/i.test(mime) || /imageMessage/i.test(type)) return { kind: 'image', mime: mime || 'image/jpeg', seconds: 0 };
  if (/audio|ogg|opus|mpeg|mp3|wav|m4a|aac/i.test(mime) || /audioMessage/i.test(type)) return { kind: 'audio', mime: mime || 'audio/mpeg', seconds };
  return { kind: null, mime: '', seconds: 0 };
}


const _stNormHex = h => {
  const COLORS = {
    red: 'FF0000',
    green: '00FF00',
    blue: '0000FF',
    yellow: 'FFFF00',
    orange: 'FF8000',
    pink: 'FF69B4',
    purple: '800080',
    black: '000000',
    white: 'FFFFFF',
    brown: 'A52A2A',
    grey: '808080',
    gray: '808080',
    cyan: '00FFFF',
    lime: '00FF00',
    gold: 'FFD700',
    silver: 'C0C0C0',
    maroon: '800000',
    navy: '000080',
    teal: '008080',
    magenta: 'FF00FF',
    violet: '8A2BE2',
    indigo: '4B0082',
    peach: 'FFDAB9',
    sky: '87CEEB',
    mint: '98FF98',
    coral: 'FF7F50',
    lavender: 'E6E6FA',
    crimson: 'DC143C',
    turquoise: '40E0D0'
  };

  const name = String(h || '').trim().toLowerCase();

  if (COLORS[name]) return '#' + COLORS[name] + 'FF';

  const s = name.replace(/^#/, '').toUpperCase();

  if (/^[0-9A-F]{6}$/.test(s)) return '#' + s + 'FF';
  if (/^[0-9A-F]{8}$/.test(s)) return '#' + s;

  return null;
};

const __asFs = require('node:fs/promises');

function __stThemePatchProto(p) {
  const M = p && p.Message;

  if (!M || M.__stThemePatched) return;

  const PM = M.ProtocolMessage;

  if (PM) {
    if (PM.Type && PM.Type.CHAT_THEME_SETTING == null) {
      PM.Type.CHAT_THEME_SETTING = 34;
      PM.Type[34] = 'CHAT_THEME_SETTING';
    }

    if (typeof PM.encode === 'function') {
      const prevPMEncode = PM.encode;

      PM.encode = function (message, writer) {
        const cts = message && message.chatThemeSetting;

        if (
          cts &&
          Object.prototype.hasOwnProperty.call(message, 'chatThemeSetting')
        ) {
          delete message.chatThemeSetting;
        }

        const w = prevPMEncode.call(this, message, writer);

        if (cts) {
          message.chatThemeSetting = cts;

          const sub = w.uint32(242).fork();

          if (cts.settingTimestampMs != null) {
            sub.uint32(8).int64(cts.settingTimestampMs);
          }

          if (cts.clearTheme) {
            sub.uint32(16).bool(true);
          }

          if (cts.colorSchemeId) {
            sub.uint32(26).string(cts.colorSchemeId);
          }

          if (cts.solidColor) {
            const sc = sub.uint32(90).fork();

            if (cts.solidColor.backgroundLightArgb != null) {
              sc.uint32(13).fixed32(
                cts.solidColor.backgroundLightArgb >>> 0
              );
            }

            if (cts.solidColor.backgroundDarkArgb != null) {
              sc.uint32(21).fixed32(
                cts.solidColor.backgroundDarkArgb >>> 0
              );
            }

            if (cts.solidColor.isDoodleEnabled != null) {
              sc.uint32(24).bool(!!cts.solidColor.isDoodleEnabled);
            }

            sc.ldelim();
          }

          if (cts.customImage) {
            const ci = sub.uint32(106).fork();

            if (cts.customImage.directPath) {
              ci.uint32(10).string(cts.customImage.directPath);
            }

            if (cts.customImage.mediaKey) {
              ci.uint32(18).bytes(cts.customImage.mediaKey);
            }

            if (cts.customImage.fileEncSha256) {
              ci.uint32(26).bytes(cts.customImage.fileEncSha256);
            }

            if (cts.customImage.fileSha256) {
              ci.uint32(34).bytes(cts.customImage.fileSha256);
            }

            if (cts.customImage.dimLevel != null) {
              ci.uint32(45).float(cts.customImage.dimLevel);
            }

            ci.ldelim();
          }

          sub.ldelim();
        }

        return w;
      };
    }

    if (typeof PM.fromObject === 'function') {
      const prevPMFromObj = PM.fromObject;

      PM.fromObject = function (object) {
        const msg = prevPMFromObj.call(this, object);

        if (object && object.chatThemeSetting) {
          msg.chatThemeSetting = object.chatThemeSetting;
        }

        return msg;
      };
    }
  }

  M.__stThemePatched = true;
}

function __stThemeEnsurePatched() {
  try {
    __stThemePatchProto(proto);
  } catch {}
}

const __stThemeArgb = name => {
  const h = _stNormHex(name);

  if (!h) return null;

  return (0xFF000000 | parseInt(h.slice(1, 7), 16)) >>> 0;
};

const __stThemeSend = async (sock, jid, setting, reply, cmdText) => {
  __stThemeEnsurePatched();

  const _sp = globalThis.__stThemeServerPatch;

  if (_sp === 'patched') {
    if (reply) {
      await reply(
        '✅ Server patch installed — restarting the bot once to load it. Run ' +
        (cmdText || 'the command') +
        ' again in ~20 seconds.'
      );
    }

    __stThemeRestartSoon();
    return 'restart';
  }

  if (typeof _sp === 'string' && _sp.indexOf('failed') === 0) {
    if (reply) {
      await reply(
        '⚠️ The server patch could not be applied (' +
        _sp +
        ') — the theme cannot apply without it.'
      );
    }

    return 'failed';
  }

  await sock.relayMessage(
    jid,
    {
      protocolMessage: {
        type: 34,
        chatThemeSetting: Object.assign(
          { settingTimestampMs: Date.now() },
          setting
        )
      }
    },
    {
      additionalAttributes: {
        type: 'media'
      }
    }
  );

  return 'sent';
};

const __stThemeRestartSoon = () => {
  setTimeout(() => {
    try {
      process.exit(0);
    } catch {}
  }, 1500);
};

const __stThemeNeedRestart = () =>
  globalThis.__stThemeServerPatch === 'patched';


globalThis.__stThemeServerPatch = __stThemePatchServerFile();

function __stWallpaperFixMappings() {
  try {
    const _b = require('@whiskeysockets/baileys');
    const _hk = _b.MEDIA_HKDF_KEY_MAPPING;
    const _pm = _b.MEDIA_PATH_MAP;

    if (_hk && _hk['chat-wallpaper-image'] == null) {
      _hk['chat-wallpaper-image'] = 'Chat Wallpaper';
    }

    if (_pm && _pm['chat-wallpaper-image'] == null) {
      _pm['chat-wallpaper-image'] = '/mms/image';
    }
  } catch {}
}


	loaded = async (command, { sock, m, isOwner, requireOwner, requireGroupAdmin }) => {
		const is = (...names) => names.includes(command);
		const from = m.chat, sender = m.sender, isGroup = m.isGroup, args = m.args.filter(Boolean);
		const reply = (text) => m.reply(text);

if (is('audiosticker', 'saudio')) {
  const react = async (e) => { try { await sock.sendMessage(from, { react: { text: e, key: m.key } }); } catch {} };
  const dl = async (msgObj, keyId, part) => {
    const ctx = { logger: silentLogger };
    if (typeof sock.updateMediaMessage === 'function') ctx.reuploadRequest = (msg) => sock.updateMediaMessage(msg);
    return await downloadMediaMessage({ key: { remoteJid: from, id: keyId, participant: part }, message: msgObj }, 'buffer', {}, ctx);
  };
  const key = from + ':' + sender;
  const sess = asSessions.get(key);
  const raw = args.join(' ').trim();
  const ctx = m.message?.extendedTextMessage?.contextInfo || m.message?.imageMessage?.contextInfo || m.message?.videoMessage?.contextInfo || {};
  const qm = ctx.quotedMessage;
  const own = asDetect(m.message);
  const quo = asDetect(qm);
  const ownVis = own.kind === 'video' || own.kind === 'image' || own.kind === 'webp';
  const quoVis = quo.kind === 'video' || quo.kind === 'image' || quo.kind === 'webp';
  const ownAud = own.kind === 'audio';
  const quoAud = quo.kind === 'audio';

  if (/^(batal|cancel|stop)$/i.test(raw)) {
    if (!sess) return reply('⚠️ There is no active Audio Sticker session.');
    asClear(key);
    await react('✅');
    return reply('✅ Audio Sticker session cancelled.');
  }

  if (sess && !sess.processing && (ownAud || quoAud) && !ownVis && !quoVis) {
    const audNode = ownAud ? m.message : qm;
    const audInfo = ownAud ? own : quo;
    const audId = ownAud ? m.key.id : ctx.stanzaId;
    const audPart = ownAud ? (m.key.participant || sender) : (ctx.participant || sender);
    sess.processing = true;
    await react('⏳');
    try {
      const audBuf = await dl(audNode, audId, audPart);
      if (!audBuf || !audBuf.length) throw new Error('Failed to download the audio file.');
      const ext = /ogg|opus/i.test(audInfo.mime) ? 'ogg' : /mp4|m4a|aac/i.test(audInfo.mime) ? 'm4a' : 'mp3';
      const audioMsg = await asAudio(sock, audBuf, ext, audInfo.seconds);
      await asSend(sock, from, sess.stickerBuffer, sess.isAnimated, audioMsg);
      asClear(key);
      await react('✅');
    } catch (e) {
      sess.processing = false;
      console.error('[AUDIOSTICKER SESSION ERROR]', e);
      await react('❌');
      await reply('❌ Failed to combine audio with the sticker: ' + String((e && e.message) || e).slice(0, 120));
    }
    return;
  }

  if (!ownVis && !quoVis && !ownAud && !quoAud) {
    if (sess) {
      const rem = Math.max(1, Math.ceil((sess.expiresAt - Date.now()) / 1000));
      return reply('⏳ *SESSION ACTIVE (' + rem + ' SECONDS REMAINING)*\n\nPlease reply to an *MP3 / Voice Note* with *.audiosticker*.\nType *.audiosticker cancel* to cancel.');
    }
    return reply('✦ *AUDIO STICKER GENERATOR* ✦\n> _Create a sticker that plays sound when tapped._\n\n*PHOTO MODE*\n1. Reply to a *Photo* with *.audiosticker*\n2. Then reply to an *MP3 / Voice Note* (max 25s) with *.audiosticker*\n\n*VIDEO MODE*\nReply to a *Video (max 25s)* with *.audiosticker* — it becomes an animated sticker with the video audio, automatically.\n\nCustom pack: *.audiosticker PackName|Author*');
  }

  if (!ownVis && !quoVis && (ownAud || quoAud)) {
    return reply('⚠️ *NO PHOTO / STICKER SELECTED*\n\nReply to a *Photo / Sticker* with *.audiosticker* first. The bot will then give you *60 seconds* to attach the audio.');
  }

  await react('⏳');
  try {
    asPatched();
    let pack = 'ES TEAMS';
    let author = 'ES TEAMS';
    if (raw.includes('|')) {
      const parts = raw.split('|').map((s) => s.trim());
      if (parts[0]) pack = parts[0];
      if (parts[1]) author = parts[1];
    }
    const visNode = ownVis ? m.message : qm;
    const visInfo = ownVis ? own : quo;
    const visId = ownVis ? m.key.id : ctx.stanzaId;
    const visPart = ownVis ? (m.key.participant || sender) : (ctx.participant || sender);
    const isVideo = visInfo.kind === 'video';
    const vidSecs = visInfo.seconds || 0;
    if (isVideo && vidSecs > AS_MAX) {
      await react('❌');
      return reply('⚠️ Maximum video duration is *' + AS_MAX + ' seconds* for Audio Stickers.');
    }
    const visData = await dl(visNode, visId, visPart);
    if (!visData || !visData.length) throw new Error('Failed to download the photo/video media.');
    const stickerBuf = await asSticker(visData, visInfo.kind, pack, author);
    const animated = isVideo || asIsAnim(stickerBuf);

    if (ownVis && quoAud) {
      const audBuf = await dl(qm, ctx.stanzaId, ctx.participant || sender);
      if (!audBuf || !audBuf.length) throw new Error('Failed to download the replied audio.');
      const ext = /ogg|opus/i.test(quo.mime) ? 'ogg' : /mp4|m4a|aac/i.test(quo.mime) ? 'm4a' : 'mp3';
      const audioMsg = await asAudio(sock, audBuf, ext, quo.seconds);
      await asSend(sock, from, stickerBuf, animated, audioMsg);
      asClear(key);
      await react('✅');
      return;
    }

    if (isVideo) {
      try {
        const audioMsg = await asAudio(sock, visData, 'mp4', vidSecs);
        await asSend(sock, from, stickerBuf, true, audioMsg);
        asClear(key);
        await react('✅');
        return;
      } catch {}
    }

    asClear(key);
    const timer = setTimeout(() => {
      if (asSessions.has(key)) {
        asSessions.delete(key);
        sock.sendMessage(from, { text: '⏰ *AUDIO STICKER SESSION EXPIRED*\n> _The 60-second waiting period has expired. Please send the photo again to create an Audio Sticker._' }, { quoted: m }).catch(() => {});
      }
    }, AS_SESS * 1000);
    asSessions.set(key, { stickerBuffer: stickerBuf, isAnimated: animated, packname: pack, author, expiresAt: Date.now() + AS_SESS * 1000, processing: false, timer });
    return reply('✦ *AUDIO STICKER SESSION ACTIVATED* ✦\n> _Your sticker media has been saved in a temporary session._\n\n*SESSION DETAILS*\n◦ *Pack* : *' + pack + '*\n◦ *Author* : *' + author + '*\n◦ *Type* : `' + (animated ? 'Animated' : 'Static Image') + '`\n◦ *Max Audio* : `' + AS_MAX + ' Seconds`\n◦ *Session Timeout* : `' + AS_SESS + ' Seconds`\n\n*NEXT STEPS*\n1. Reply to an *MP3 / Voice Note* with *.audiosticker*\n2. Or type *.audiosticker cancel* to cancel.');
  } catch (e) {
    console.error('[AUDIOSTICKER ERROR]', e);
    await react('❌');
    await reply('❌ Failed to process media: ' + String((e && e.message) || e).slice(0, 120));
  }
}


if (is('theme', 'chattheme', 'wallcolor')) {
  if (!isOwner) return reply('🔒 Owner only.');

  const sub = (args[0] || '').toLowerCase();

  if (!sub || sub === 'list' || sub === 'help') {
    return reply(
      '🎨 *CHAT THEME — background colour for everyone in this chat*\n\n' +
      '.theme <colour> — set a solid background colour\n' +
      '.theme off — remove the theme (back to default)\n\n' +
      'Colours: red, blue, green, yellow, orange, pink, purple, black, white, brown, grey, cyan, lime, gold, silver, maroon, navy, teal, magenta, violet, indigo, peach, sky, mint, coral, lavender, crimson, turquoise — or a hex like FF0000\n\n' +
      'Run it inside the group or chat you want to repaint. The server patch installs itself; the first run restarts the bot once.'
    );
  }

  if (sub === 'off' || sub === 'clear' || sub === 'default') {
    const _sT = await __stThemeSend(
      sock,
      from,
      { clearTheme: true },
      reply,
      '.theme off'
    );

    if (_sT !== 'sent') return;

    return reply(
      '✅ Theme cleared — this chat is back to the default background for everyone.'
    );
  }

  const argb = __stThemeArgb(sub);

  if (argb == null) {
    return reply(
      '🎨 Unknown colour "' +
      sub +
      '". Use .theme list for the colour names.'
    );
  }

  const _sT = await __stThemeSend(
    sock,
    from,
    {
      solidColor: {
        backgroundLightArgb: argb,
        backgroundDarkArgb: argb,
        isDoodleEnabled: false
      }
    },
    reply,
    '.theme ' + sub
  );

  if (_sT !== 'sent') return;

  return reply(
    '✅ Background set to ' + sub + ' for everyone in this chat.'
  );
}

if (is('bubblecolor', 'chatbubble', 'bubblecolour')) {
  if (!isOwner) return reply('🔒 Owner only.');

  const __stBubbles = {
    blue: 'Default-Blue@Minimal',
    tonal: 'Default-Blue@Tonal@Minimal',
    emerald: 'Emerald@Minimal',
    emeraldtonal: 'Emerald@Tonal@Minimal',
    pink: 'Pink@Minimal',
    red: 'Red@Minimal',
    royal: 'Royal-Blue@Minimal',
    purple: 'Tyrian-Purple@Minimal',
    green: 'WhatsApp-Green@Minimal'
  };

  const sub = (args[0] || '').toLowerCase();

  if (!sub || sub === 'list' || sub === 'help') {
    return reply(
      '🫧 *BUBBLE COLOUR — chat bubble theme for everyone in this chat*\n\n' +
      '.bubblecolor <name> — set the bubble colour\n\n' +
      'blue, tonal, emerald, emeraldtonal, pink, red, royal, purple, green'
    );
  }

  const id = __stBubbles[sub];

  if (!id) {
    return reply(
      '🫧 Unknown bubble "' +
      sub +
      '". Use .bubblecolor list for the names.'
    );
  }

  const _sT = await __stThemeSend(
    sock,
    from,
    { colorSchemeId: id },
    reply,
    '.bubblecolor ' + sub
  );

  if (_sT !== 'sent') return;

  return reply(
    '✅ Bubble colour set to ' + sub + ' for everyone in this chat.'
  );
}

if (is('wallpaper', 'wall', 'setwallpaper', 'chatwallpaper')) {
  if (!isOwner) return reply('🔒 Owner only.');

  if (__stThemeNeedRestart()) {
    __stThemeRestartSoon();

    return reply(
      '✅ Server patch installed — restarting the bot once to load it. Run .wallpaper again in ~20 seconds.'
    );
  }

  try {
    const _ctx =
      (m.message &&
        m.message.extendedTextMessage &&
        m.message.extendedTextMessage.contextInfo) ||
      (m.message &&
        m.message.imageMessage &&
        m.message.imageMessage.contextInfo) ||
      (m.message &&
        m.message.videoMessage &&
        m.message.videoMessage.contextInfo);

    const _qm = _ctx && _ctx.quotedMessage;

    let _media = null;

    if (_qm && _qm.imageMessage) {
      const _quoted = {
        key: {
          remoteJid: m.key.remoteJid,
          id: _ctx.stanzaId,
          ...(_ctx.participant
            ? { participant: _ctx.participant }
            : {}),
          ...(m.key.remoteJidAlt
            ? { remoteJidAlt: m.key.remoteJidAlt }
            : {})
        },
        message: _qm
      };

      const _buf = await downloadMediaMessage(
        _quoted,
        'buffer',
        {},
        { logger: silentLogger }
      );

      if (!Buffer.isBuffer(_buf) || _buf.length === 0) {
        return reply('Could not download that image. Try again.');
      }

      _media = _buf;
    } else if (args[0] && /^https?:\/\//i.test(args[0])) {
      _media = { url: args[0] };
    } else {
      return reply(
        '🖼️ *WALLPAPER — custom background image for everyone in this chat*\n\n' +
        'Reply to an image with .wallpaper, or send .wallpaper <image-url>\n\n' +
        'The image becomes the chat background for everyone. .theme off removes it.'
      );
    }

    __stWallpaperFixMappings();

    const { encryptedStream } = require('@whiskeysockets/baileys');

    if (typeof encryptedStream !== 'function') {
      return reply(
        'Wallpaper failed: this Baileys version has no encryptedStream.'
      );
    }

    const _enc = await encryptedStream(
      _media,
      'chat-wallpaper-image',
      { logger: sock.logger }
    );

    let _directPath = null;

    try {
      const _up = await sock.waUploadToServer(
        _enc.encFilePath,
        {
          mediaType: 'chat-wallpaper-image',
          fileEncSha256B64: _enc.fileEncSha256.toString('base64')
        }
      );

      _directPath = _up && _up.directPath;
    } finally {
      await __asFs.unlink(_enc.encFilePath).catch(() => {});
    }

    if (!_directPath) {
      return reply(
        'Wallpaper upload failed — the server returned no directPath.'
      );
    }

    const _s = await __stThemeSend(
      sock,
      from,
      {
        customImage: {
          directPath: _directPath,
          mediaKey: _enc.mediaKey,
          fileEncSha256: _enc.fileEncSha256,
          fileSha256: _enc.fileSha256,
          dimLevel: 0
        }
      },
      reply,
      '.wallpaper'
    );

    if (_s !== 'sent') return;

    return reply('✅ Wallpaper set for everyone in this chat.');
  } catch (e) {
    return reply(
      'Wallpaper failed: ' +
      (e && e.message ? e.message : String(e))
    );
  }
}

if (is('themecheck', 'themestatus', 'checktheme')) {
  if (!isOwner) return reply('🔒 Owner only.');

  try {
    globalThis.__stThemeServerPatch = __stThemePatchServerFile();

    const _fs = require('node:fs');
    const _path = require('node:path');
    const _main = require.resolve('@whiskeysockets/baileys');
    const _send = _path.join(
      _path.dirname(_main),
      'Socket',
      'messages-send.js'
    );

    let _pkgVer = '?';

    try {
      _pkgVer =
        JSON.parse(
          _fs.readFileSync(
            _path.join(_path.dirname(_main), 'package.json'),
            'utf8'
          )
        ).version || '?';
    } catch {}

    const _src = _fs.readFileSync(_send, 'utf8');
    const _hasBranch = _src.includes("return 'chat_theme';");
    const _count = (_src.match(/chat_theme/g) || []).length;

    let _admin = '?';

    try {
      const _md = await sock.groupMetadata(from);
      const _me = String((sock.user && sock.user.id) || '').split(':')[0];

      const _p = (_md.participants || []).find(
        x => String(x.id || '').split(':')[0] === _me
      );

      _admin = _p
        ? String(!!_p.admin)
        : 'bot not in group?';
    } catch (e) {
      _admin = 'n/a (not a group?)';
    }

    let _msg =
      '🔍 *THEME CHECK*\n\n' +
      'patch state: ' + String(globalThis.__stThemeServerPatch) + '\n' +
      'Baileys: ' + _pkgVer + '\n' +
      'branch in file: ' + _hasBranch + '\n' +
      'chat_theme mentions: ' + _count + '\n' +
      'bot is group admin: ' + _admin + '\n' +
      'file: ' + _send;

    if (globalThis.__stThemeServerPatch === 'patched') {
      _msg +=
        '\n\nPatch was just applied — run .theme red now, the bot restarts once, then run it again.';
    }

    return reply(_msg);
  } catch (e) {
    return reply(
      'Theme check failed: ' +
      (e && e.message ? e.message : String(e))
    );
  }
}





if (is('setsticker', 'salvarfig', 'liststickers', 'listarfig', 'delsticker', 'stickreact', 'reactmsg')) {
  requireOwner();

  const {
    downloadMediaMessage,
    generateWAMessageContent,
    generateWAMessageFromContent
  } = require('@whiskeysockets/baileys');

  if (is('liststickers', 'listarfig')) {
    const db = await record.database.read();
    const stickers = db.data?.stickerReactions || [];

    if (stickers.length === 0) {
      return reply('📭 No stickers saved.');
    }

    let txt = `📦 *STICKER COLLECTION* (${stickers.length})\n\n`;

    stickers.forEach((s, i) => {
      txt += `${i + 1}. *ID:* \`${s.id}\`\n`;
      txt += `   Animated: ${s.isAnimated ? 'Yes' : 'No'}\n`;
      txt += `   Size: ${(s.size / 1024).toFixed(1)} KB\n`;
      txt += `   Saved: ${new Date(s.savedAt).toLocaleString('en-US')}\n\n`;
    });

    return reply(txt.trim());
  }

  if (is('delsticker')) {
    const db = await record.database.read();
    let savedStickers = db.data?.stickerReactions || [];

    if (savedStickers.length === 0) {
      return reply('📭 No stickers saved to delete.');
    }

    const context = m.message?.extendedTextMessage?.contextInfo;
    const quotedMessage = context?.quotedMessage;

    if (quotedMessage?.stickerMessage) {
      try {
        const buffer = await downloadMediaMessage(
          {
            key: {
              remoteJid: from,
              id: context.stanzaId,
              participant: context.participant
            },
            message: quotedMessage
          },
          'buffer',
          {},
          { logger: silentLogger }
        );

        const b64 = buffer.toString('base64');
        const initialCount = savedStickers.length;

        savedStickers = savedStickers.filter(s => s.buffer !== b64);

        if (savedStickers.length < initialCount) {
          await record.database.update(data => {
            data.data.stickerReactions = savedStickers;
          });

          return reply(
            `✅ Deleted that sticker. ${savedStickers.length} remaining.`
          );
        }

        return reply('❌ That sticker is not in your saved list.');
      } catch (e) {
        return reply('❌ Failed to process the sticker to delete.');
      }
    } else {
      savedStickers.pop();

      await record.database.update(data => {
        data.data.stickerReactions = savedStickers;
      });

      return reply(
        `✅ Deleted the last saved sticker. ${savedStickers.length} remaining.`
      );
    }
  }

  if (is('setsticker', 'salvarfig')) {
    const context = m.message?.extendedTextMessage?.contextInfo;
    const quotedMessage = context?.quotedMessage;
    const stickerMsg = quotedMessage?.stickerMessage;

    if (!stickerMsg) {
      return reply('⚠️ Usage: Reply to a sticker with `.setsticker`');
    }

    try {
      const quoted = {
        key: {
          remoteJid: from,
          id: context.stanzaId,
          participant: context.participant
        },
        message: quotedMessage
      };

      const buffer = await downloadMediaMessage(
        quoted,
        'buffer',
        {},
        { logger: silentLogger }
      );

      if (buffer.length === 0) {
        return reply('❌ Empty buffer. Unable to download the sticker.');
      }

      const isAnimated =
        stickerMsg.isAnimated === true ||
        (
          stickerMsg.firstFrameLength != null &&
          stickerMsg.firstFrameLength > 0
        );

      const stickerId = require('node:crypto')
        .randomBytes(8)
        .toString('hex');

      await record.database.update(data => {
        data.data.stickerReactions ??= [];

        const exists = data.data.stickerReactions.some(
          s => s.buffer === buffer.toString('base64')
        );

        if (exists) return;

        data.data.stickerReactions.push({
          id: stickerId,
          buffer: buffer.toString('base64'),
          mimetype: stickerMsg.mimetype || 'image/webp',
          isLottie: Boolean(stickerMsg.isLottie),
          isAnimated: isAnimated,
          size: buffer.length,
          savedAt: Date.now()
        });

        if (data.data.stickerReactions.length > 50) {
          data.data.stickerReactions.shift();
        }
      });

      const db = await record.database.read();
      const total = db.data?.stickerReactions?.length || 0;

      return reply(
        `✅ Sticker saved successfully!\n\n` +
        `📦 ID: \`${stickerId}\`\n` +
        `🎬 Animated: ${isAnimated ? 'Yes' : 'No'}\n` +
        `📏 Size: ${(buffer.length / 1024).toFixed(1)} KB\n\n` +
        `Total saved: ${total}`
      );
    } catch (e) {
      console.error('[SAVE STICKER] Error:', e);
      return reply(`❌ Error saving sticker: ${e.message}`);
    }
  }

  if (is('stickreact', 'reactmsg')) {
    let targetJid = from;
    let parentMessageKey = null;
    let quantity = null;

    const channelMatch = args.join(' ').match(
      /https:\/\/whatsapp\.com\/channel\/([^\/]+)\/(\d+)/
    );

    if (channelMatch) {
      const channelJid = channelMatch[1] + '@newsletter';
      const messageId = channelMatch[2];

      targetJid = channelJid;

      parentMessageKey = {
        remoteJid: channelJid,
        fromMe: false,
        id: messageId
      };

      const qtyStr = args.join(' ')
        .replace(channelMatch[0], '')
        .trim();

      quantity = parseInt(qtyStr);

      if (!quantity || isNaN(quantity) || quantity < 1) {
        quantity = 1;
      }
      quantity = Math.min(quantity, 30);
    } else {
      quantity = parseInt(args[0]) || 1;

      if (quantity > 30) {
        return reply('⚠️ Maximum allowed: 30 annotations per command.');
      }

      const quotedInfo = m.message?.extendedTextMessage?.contextInfo;

      if (!quotedInfo || !quotedInfo.stanzaId) {
        return reply(
          '⚠️ Reply to a message, or provide a channel URL.\n\n' +
          'Usage:\n' +
          '`.stickreact 5`\n' +
          '`.stickreact <channel_link> 5`'
        );
      }

      let quotedFromMe = false;

      if (isGroup) {
        quotedFromMe =
          jidNormalizedUser(quotedInfo.participant) ===
          jidNormalizedUser(sock.user.id);
      }

      parentMessageKey = {
        remoteJid: from,
        fromMe: quotedFromMe,
        id: quotedInfo.stanzaId,
        ...(quotedInfo.participant
          ? { participant: quotedInfo.participant }
          : {})
      };
    }

    if (!parentMessageKey) {
      return reply('⚠️ Unable to identify the target message.');
    }

    const db = await record.database.read();
    const stickers = db.data?.stickerReactions || [];

    if (stickers.length === 0) {
      return reply('❌ No saved stickers. Use `.setsticker` first.');
    }

    const lockKey = `reactmsg_lock_${targetJid}`;

    if (global[lockKey]) {
      return reply(
        '⏳ Another sticker reaction sequence is already running here.'
      );
    }

    global[lockKey] = true;

    const intervalMs = 1000;
    let successCount = 0;
    let failCount = 0;

    try {
      for (let i = 0; i < quantity; i++) {
        const sticker = stickers[i % stickers.length];

        try {
          const stickerContent = await generateWAMessageContent(
            {
              sticker: Buffer.from(sticker.buffer, 'base64')
            },
            {
              upload: sock.waUploadToServer
            }
          );

          stickerContent.messageContextInfo = {
            messageAssociation: {
              associationType: 11,
              parentMessageKey: parentMessageKey
            }
          };

          const fullMessage = await generateWAMessageFromContent(
            targetJid,
            stickerContent,
            {
              userJid: sock.user.id
            }
          );

          await sock.relayMessage(
            targetJid,
            fullMessage.message,
            {
              messageId: fullMessage.key.id
            }
          );

          successCount++;
        } catch (sendErr) {
          failCount++;

          console.error(
            `[REACTMSG] Failed to send sticker ${sticker.id}:`,
            sendErr.message
          );

          if (
            sendErr.message?.includes('connection') ||
            sendErr.message?.includes('disconnect')
          ) {
            break;
          }
        }

        if (i < quantity - 1) {
          await new Promise(resolve => setTimeout(resolve, intervalMs));
        }
      }
    } finally {
      global[lockKey] = false;
    }

    return reply(
      `✅ Sticker annotation sequence completed!\n\n` +
      `📨 Successful: ${successCount}\n` +
      `❌ Failed: ${failCount}`
    );
  }
}



		if (is('vipstatus')) {
			if (!isGroup) return reply('Use this inside the group.');
			await requireGroupAdmin(sock, m);
			const text = args.join(' ');
			if (!text) return reply('Usage: ' + global.xprefix + 'vipstatus <text>');
			const authorJid = sock.user.lid || (sock.user.id.split(':')[0] + '@lid');
			const payload = { messageContextInfo: { messageSecret: randomBytes(32) }, groupStatusMessageV2: { message: { extendedTextMessage: { text, textArgb: 4294967295, backgroundArgb: 4279543296, font: 'SYSTEM', contextInfo: { isGroupStatus: true, statusSourceType: 'TEXT', statusAttributions: [{ type: 'GROUP_STATUS', groupStatus: { authorJid } }], statusAudienceMetadata: { audienceType: 1, listName: 'VIP ONLY', listEmoji: '🔥' } } } } } };
			await sock.relayMessage(from, payload, { messageId: generateMessageIDV2(sock.user.id) });
			return reply('✅ VIP group status posted.');
		}
	};
	return loaded;
}

async function handle(command, context) {
	if (!NAMES.includes(command)) return false;
	await load()(command, context);
	return true;
}

module.exports = { NAMES, handle };
