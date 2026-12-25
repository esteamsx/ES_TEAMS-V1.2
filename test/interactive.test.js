const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const axios = require('axios');
const baileys = require('@whiskeysockets/baileys');
const ia = require('../lib/interactive');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const genOptions = { upload: async () => ({ mediaUrl: 'https://mmg.whatsapp.net/x', directPath: '/v/x', handle: 'h' }), logger: { info() {}, warn() {}, error() {}, debug() {}, trace() {}, child() { return this; } }, userJid: '2349000000000@s.whatsapp.net' };
const sansBold = (text) => String(text).replace(/[A-Za-z0-9]/g, (ch) => { const c = ch.codePointAt(0); if (c >= 65 && c <= 90) return String.fromCodePoint(c + 120211); if (c >= 97 && c <= 122) return String.fromCodePoint(c + 120205); return String.fromCodePoint(c + 120764); });
const topKey = (msg) => Object.keys(msg).filter((k) => k !== 'messageContextInfo')[0];

// The real merged menu: 135 commands in 13 categories.
const SIZES = [['DOWNLOAD MENU', 15], ['GROUP MENU', 24], ['SCRAPE / STALK MENU', 32], ['TOOLS MENU', 13], ['CREATIVE MENU', 4], ['AI MENU', 2], ['MEDIA MENU', 9], ['FUN MENU', 14], ['GAMES MENU', 6], ['LEVEL MENU', 5], ['UTILITY MENU', 5], ['USER MENU', 2], ['OWNER MENU', 4]];
const SECTIONS = SIZES.map(([title, n]) => ({ title, commands: Array.from({ length: n }, (_, i) => (i % 3 === 0 ? `cmd${title.split(' ')[0].toLowerCase()}x${i} <link>` : `cmd${title.split(' ')[0].toLowerCase()}x${i}`)) }));

// ------------------------------------------------------------------------------------------------ builders vs the real library
test('every builder produces a message the official Baileys 7.3 generator accepts, with the expected type', async () => {
	const model = ia.buildModel(SECTIONS);
	const cases = {
		listMessage: ia.mainMenuList(model, { prefix: '.', header: 'ES TEAMS V1.2', footer: 'f' }),
		'listMessage#cat': ia.categoryList(model, 'download', { prefix: '.', footer: 'f', page: 2 }).content,
		'interactiveMessage#links': ia.linkButtonsContent({ body: 'b', footer: 'f', image: PNG, buttons: ia.splitLinkButtons([{ displayText: 'Open', url: 'https://x.test/a' }]).ok }),
		'interactiveMessage#quick': ia.replyButtonsContent({ body: 'b', footer: 'f', buttons: [{ id: '.menu', text: 'Menu' }] }),
		'interactiveMessage#quickImage': ia.replyButtonsContent({ body: 'b', footer: 'f', image: PNG, buttons: [{ id: '.menu', text: 'Menu' }] }),
		'interactiveMessage#carousel': ia.menuCarousel(model, { prefix: '.', image: PNG, header: 'h', footer: 'f' }),
	};
	for (const [name, content] of Object.entries(cases)) {
		const msg = await baileys.generateWAMessageContent(content, genOptions);
		assert.equal(topKey(msg), name.split('#')[0], name);
	}
});

test('a list needs rows and quick replies/link buttons obey the platform limits', () => {
	assert.equal(ia.splitLinkButtons([1, 2, 3, 4, 5].map((i) => ({ displayText: 'L' + i, url: 'https://x.test/' + i }))).ok.length, 3);
	const { ok, rest } = ia.splitLinkButtons([{ displayText: 'bad', url: 'javascript:alert(1)' }, { displayText: 'long', url: 'https://x.test/' + 'a'.repeat(2100) }, { displayText: 'good', url: 'https://x.test/ok' }]);
	assert.deepEqual(ok.map((b) => b.text), ['good']);
	assert.equal(rest.length, 2, 'unusable links are kept for the text version, not silently dropped');
	assert.equal(ia.replyButtonsContent({ body: 'b', buttons: Array.from({ length: 14 }, (_, i) => ({ id: 'i' + i, text: 't' + i })) }).replyButtons.buttons.length, 10);
	assert.equal(ia.clip('\u{1D5D8}\u{1D5E6}'.repeat(20), 10).length >= 10, true);
	assert.equal(Array.from(ia.clip('\u{1F600}'.repeat(40), 24)).length, 24, 'emoji are never cut in half');
});

// ------------------------------------------------------------------------------------------------ menu structure
test('the 135-command menu is fully reachable through lists of at most 10 rows', () => {
	const model = ia.buildModel(SECTIONS);
	assert.equal(model.length, 13);
	assert.equal(new Set(model.map((c) => c.slug)).size, 13, 'slugs are unique');
	const reached = new Set(); const categoriesSeen = new Set();
	const rowsOf = (content) => content.list.sections.flatMap((s) => s.rows);
	const check = (content) => {
		const rows = rowsOf(content);
		assert.ok(rows.length >= 1 && rows.length <= ia.LIST_ROWS, 'rows: ' + rows.length);
		for (const r of rows) { assert.ok(Array.from(r.title).length <= 24, r.title); assert.ok(r.id.length <= 300); if (r.description) assert.ok(Array.from(r.description).length <= 72, r.description); }
		return rows;
	};
	for (let p = 1; ; p++) {
		const rows = check(ia.mainMenuList(model, { prefix: '.', header: 'H', footer: 'f', page: p }));
		for (const r of rows) { const m = r.id.match(/^\.menu ([a-z0-9-]+)$/); if (m && m[1] !== 'page') categoriesSeen.add(m[1]); }
		if (!rows.some((r) => /menu page \d+$/.test(r.id) && Number(r.id.split(' ').pop()) > p)) break;
	}
	assert.equal(categoriesSeen.size, 13, 'every category is reachable from the main menu');
	for (const cat of model) {
		for (let p = 1; ; p++) {
			const { content } = ia.categoryList(model, cat.slug, { prefix: '.', footer: 'f', page: p });
			const rows = check(content);
			for (const r of rows) if (/^\.cmd/.test(r.id)) reached.add(r.id);
			if (!rows.some((r) => r.id === `.menu ${cat.slug} ${p + 1}`)) break;
		}
	}
	const all = new Set(model.flatMap((c) => c.commands.map((x) => '.' + x.name)));
	assert.equal(all.size, 135);
	assert.deepEqual([...reached].sort(), [...all].sort(), 'every one of the 135 commands is selectable');
});

test('category lookups are exact: unknown slugs return null, pages are clamped, injection-looking input is inert', () => {
	const model = ia.buildModel(SECTIONS);
	assert.equal(ia.categoryList(model, 'nope', { prefix: '.', footer: '' }), null);
	assert.equal(ia.categoryList(model, '__proto__', { prefix: '.', footer: '' }), null);
	const high = ia.categoryList(model, 'group', { prefix: '.', footer: '', page: 999 }).content.list.sections[0].title;
	assert.match(high, /Group 3\/3/);
	assert.match(ia.categoryList(model, 'group', { prefix: '.', footer: '', page: 'abc' }).content.list.sections[0].title, /Group 1\/3/);
});

// ------------------------------------------------------------------------------------------------ taps -> commands
test('taps from lists, quick replies, native flows and carousel cards all become the command id; everything else is ignored', () => {
	const msgs = {
		list: { listResponseMessage: { title: 'x', singleSelectReply: { selectedRowId: '.menu group 2' } } },
		template: { templateButtonReplyMessage: { selectedId: '.ping', selectedDisplayText: 'Ping', selectedIndex: 0 } },
		nativeFlow: { interactiveResponseMessage: { body: { text: 'Open' }, nativeFlowResponseMessage: { name: 'quick_reply', paramsJson: JSON.stringify({ id: '.menu download', display_text: 'Open' }) } } },
		wrapped: { ephemeralMessage: { message: { listResponseMessage: { singleSelectReply: { selectedRowId: '.runtime' } } } } },
	};
	assert.equal(ia.replyToCommand(msgs.list, '.'), '.menu group 2');
	assert.equal(ia.replyToCommand(msgs.template, '.'), '.ping');
	assert.equal(ia.replyToCommand(msgs.nativeFlow, '.'), '.menu download');
	assert.equal(ia.replyToCommand(msgs.wrapped, '.'), '.runtime');
	assert.equal(ia.replyToCommand({ listResponseMessage: { singleSelectReply: { selectedRowId: 'just text' } } }, '.'), undefined, 'ids without the prefix are never treated as commands');
	assert.equal(ia.replyToCommand({ listResponseMessage: { singleSelectReply: { selectedRowId: '.' + 'a'.repeat(400) } } }, '.'), undefined, 'oversized ids are ignored');
	assert.equal(ia.replyToCommand({ interactiveResponseMessage: { nativeFlowResponseMessage: { name: 'x', paramsJson: '\u0012\u009d not json' } } }, '.'), undefined, 'a malformed reply neither throws nor runs anything');
	assert.equal(ia.replyToCommand({ conversation: '.ping' }, '.'), undefined, 'ordinary text is not a tap');
	assert.equal(ia.replyToCommand(undefined, '.'), undefined);
});

// ------------------------------------------------------------------------------------------------ the command module
let handler;
let captured;
const savedAxiosGet = axios.get;
test.before(() => {
	const stubs = {
		'moment-timezone': () => ({ tz: () => ({ format: (f) => `FMT(${f})` }) }),
		'./lib/function': { runtime: (s) => `RUNTIME(${Math.floor(s)})` },
		'./lib/exif': { imageToWebp: async (b) => b, videoToWebp: async (b) => b, addExif: async (b) => b },
		'./lib/channelBadge': { channelInfo: () => ({ contextInfo: { badge: true } }) },
	};
	const originalLoad = Module._load;
	stubs['./lib/esteamsCommands'] = (deps) => { captured = deps; return originalLoad.call(Module, require('path').join(__dirname, '..', 'lib', 'esteamsCommands'), module, false)(deps); };
	Module._load = function (request, parent, isMain) { return Object.prototype.hasOwnProperty.call(stubs, request) ? stubs[request] : originalLoad.apply(this, arguments); };
	Object.assign(global, { xprefix: '.', botImage: 'https://img.test/bot.jpg', wm: 'Es Teams Bot Inc.', ownername: 'ES TEAMS', wagc2: 'https://whatsapp.com/channel/0029VatAyCwFy72JdZXFPm29', db: { groups: {}, users: {}, settings: {} } });
	handler = require('../ES_TEAMS-V1.js');
	axios.get = async (url, ...rest) => (String(url).startsWith('https://img.test/') ? { data: PNG } : savedAxiosGet(url, ...rest));
});
test.after(() => { axios.get = savedAxiosGet; });

const boom = (statusCode, message = 'x') => Object.assign(new Error(message), { output: { statusCode } });
function makeSock(behaviour) {
	const sent = [];
	return {
		sent, user: { id: '999:1@s.whatsapp.net' },
		sendMessage: async (jid, content, options) => { sent.push({ jid, content, options }); if (behaviour) return behaviour(content, sent.length); return { key: { id: 'K' + sent.length } }; },
	};
}
async function run(sock, cmd, args = [], extra = {}) {
	const replies = [];
	const chat = '2349000000000@s.whatsapp.net';
	const m = { chat, sender: '111@s.whatsapp.net', body: `.${cmd} ${args.join(' ')}`.trim(), prefix: '.', command: cmd, args, text: args.join(' '), isGroup: false, fromMe: true, key: { id: 'MK', remoteJid: chat, fromMe: true }, isMedia: false, mime: '', quoted: null, mentionedJid: [], pushName: 'U', type: 'conversation', message: { conversation: 'x' }, msg: {}, reply: async (t) => { replies.push(t); return {}; }, ...extra };
	await handler(sock, m);
	return { m, replies, sent: sock.sent };
}
const kind = (content) => (content.react ? 'react' : content.list ? 'list' : content.replyButtons ? 'replyButtons' : content.interactive ? 'interactive' : content.image ? 'image' : content.video ? 'video' : 'text');
const shown = (sock) => sock.sent.filter((s) => kind(s.content) !== 'react');
const withEnv = async (env, fn) => { const old = {}; for (const [k, v] of Object.entries(env)) { old[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; } try { return await fn(); } finally { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } } };
const warnings = () => { const w = console.warn; const lines = []; console.warn = (...a) => lines.push(a.join(' ')); return { lines, restore: () => { console.warn = w; } }; };

test('.menu sends ONE expandable list: categories as rows, quoted to the request', async () => {
	const sock = makeSock();
	const { m } = await run(sock, 'menu');
	assert.deepEqual(shown(sock).map((s) => kind(s.content)), ['list'], 'one list, nothing else (reactions aside)');
	const list = sock.sent.find((s) => s.content.list).content.list;
	assert.match(list.body, /ES TEAMS|\u{1D5D8}/u);
	assert.match(list.body, /Commands : \d+/);
	assert.equal(list.buttonText.length > 0, true);
	assert.ok(list.sections[0].rows.some((r) => r.id === '.menu download'));
	assert.equal(sock.sent.find((s) => s.content.list).options.quoted, m);
});

test('.menu <category> shows that category; unknown categories explain and show the main list', async () => {
	let sock = makeSock();
	await run(sock, 'menu', ['download']);
	const rows = sock.sent.find((s) => s.content.list).content.list.sections.flatMap((s) => s.rows);
	assert.ok(rows.some((r) => r.id === '.play'), 'real commands are rows: ' + rows.map((r) => r.id).join(','));
	sock = makeSock();
	const out = await run(sock, 'menu', ['nonsense']);
	assert.match(out.replies.join(' '), /Unknown category/);
	assert.ok(sock.sent.some((s) => s.content.list));
});

test('.menu text and INTERACTIVE_MESSAGES=off give the full plain-text menu as before', async () => {
	let sock = makeSock();
	await run(sock, 'menu', ['text']);
	assert.deepEqual(shown(sock).map((s) => kind(s.content)), ['image']);
	assert.ok(shown(sock)[0].content.caption.includes(sansBold('DOWNLOAD MENU')));
	assert.ok(shown(sock)[0].content.caption.includes(sansBold('GROUP MENU')));
	assert.match(shown(sock)[0].content.caption, /Commands : 135/);
	await withEnv({ INTERACTIVE_MESSAGES: 'off' }, async () => {
		sock = makeSock();
		await run(sock, 'menu');
		assert.deepEqual(shown(sock).map((s) => kind(s.content)), ['image']);
		sock = makeSock();
		const out = await run(sock, 'menu', ['download']);
		assert.equal(shown(sock).length, 0);
		assert.match(out.replies.join('\n'), /Download/i, 'a category still works as text');
	});
});

test('.menu carousel sends category cards with one cached image; style can be made the default', async () => {
	let fetched = 0; const g = axios.get; axios.get = async (u, ...r) => { fetched++; return g(u, ...r); };
	try {
		let sock = makeSock();
		await run(sock, 'menu', ['carousel']);
		const msg = sock.sent.find((s) => s.content.interactive && s.content.interactive.carousel).content.interactive;
		assert.equal(msg.carousel.cards.length, 5, '4 categories + a navigation card');
		assert.ok(msg.carousel.cards.every((c) => c.buttons.length === 1 && c.header.image));
		assert.ok(fetched <= 1, 'the banner is downloaded once, not once per card');
		await withEnv({ MENU_STYLE: 'carousel' }, async () => { sock = makeSock(); await run(sock, 'menu'); assert.ok(sock.sent.some((s) => s.content.interactive && s.content.interactive.carousel)); });
	} finally { axios.get = g; }
});

test('if the interactive message is refused, the plain menu is sent instead (no silent failure, no duplicates)', async () => {
	const w = warnings();
	try {
		const sock = makeSock((content) => { if (content.list) throw boom(405, 'not allowed'); return { key: { id: 'ok' } }; });
		await run(sock, 'menu');
		assert.deepEqual(shown(sock).map((s) => kind(s.content)), ['list', 'image'], 'one failed attempt, one fallback');
		assert.ok(shown(sock)[1].content.caption.includes(sansBold('DOWNLOAD MENU')));
		assert.match(w.lines.join('\n'), /\[interactive\] menu list could not be sent \(405/);
	} finally { w.restore(); }
});

test('a timeout or closed connection is NOT retried as text (the interactive message may already be delivered)', async () => {
	for (const code of [408, 428, 440]) {
		const sock = makeSock((content) => { if (content.react) return {}; throw boom(code, 'Timed Out'); });
		const out = await run(sock, 'menu');
		assert.deepEqual(shown(sock).map((s) => kind(s.content)), ['list'], `status ${code}: exactly one send, so no duplicate menu`);
		assert.match(out.replies.join(' '), /Timed Out/, 'the failure is reported to the user, not swallowed');
	}
});

test('three interactive failures in a row switch interactive off for that connection, with one clear log line', async () => {
	const w = warnings();
	try {
		const sock = makeSock((content) => { if (content.list || content.replyButtons || content.interactive) throw boom(400, 'bad'); return {}; });
		for (let i = 0; i < 4; i++) await run(sock, 'menu');
		const interactiveAttempts = shown(sock).filter((s) => s.content.list).length;
		assert.equal(interactiveAttempts, 3, 'stops trying after 3');
		assert.equal(sock.__interactiveDisabled, true);
		assert.equal(w.lines.filter((l) => /switched off/.test(l)).length, 1);
	} finally { w.restore(); }
});

test('.ping and .runtime offer quick-reply buttons that run commands', async () => {
	const sock = makeSock();
	await run(sock, 'ping');
	const qr = sock.sent.find((s) => s.content.replyButtons).content.replyButtons;
	assert.deepEqual(qr.buttons.map((b) => b.id), ['.menu', '.runtime']);
	assert.equal(qr.header.image.url, 'https://img.test/bot.jpg');
	const s2 = makeSock();
	await run(s2, 'runtime');
	assert.deepEqual(s2.sent.find((s) => s.content.replyButtons).content.replyButtons.buttons.map((b) => b.id), ['.menu', '.ping']);
});

const brand = (sock, opts) => captured.sendBrandedReply(sock, { chat: '2349000000000@s.whatsapp.net', sender: '111@s.whatsapp.net', key: { id: 'Q' } }, { image: 'https://img.test/a.jpg', body: 'Song\nArtist', ...opts });

test('links become tappable buttons on the media message: the command\'s own links first, then the channel button', async () => {
	const sock = makeSock();
	await brand(sock, { extraButtons: [{ displayText: 'Download Now', url: 'https://dl.test/file.mp3' }] });
	assert.equal(sock.sent.length, 1);
	const c = sock.sent[0].content.interactive;
	assert.deepEqual(c.nativeFlow.buttons.map((b) => [b.type, b.text, b.url]), [['cta_url', 'Download Now', 'https://dl.test/file.mp3'], ['cta_url', 'WhatsApp Channel', global.wagc2]]);
	assert.deepEqual(c.header, { image: { url: 'https://img.test/a.jpg' } });
	assert.equal(c.body, 'Song\nArtist');
	assert.equal(c.footer, 'Es Teams Bot Inc.');
	assert.ok(sock.sent[0].options.quoted, 'still a reply to the request');
	const real = await baileys.generateWAMessageContent({ ...sock.sent[0].content, interactive: { ...c, header: { image: PNG } } }, genOptions);
	assert.equal(topKey(real), 'interactiveMessage');
});

test('more than 3 links: three buttons, the rest stay visible as text; unusable links are text, never dropped', async () => {
	const sock = makeSock();
	await brand(sock, { extraButtons: [1, 2, 3, 4].map((i) => ({ displayText: 'L' + i, url: 'https://x.test/' + i })).concat([{ displayText: 'Weird', url: 'ftp://x.test/w' }]) });
	const c = sock.sent[0].content.interactive;
	assert.deepEqual(c.nativeFlow.buttons.map((b) => b.text), ['L1', 'L2', 'L3'], 'no channel button when the 3 slots are taken');
	assert.match(c.body, /L4: https:\/\/x\.test\/4/);
	assert.match(c.body, /Weird: ftp:\/\/x\.test\/w/);
});

test('links and quick replies are never mixed in one message (WhatsApp Web refuses that)', async () => {
	const sock = makeSock();
	await brand(sock, { extraButtons: [{ displayText: 'Open', url: 'https://x.test/o' }], quickReplies: [{ id: '.menu', text: 'Menu' }] });
	assert.equal(sock.sent.length, 1);
	assert.ok(sock.sent[0].content.interactive.nativeFlow);
	assert.equal(sock.sent[0].content.replyButtons, undefined);
});

test('plain behaviour is preserved when buttons are not possible: off, too long, failing, or nothing to show', async () => {
	const links = [{ displayText: 'Open', url: 'https://x.test/o' }];
	const plainShape = (sock) => { assert.equal(sock.sent.length >= 1, true); const c = sock.sent.at(-1).content; assert.equal(c.image.url, 'https://img.test/a.jpg'); assert.match(c.caption, /\u{1F517} Open: https:\/\/x\.test\/o/u); assert.equal(c.contextInfo.badge, true); };
	await withEnv({ INTERACTIVE_MESSAGES: 'off' }, async () => { const s = makeSock(); await brand(s, { extraButtons: links }); assert.equal(s.sent.length, 1); plainShape(s); });
	let sock = makeSock(); await brand(sock, { extraButtons: links, body: 'x'.repeat(1200) }); assert.equal(sock.sent.length, 1); assert.ok(sock.sent[0].content.image, 'over-long captions keep the original media message');
	const w = warnings();
	try { sock = makeSock((c) => { if (c.interactive) throw boom(400, 'bad'); return {}; }); await brand(sock, { extraButtons: links }); assert.equal(sock.sent.length, 2); plainShape(sock); } finally { w.restore(); }
	sock = makeSock(); await brand(sock, {}); assert.equal(sock.sent.length, 1); assert.ok(sock.sent[0].content.image, 'no buttons wanted: untouched media reply');
});

test('a timeout while sending buttons is not turned into a second (duplicate) message', async () => {
	const sock = makeSock(() => { throw boom(408, 'Timed Out'); });
	await assert.rejects(() => brand(sock, { extraButtons: [{ displayText: 'Open', url: 'https://x.test/o' }] }), /Timed Out/);
	assert.equal(sock.sent.length, 1);
});
