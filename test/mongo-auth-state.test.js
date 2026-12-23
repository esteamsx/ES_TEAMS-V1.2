const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

function fakeMongoose(store, { slowMs = 0 } = {}) {
	const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
	const Model = {
		findOne: ({ sessionId, key }) => ({ lean: async () => store.get(sessionId + '|' + key) || null }),
		updateOne: async ({ sessionId, key }, { $set }) => { if (slowMs) await sleep(slowMs); store.set(sessionId + '|' + key, { sessionId, key, value: $set.value }); },
		deleteOne: async ({ sessionId, key }) => { store.delete(sessionId + '|' + key); },
		deleteMany: async ({ sessionId }) => { for (const k of [...store.keys()]) if (k.startsWith(sessionId + '|')) store.delete(k); },
	};
	function Schema() { this.index = () => {}; }
	return { Schema, connection: { readyState: 1 }, connect: async () => {}, models: { AuthState: Model }, model: () => Model };
}

function load(store, opts) {
	const real = Module._load;
	Module._load = function (request, ...rest) { return request === 'mongoose' ? fakeMongoose(store, opts) : real.call(this, request, ...rest); };
	try {
		delete require.cache[require.resolve('../lib/mongoAuthState')];
		return require('../lib/mongoAuthState');
	} finally { Module._load = real; }
}
const quiet = { warn() {}, error() {}, log() {} };

test('credentials and keys survive a restart (round trip through the store, Buffers intact)', async () => {
	const store = new Map();
	const m = load(store);
	const a = await m.useMongoAuthState('x', 'srv1', { logger: quiet });
	a.state.creds.registered = true;
	await a.saveCreds();
	await a.state.keys.set({ 'pre-key': { 7: { private: Buffer.from('aa', 'hex'), public: Buffer.from('bb', 'hex') } } });
	const b = await m.useMongoAuthState('x', 'srv1', { logger: quiet });
	assert.equal(b.state.creds.registered, true);
	const got = await b.state.keys.get('pre-key', ['7']);
	assert.ok(Buffer.isBuffer(got['7'].private) && got['7'].private.toString('hex') === 'aa');
});

test('sessions are isolated per server id', async () => {
	const store = new Map();
	const m = load(store);
	const a = await m.useMongoAuthState('x', 'srvA', { logger: quiet });
	const b = await m.useMongoAuthState('x', 'srvB', { logger: quiet });
	a.state.creds.registered = true; await a.saveCreds();
	const b2 = await m.useMongoAuthState('x', 'srvB', { logger: quiet });
	assert.notEqual(b2.state.creds.registered, true);
	await m.clearMongoAuthState('x', 'srvA');
	assert.ok([...store.keys()].every((k) => !k.startsWith('srvA|')));
	assert.ok(b.state.creds);
});

test('an unreadable key record is ignored (null) instead of throwing into every send/receive', async () => {
	const store = new Map();
	const m = load(store);
	store.set('s|session-1', { sessionId: 's', key: 'session-1', value: '\u0012\u009d\u00011203633-not-json' });
	const a = await m.useMongoAuthState('x', 's', { logger: quiet });
	const got = await a.state.keys.get('session', ['1']);
	assert.equal(got['1'], null);
});

test('damaged CREDENTIALS are never silently replaced by a blank login', async () => {
	const store = new Map();
	const m = load(store);
	store.set('s|creds', { sessionId: 's', key: 'creds', value: '\u0012\u009d\u0001garbage' });
	await assert.rejects(() => m.useMongoAuthState('x', 's', { logger: quiet }), (e) => e.code === 'SESSION_CORRUPT' && e instanceof m.SessionCorruptError);
});

test('writes are applied in order and flush() waits for every pending one', async () => {
	const store = new Map();
	const m = load(store, { slowMs: 15 });
	const a = await m.useMongoAuthState('x', 's', { logger: quiet });
	a.state.creds.registered = false; a.saveCreds();
	a.state.creds.registered = true; a.saveCreds();
	a.state.keys.set({ 'pre-key': { 1: { private: Buffer.alloc(1), public: Buffer.alloc(1) } } });
	assert.equal(store.size, 0, 'nothing has landed yet');
	await a.flush();
	assert.equal(JSON.parse(store.get('s|creds').value).registered, true, 'the newest credentials win');
	assert.ok(store.has('s|pre-key-1'));
});

test('a failing write is logged and does not wedge later writes', async () => {
	const store = new Map();
	const m = load(store);
	const errors = [];
	const a = await m.useMongoAuthState('x', 's', { logger: { ...quiet, error: (...x) => errors.push(x.join(' ')) } });
	const Model = require.cache && null; // keep linter quiet
	let fail = true;
	const origSet = store.set.bind(store);
	store.set = (k, v) => { if (fail) { fail = false; throw new Error('mongo down'); } return origSet(k, v); };
	await a.saveCreds();
	await a.saveCreds();
	await a.flush();
	assert.equal(errors.length, 1);
	assert.ok(store.has('s|creds'));
	assert.equal(a.writeFailures, 1);
});
