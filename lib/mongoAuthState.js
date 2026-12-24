const mongoose = require('mongoose');
const { initAuthCreds, BufferJSON, proto } = require('@whiskeysockets/baileys');

const authStateSchema = new mongoose.Schema({
	sessionId: { type: String, required: true },
	key: { type: String, required: true },
	value: { type: String, required: true },
});
authStateSchema.index({ sessionId: 1, key: 1 }, { unique: true });

const getModel = () => mongoose.models.AuthState || mongoose.model('AuthState', authStateSchema, 'authstates');

class SessionCorruptError extends Error {
	constructor(message) {
		super(message);
		this.name = 'SessionCorruptError';
		this.code = 'SESSION_CORRUPT';
	}
}

/**
 * Parses one stored value. Returns { ok, value }. Never throws: the reference Baileys file store also returns null for
 * unreadable entries, and a single bad record must not take every send/receive down with it.
 */
function parseStored(raw) {
	try {
		return { ok: true, value: JSON.parse(raw, BufferJSON.reviver) };
	} catch {
		return { ok: false, value: null };
	}
}

async function useMongoAuthState(mongoUri, sessionId, { logger = console } = {}) {
	if (mongoose.connection.readyState === 0) {
		// Many bots share one database: keep each one's connection pool small so none of them is refused a connection.
		await mongoose.connect(mongoUri, { maxPoolSize: 10, serverSelectionTimeoutMS: 15000 });
	}
	const Model = getModel();

	// Writes are applied in call order and can be awaited as a group. Credentials change constantly while linking and the
	// bot reconnects (or the dyno is stopped) within seconds; without this, the next start could read stale credentials.
	let chain = Promise.resolve();
	let writeFailures = 0;
	const enqueue = (task) => {
		const run = chain.then(task);
		chain = run.catch((error) => {
			writeFailures++;
			logger.error('Failed to save WhatsApp session data (it will be retried on the next update):', error.message || error);
		});
		return run.catch(() => {});
	};
	const flush = () => chain.then(() => undefined);

	let warnedUnreadable = 0;
	const parseDoc = (key, doc) => {
		if (!doc) return { found: false, value: null };
		const parsed = parseStored(doc.value);
		if (!parsed.ok) {
			if (warnedUnreadable++ < 3) logger.warn('Ignoring an unreadable stored session record (' + key.split('-')[0] + ').');
			return { found: true, value: null, unreadable: true };
		}
		return { found: true, value: parsed.value };
	};
	const readData = async (key) => parseDoc(key, await Model.findOne({ sessionId, key }).lean());
	// Group messages ask for hundreds of keys at once: fetch them with one query instead of one query per key.
	const readMany = async (keys) => {
		if (keys.length < 2 || typeof Model.find !== 'function') return Promise.all(keys.map(readData));
		const docs = await Model.find({ sessionId, key: { $in: keys } }).lean();
		const byKey = new Map(docs.map((doc) => [doc.key, doc]));
		return keys.map((key) => parseDoc(key, byKey.get(key)));
	};

	const writeData = (key, data) => {
		const value = JSON.stringify(data, BufferJSON.replacer);
		return Model.updateOne({ sessionId, key }, { $set: { value } }, { upsert: true });
	};
	const removeData = (key) => Model.deleteOne({ sessionId, key }).catch(() => {});

	const storedCreds = await readData('creds');
	if (storedCreds.found && storedCreds.unreadable) {
		// Do NOT quietly start from blank credentials: that would look like a brand-new login to WhatsApp.
		throw new SessionCorruptError('Saved session is unreadable (credentials record is damaged). Re-pair this server to create a fresh session.');
	}
	const creds = storedCreds.value || initAuthCreds();

	return {
		state: {
			creds,
			keys: {
				get: async (type, ids) => {
					const data = {};
					const found = await readMany(ids.map((id) => `${type}-${id}`));
					ids.forEach((id, index) => {
						let { value } = found[index];
						if (type === 'app-state-sync-key' && value) {
							value = proto.Message.AppStateSyncKeyData.fromObject(value);
						}
						data[id] = value;
					});
					return data;
				},
				set: async (data) => {
					const ops = [];
					for (const category in data) {
						for (const id in data[category]) {
							const value = data[category][id];
							const key = `${category}-${id}`;
							ops.push(value ? () => writeData(key, value) : () => removeData(key));
						}
					}
					await enqueue(() => Promise.all(ops.map((op) => op())));
				},
			},
		},
		saveCreds: () => enqueue(() => writeData('creds', creds)),
		flush,
		get writeFailures() { return writeFailures; },
	};
}

async function clearMongoAuthState(mongoUri, sessionId) {
	if (mongoose.connection.readyState === 0) {
		await mongoose.connect(mongoUri);
	}
	await getModel().deleteMany({ sessionId });
}

module.exports = { useMongoAuthState, clearMongoAuthState, SessionCorruptError, parseStored };
