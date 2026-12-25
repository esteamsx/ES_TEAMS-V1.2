'use strict';
/*
 * Heroku wipes the disk on every restart, so the ON/OFF choices kept in global.db would be lost. This mirrors the bot and
 * group settings into the same MongoDB that holds the session, and writes only when something actually changed.
 */
let Model = null;
let sessionId = '';
let lastSaved = '';
let loaded = false;

const snapshot = () => JSON.stringify({ settings: global.db?.settings || {}, groups: global.db?.groups || {} });

function defaultModel() {
	const mongoose = require('mongoose');
	return mongoose.models.BotSettings || mongoose.model('BotSettings', new mongoose.Schema({ sessionId: { type: String, unique: true }, data: String }));
}

async function load(id, model) {
	if (loaded || !global.db) return false;
	try {
		Model = model || defaultModel();
		sessionId = id;
		const doc = await Model.findOne({ sessionId }).lean();
		const saved = doc?.data ? JSON.parse(doc.data) : {};
		for (const part of ['settings', 'groups']) {
			global.db[part] = global.db[part] || {};
			for (const [jid, value] of Object.entries(saved[part] || {})) global.db[part][jid] = { ...global.db[part][jid], ...value };
		}
		lastSaved = doc?.data || '';
		const stickers = await Model.findOne({ sessionId: sessionId + ':stickers' }).lean();
		if (stickers?.data) global.db.stickerReactions = JSON.parse(stickers.data);
		loaded = true;
		return true;
	} catch (error) {
		// Not marked as loaded, so nothing is written over the stored settings. The next reconnect tries again.
		console.warn('[settings] Could not load saved settings:', error.message);
		return false;
	}
}

async function save() {
	if (!loaded) return false;
	const data = snapshot();
	if (data === lastSaved) return false;
	try {
		await Model.updateOne({ sessionId }, { $set: { data } }, { upsert: true });
		lastSaved = data;
		return true;
	} catch (error) {
		console.warn('[settings] Could not save settings:', error.message);
		return false;
	}
}

// Saved stickers are large, so they have their own record, written only when a sticker command changes them.
async function saveStickers() {
	if (!loaded) return false;
	try {
		await Model.updateOne({ sessionId: sessionId + ':stickers' }, { $set: { data: JSON.stringify(global.db.stickerReactions || []) } }, { upsert: true });
		return true;
	} catch (error) {
		console.warn('[settings] Could not save stickers:', error.message);
		return false;
	}
}

module.exports = { load, save, saveStickers };
