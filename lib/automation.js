'use strict';
// The automatic features: anti-delete, anti view once, auto status react and anti-call. Each does nothing while OFF.
const { inspectMediaMessage, downloadQuotedMedia } = require('./viewOnceMedia');

const STATUS_EMOJIS = ['❤️', '🔥', '😍', '👏', '😂', '💯', '🙌', '✨', '😎', '🎉', '👍', '🤩'];
const KEEP_MESSAGES = 1000;
const GROUP_META_TTL_MS = 5 * 60 * 1000;
const groupMetaCache = new Map();
const kept = new Map(); // messages that can still be shown if deleted (in memory, only while anti-delete is ON)
let mediaQueue = Promise.resolve();

const meOf = (sock) => sock.decodeJid(sock.user.id);
const settingsOf = (sock) => global.db?.settings?.[meOf(sock)] || {};
const numberOf = (jid) => String(jid || '').split('@')[0].split(':')[0];
const senderOf = (key) => key.participantAlt || key.participant || key.remoteJidAlt || key.remoteJid;
/*
 * Group Status is a real, officially supported Baileys 7.3.0 feature (see WhiskeySockets/Baileys PR #3032,
 * "feat(messages): send and receive group statuses"): sendMessage(groupJid, content, { groupStatus: true })
 * posts one, wrapped in groupStatusMessageV2 with contextInfo.isGroupStatus on the content -- and the same PR
 * documents that a group status can also be deleted. WhatsApp's own servers decide whether a delete-for-everyone
 * is honored: a member's revoke of someone else's post is refused unless the revoking account is itself a group
 * admin (confirmed by Baileys' own admin-revoke handling and multiple independent implementations of it) -- so
 * this can only ever work in groups where the bot itself holds admin, and WhatsApp enforces that, not this code.
 * This never assumes an attempted revoke succeeded; it only reports what WhatsApp actually acknowledges.
 */
async function groupMetadataCached(sock, jid) {
	const cached = groupMetaCache.get(jid);
	if (cached && Date.now() - cached.time < GROUP_META_TTL_MS) return cached.data;
	const data = await sock.groupMetadata(jid);
	groupMetaCache.set(jid, { data, time: Date.now() });
	return data;
}
const identitiesOf = (sock) => [sock.user?.id, sock.user?.lid, sock.user?.phoneNumber, sock.authState?.creds?.me?.id, sock.authState?.creds?.me?.lid, sock.authState?.creds?.me?.phoneNumber].filter(Boolean);
const matchesIdentity = (participant, ids) => ids.includes(participant.id) || ids.includes(participant.lid) || ids.includes(participant.phoneNumber);
function participantIsAdmin(metadata, ids) {
	const found = metadata.participants.find((p) => matchesIdentity(p, ids));
	return !!found && (found.admin === 'admin' || found.admin === 'superadmin');
}

async function onGroupStatus(sock, msg) {
	const jid = msg.key.remoteJid;
	const metadata = await groupMetadataCached(sock, jid);
	if (participantIsAdmin(metadata, [msg.key.participant, msg.key.participantAlt, senderOf(msg.key)].filter(Boolean))) return; // admins are unaffected
	if (!participantIsAdmin(metadata, identitiesOf(sock))) {
		// Cannot be enforced here: WhatsApp only honors a delete-for-everyone from an admin, and the bot is not one.
		console.warn('[antigcstatus] A non-admin posted a group status in ' + jid + ', but the bot is not an admin there, so it cannot be removed.');
		return;
	}
	try {
		await sock.sendMessage(jid, { delete: { ...msg.key, participant: msg.key.participant || senderOf(msg.key) } }, { groupStatus: true });
	} catch (error) {
		console.warn('[antigcstatus] WhatsApp refused to remove a non-admin group status in ' + jid + ':', error.message);
	}
}

const textOf = (message) => {
	const m = message?.ephemeralMessage?.message || message || {};
	return m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || m.documentMessage?.caption || '';
};

async function onDelete(sock, msg, revoke) {
	const original = kept.get(revoke.key?.id);
	if (!original || msg.key.fromMe) return;
	kept.delete(revoke.key.id);
	const me = meOf(sock);
	const who = senderOf(original.key);
	const where = original.key.remoteJid.endsWith('@g.us') ? 'a group (' + numberOf(original.key.remoteJid) + ')' : 'your private chat';
	const text = textOf(original.message);
	await sock.sendMessage(me, { text: '🗑️ *Deleted message*\n👤 @' + numberOf(who) + (original.pushName ? ' (' + original.pushName + ')' : '') + '\n💬 From: ' + where + (text ? '\n\n' + text : ''), mentions: [who] });
	const plain = original.message.conversation || original.message.extendedTextMessage;
	if (!plain) await sock.sendMessage(me, { forward: { key: original.key, message: original.message } });
}

async function onViewOnce(sock, msg, baileys) {
	const found = inspectMediaMessage(msg.message);
	if (!found.viewOnce || !found.media) return;
	const buffer = await downloadQuotedMedia({ sock, rawMessage: msg.message, quoteKey: msg.key, downloadMediaMessage: baileys.downloadMediaMessage, downloadContentFromMessage: baileys.downloadContentFromMessage });
	const me = meOf(sock);
	const caption = '🔓 View Once saved\n👤 Sender: ' + numberOf(senderOf(msg.key)) + (found.media.caption ? '\n📝 ' + String(found.media.caption).slice(0, 1024) : '');
	if (found.kind === 'audio') {
		await sock.sendMessage(me, { audio: buffer, mimetype: found.media.mimetype || 'audio/ogg; codecs=opus', ptt: !!found.media.ptt });
		await sock.sendMessage(me, { text: caption });
	} else {
		await sock.sendMessage(me, { [found.kind]: buffer, caption, mimetype: found.media.mimetype });
	}
}

async function onStatus(sock, msg, delayMs) {
	const author = msg.key.participant || msg.key.participantAlt;
	if (!author || msg.message.protocolMessage || msg.message.reactionMessage) return;
	await new Promise((resolve) => setTimeout(resolve, delayMs));
	if (!settingsOf(sock).autostatusreact) return;
	await sock.readMessages([msg.key]);
	const text = STATUS_EMOJIS[Math.floor(Math.random() * STATUS_EMOJIS.length)];
	await sock.sendMessage('status@broadcast', { react: { text, key: msg.key } }, { statusJidList: [author, meOf(sock)] });
}

async function handleUpsert(sock, upsert, { baileys, statusDelayMs } = {}) {
	if (upsert.type !== 'notify') return;
	for (const msg of upsert.messages || []) {
		try {
			const jid = msg.key?.remoteJid;
			if (!msg.message || !jid || jid.endsWith('@newsletter')) continue;
			const settings = settingsOf(sock);
			if (msg.message.groupStatusMessageV2 && jid.endsWith('@g.us') && !msg.key.fromMe && (global.db.groups?.[jid] || {}).antigcstatus) {
				onGroupStatus(sock, msg).catch((e) => console.warn('[antigcstatus]', e.message));
				continue;
			}
			if (jid === 'status@broadcast') {
				if (settings.autostatusreact && !msg.key.fromMe) onStatus(sock, msg, statusDelayMs ?? 2000 + Math.random() * 4000).catch((e) => console.warn('[autostatusreact]', e.message));
				continue;
			}
			const protocol = msg.message.protocolMessage;
			if (!settings.antidelete) kept.clear();
			else if (protocol) {
				if (protocol.type === 0 || protocol.type === 'REVOKE') await onDelete(sock, msg, protocol);
			} else if (!msg.key.fromMe && !inspectMediaMessage(msg.message).viewOnce) {
				kept.set(msg.key.id, { key: msg.key, message: msg.message, pushName: msg.pushName });
				if (kept.size > KEEP_MESSAGES) kept.delete(kept.keys().next().value);
			}
			if (settings.antiviewonce && !msg.key.fromMe) {
				// One download at a time: the media helper refuses parallel downloads.
				mediaQueue = mediaQueue.then(() => onViewOnce(sock, msg, baileys || require('@whiskeysockets/baileys'))).catch((e) => console.warn('[antiviewonce]', e.message));
			}
		} catch (error) {
			console.warn('[automation]', error.message);
		}
	}
	await mediaQueue;
}

async function handleCalls(sock, calls) {
	if (!settingsOf(sock).anticall) return;
	for (const call of calls) {
		if (call.status !== 'offer') continue;
		try {
			await sock.rejectCall(call.id, call.from);
			if (!call.isGroup) await sock.sendMessage(call.from, { text: '📵 Sorry, I don’t accept ' + (call.isVideo ? 'video' : 'voice') + ' calls on WhatsApp. Please send a message instead.' });
		} catch (error) {
			console.warn('[anticall]', error.message);
		}
	}
}

module.exports = { handleUpsert, handleCalls, STATUS_EMOJIS };
