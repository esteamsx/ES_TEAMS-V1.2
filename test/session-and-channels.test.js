const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBot, closeEvent, DisconnectReason } = require('./helpers/fakeBaileysHarness');
const channels = require('../lib/newsletter');

const PHONE = '2349037524605';
const SEC = 1000, MIN = 60 * SEC;
const bots = [];
const boot = async (o) => { const b = await loadBot(o); bots.push(b); return b; };
test.afterEach(() => { while (bots.length) bots.pop().restore(); });

// ---------------------------------------------------------------- Issue 1: binary body inside JSON.parse
const path = require('path');
const realMex = () => require(path.join(path.dirname(require.resolve('@whiskeysockets/baileys')), 'Socket', 'mex.js'));
const binaryBody = Buffer.concat([Buffer.from([0x12, 0x9d, 0x01]), Buffer.from('1203633365421032710@newsletter')]);
const answering = (content) => async () => ({ tag: 'iq', attrs: {}, content: [{ tag: 'result', attrs: {}, content }] });

test('the library really does throw the reported SyntaxError on a binary answer (reproduction of the log line)', async () => {
	const lib = require('@whiskeysockets/baileys');
	await assert.rejects(
		() => realMex().executeWMexQuery({}, lib.QueryIds.METADATA, lib.XWAPaths.xwa2_newsletter_metadata, answering(binaryBody), () => 'T'),
		(e) => e instanceof SyntaxError && /Unexpected token .*1203633.* is not valid JSON/s.test(e.message)
	);
});

test('a binary WhatsApp answer becomes a clear error, never a raw SyntaxError and never a fake success', async () => {
	const lib = require('@whiskeysockets/baileys');
	let sent = 0;
	const call = () => { sent++; return realMex().executeWMexQuery({}, lib.QueryIds.METADATA, lib.XWAPaths.xwa2_newsletter_metadata, answering(binaryBody), () => 'T'); };
	const sock = { newsletterMetadata: call, newsletterFollow: call };
	const warn = console.warn; const warnings = []; console.warn = (...a) => warnings.push(a.join(' '));
	try {
		await assert.rejects(() => channels.newsletterMetadata(sock, 'invite', 'CODE'), (e) => {
			assert.equal(e.name, 'ChannelOperationError');
			assert.equal(e.code, 'non_json');
			assert.doesNotMatch(e.message, /JSON|Unexpected token/);
			assert.match(e.message, /NOT performed/);
			return true;
		});
		await assert.rejects(() => channels.newsletterFollow(sock, '1@newsletter'), /paused for this connection/, 'no second request is sent after an unreadable answer');
	} finally { console.warn = warn; }
	assert.equal(sent, 1);
	assert.match(warnings.join('\n'), /\[channels\].*non-JSON/s, 'the library message (with the first bytes) is kept in the log for diagnosis');
});

test('normal channel answers pass straight through, and library errors that are not format problems are not rewritten', async () => {
	const lib = require('@whiskeysockets/baileys');
	const ok = Buffer.from(JSON.stringify({ data: { [lib.XWAPaths.xwa2_newsletter_metadata]: { id: '123@newsletter', name: 'X' } } }));
	const sock = { newsletterMetadata: () => realMex().executeWMexQuery({}, lib.QueryIds.METADATA, lib.XWAPaths.xwa2_newsletter_metadata, answering(ok), () => 'T') };
	assert.equal((await channels.newsletterMetadata(sock, 'invite', 'C')).id, '123@newsletter');
	const boom = { newsletterFollow: async () => { throw Object.assign(new Error('rate-overlimit'), { output: { statusCode: 429 } }); } };
	await assert.rejects(() => channels.newsletterFollow(boom, 'x'), /rate-overlimit/);
	assert.equal(boom.__channelOpsBlocked, undefined, 'only an unreadable answer pauses channel actions');
	await assert.rejects(() => channels.newsletterMetadata({}, 'invite', 'C'), /does not support/);
});

test('post-connect channel tasks survive a binary answer: one request, one clear log line, nothing marked as followed', async () => {
	const bot = await boot({ registered: true, mexMode: 'binary' });
	await bot.last.emit('connection.update', { connection: 'open' });
	await bot.advance(5 * MIN);
	const all = bot.allLogs();
	assert.doesNotMatch(bot.logs.error.join('\n'), /not valid JSON|Unexpected token/, 'user-facing error lines never show the raw SyntaxError');
	assert.match(bot.logs.warn.join('\n'), /\[channels\].*not valid JSON/s, 'one diagnostic line keeps the library message (it holds the first bytes)');
	assert.match(all, /Post-connect task failed \(badge-channel\).*NOT performed/);
	assert.match(all, /Skipping channel follow|Failed to follow channel/);
	assert.equal(bot.last.count('newsletterFollow'), 0, 'must not follow anything it could not read the answer for');
	assert.equal(global.channelJid, undefined, 'the badge channel is not invented');
	assert.equal(bot.last.count('newsletterMetadata'), 1, 'WhatsApp is not asked again after an unreadable answer');
});

test('with a normal JSON answer the channel flow still works end to end', async () => {
	const bot = await boot({ registered: true });
	await bot.last.emit('connection.update', { connection: 'open' });
	await bot.advance(5 * MIN);
	assert.equal(global.channelJid, '0029VaoYmHz9MF98STZg4w1h@newsletter');
	assert.equal(bot.last.count('newsletterFollow'), 2);
	assert.doesNotMatch(bot.allLogs(), /Post-connect task failed/);
});

// ---------------------------------------------------------------- Issue 2: identity and session lifecycle
test('the SAME device identity is used before and after linking (no Windows -> Android switch)', async () => {
	const bot = await boot({ env: { PHONE_NUMBER: PHONE } });
	const first = bot.last.options.browser;
	bot.setRegistered(true);
	await bot.last.emit('connection.update', closeEvent(DisconnectReason.restartRequired));
	await bot.advance(2 * SEC);
	assert.equal(bot.sockets.length, 2);
	assert.deepEqual(bot.last.options.browser, first);
	assert.equal(first[1], 'Firefox');
});

test('Android identity is opt-in and then applies to pairing AND login alike', async () => {
	const bot = await boot({ env: { PHONE_NUMBER: PHONE, WA_BROWSER_PROFILE: 'android' } });
	const first = bot.last.options.browser;
	bot.setRegistered(true);
	await bot.last.emit('connection.update', closeEvent(DisconnectReason.restartRequired));
	await bot.advance(2 * SEC);
	assert.deepEqual(bot.last.options.browser, first);
	assert.equal(first[1], 'Android');
});

test('each server uses its own session key; older deployments keep their phone-number key', async () => {
	process.env.MONGODB_URI_BACKUP = '';
	let bot = await boot({ env: { MONGODB_URI: 'mongodb://x/y', PHONE_NUMBER: PHONE, SESSION_ID: 'srv_abc-123' }, registered: true });
	assert.equal(bot.authCalls[0][1], 'srv_abc-123');
	bot.restore(); bots.pop();
	bot = await boot({ env: { MONGODB_URI: 'mongodb://x/y', PHONE_NUMBER: PHONE }, registered: true });
	assert.equal(bot.authCalls[0][1], PHONE, 'legacy sessions are not orphaned');
	bot.restore(); bots.pop();
	bot = await boot({ env: { MONGODB_URI: 'mongodb://x/y', PHONE_NUMBER: PHONE, SESSION_ID: '../../evil key' }, registered: true });
	assert.match(bot.authCalls[0][1], /^[A-Za-z0-9_-]+$/, 'the id is sanitised');
});

test('a logged-out session is saved-then-cleared once, and nothing reconnects or runs post-connect tasks afterwards', async () => {
	const bot = await boot({ registered: true, env: { MONGODB_URI: 'mongodb://x/y', PHONE_NUMBER: PHONE, SESSION_ID: 'srv1' } });
	await bot.last.emit('connection.update', { connection: 'open' });
	await bot.last.emit('connection.update', closeEvent(DisconnectReason.loggedOut));
	await bot.advance(3 * 60 * MIN);
	assert.equal(bot.sockets.length, 1, 'no automatic login retry after an explicit logout');
	assert.ok(bot.flushCount >= 1, 'pending credential writes are flushed before clearing');
	assert.deepEqual(bot.removed.filter((r) => r[0] === 'mongo').map((r) => r[2]), ['srv1'], 'only THIS server session is cleared');
	assert.match(bot.allLogs(), /logged out from WhatsApp/);
	assert.equal(bot.last.count('sendMessage'), 0, 'the delayed connected-message task is not run on a dead session');
});

test('a plain (non-Boom) error is not mistaken for a bad session and never wipes credentials', async () => {
	const bot = await boot({ registered: true, env: { MONGODB_URI: 'mongodb://x/y', PHONE_NUMBER: PHONE } });
	for (let i = 0; i < 8; i++) {
		await bot.last.emit('connection.update', { connection: 'close', lastDisconnect: { error: new Error('socket hang up') } });
		await bot.advance(6 * MIN);
	}
	assert.equal(bot.removed.length, 0);
	assert.ok(bot.sockets.length > 5, 'it keeps reconnecting with back-off');
});

test('SIGTERM (every Heroku restart) flushes the session before exiting and stops reconnecting', async () => {
	const bot = await boot({ registered: true, env: { MONGODB_URI: 'mongodb://x/y', PHONE_NUMBER: PHONE } });
	await bot.last.emit('connection.update', { connection: 'open' });
	const before = bot.flushCount;
	assert.equal(typeof bot.signalHandlers.SIGTERM, 'function');
	await bot.signalHandlers.SIGTERM();
	await bot.advance(0);
	assert.ok(bot.flushCount > before);
	assert.deepEqual(bot.exits, [0]);
	assert.ok(bot.last.listenersRemoved && bot.last.ended);
});

// ---------------------------------------------------------------- Issue 1 root cause: client version must match the library
test('the client version is the library bundled one by default; the bot no longer asks GitHub for a newer one', async () => {
	const bot = await boot({ registered: true });
	assert.equal('version' in bot.last.options, false, 'no version option: Baileys uses the version that matches its own code');
	assert.doesNotMatch(require('fs').readFileSync(require('path').join(__dirname, '..', 'index.js'), 'utf8').replace(/\/\/.*$/gm, ''), /await fetchLatestBaileysVersion\(/);
});

test('WA_WEB_VERSION is an explicit, validated override', async () => {
	let bot = await boot({ registered: true, env: { WA_WEB_VERSION: '2,3000,1060042243' } });
	assert.deepEqual(bot.last.options.version, [2, 3000, 1060042243]);
	bot.restore(); bots.pop();
	bot = await boot({ registered: true, env: { WA_WEB_VERSION: '2.3000.1060042243' } });
	assert.deepEqual(bot.last.options.version, [2, 3000, 1060042243], 'dotted form accepted');
	bot.restore(); bots.pop();
	bot = await boot({ registered: true, env: { WA_WEB_VERSION: 'latest' } });
	assert.equal('version' in bot.last.options, false, 'garbage is ignored, not passed to WhatsApp');
	assert.match(bot.allLogs(), /Ignoring WA_WEB_VERSION=latest/);
});
