// End to end through src/message.js: a tapped button/list row/carousel button reaches the command handler exactly once, as the command it stands for.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const { proto, jidNormalizedUser } = require('@whiskeysockets/baileys');

const BOT = '2349000000000@s.whatsapp.net';
const USER = '2348111111111@s.whatsapp.net';
let MessagesUpsert; const seen = []; const emitted = [];

test.before(() => {
	const originalLoad = Module._load;
	Module._load = function (request, parent, isMain) {
		if (request === '../ES_TEAMS-V1') return async (sock, m) => { seen.push({ body: m.body, text: m.text, command: m.command, args: [...m.args], prefix: m.prefix, interactiveReply: m.interactiveReply === true }); };
		return originalLoad.apply(this, arguments);
	};
	Object.assign(global, { xprefix: '.', db: { groups: {}, users: {}, settings: { [BOT]: { antiswview: false } } }, wagc: '', botname: 'b', ownername: 'o' });
	const fs = require('fs'); const realWatch = fs.watchFile; fs.watchFile = () => {}; // the hot-reload watchers would keep the test process alive
	try { ({ MessagesUpsert } = require('../src/message.js')); } finally { fs.watchFile = realWatch; }
});
test.beforeEach(() => { seen.length = 0; emitted.length = 0; });

const sock = () => ({ user: { id: '2349000000000:1@s.whatsapp.net' }, public: true, decodeJid: (j) => jidNormalizedUser(j), ev: { emit: (...a) => emitted.push(a) }, sendMessage: async () => ({}), groupMetadata: async () => ({}), getFile: async () => ({}), updateMediaMessage: async () => ({}), waUploadToServer: async () => ({}) });
// Messages arrive from Baileys decoded from bytes, so nested messages are protobuf instances. Build them the same way.
const decoded = (obj) => proto.WebMessageInfo.decode(proto.WebMessageInfo.encode(proto.WebMessageInfo.fromObject(obj)).finish());
const incoming = (message, id = 'AAA1') => ({ type: 'notify', messages: [decoded({ key: { remoteJid: USER, fromMe: false, id: 'ID' + id + 'x'.repeat(8) }, message, messageTimestamp: Math.floor(Date.now() / 1000), pushName: 'U' })] });
const quotedBotMenu = { stanzaId: 'MENUMSG', participant: BOT, quotedMessage: { conversation: 'menu' } };

async function tap(message) { await MessagesUpsert(sock(), incoming(message), { messages: {}, contacts: {} }); }

test('a list row tap runs the command it stands for, once', async () => {
	await tap({ listResponseMessage: { title: 'Download', listType: 1, singleSelectReply: { selectedRowId: '.menu download' }, contextInfo: quotedBotMenu } });
	assert.equal(seen.length, 1);
	assert.deepEqual({ body: seen[0].body, command: seen[0].command, args: seen[0].args, prefix: seen[0].prefix, text: seen[0].text }, { body: '.menu download', command: 'menu', args: ['download'], prefix: '.', text: '.menu download' });
	assert.equal(seen[0].interactiveReply, true);
	assert.equal(emitted.filter((e) => e[0] === 'messages.upsert').length, 0, 'no synthetic duplicate');
});

test('a quick-reply (template) tap and a carousel card tap work the same way', async () => {
	await tap({ templateButtonReplyMessage: { selectedId: '.ping', selectedDisplayText: 'Ping', selectedIndex: 0, contextInfo: quotedBotMenu } });
	assert.equal(seen.length, 1);
	assert.equal(seen[0].command, 'ping');
	await tap({ interactiveResponseMessage: { body: { text: 'Open' }, nativeFlowResponseMessage: { name: 'quick_reply', paramsJson: JSON.stringify({ id: '.menu scrape-stalk 2', display_text: 'Open' }) }, contextInfo: quotedBotMenu } });
	assert.equal(seen.length, 2);
	assert.deepEqual([seen[1].command, seen[1].args], ['menu', ['scrape-stalk', '2']]);
});

test('a native-flow tap quoting the bot is handled once: the legacy re-emit path no longer duplicates it', async () => {
	await tap({ interactiveResponseMessage: { body: { text: 'Ping' }, nativeFlowResponseMessage: { name: 'quick_reply', paramsJson: JSON.stringify({ id: '.ping' }) }, contextInfo: quotedBotMenu } });
	assert.equal(seen.length, 1, 'one execution');
	assert.equal(emitted.filter((e) => e[0] === 'messages.upsert').length, 0);
});

test('a tap whose id is not a bot command is ignored; typed commands and plain text are unchanged', async () => {
	await tap({ listResponseMessage: { title: 'x', singleSelectReply: { selectedRowId: 'hello there' }, contextInfo: quotedBotMenu } });
	assert.equal(seen[0].interactiveReply, false);
	assert.equal(seen[0].prefix, '', 'no prefix, so the command handler ignores it (it only runs when m.prefix equals the bot prefix)');
	seen.length = 0;
	await tap({ conversation: '.runtime now' });
	assert.deepEqual([seen[0].command, seen[0].args, seen[0].interactiveReply], ['runtime', ['now'], false]);
	seen.length = 0;
	await tap({ interactiveResponseMessage: { nativeFlowResponseMessage: { name: 'x', paramsJson: '\u0012\u009d garbage' }, contextInfo: quotedBotMenu } });
	assert.equal(seen.length, 1, 'a malformed reply is still delivered once and never throws');
});
