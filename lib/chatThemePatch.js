'use strict';
/*
 * Baileys does not label chat theme messages, so one line is added to the function(s) that pick a message's media type.
 * Baileys 7.2.1+ uses getEncMediaType for chats and groups; older builds use getMediaType, so both are handled.
 * start.js applies this before the bot loads Baileys, so no extra restart is needed.
 */
const fs = require('node:fs');
const path = require('node:path');

const DECLARATION_RE = /(?:const\s+get(?:Enc)?MediaType\s*=\s*\(\s*(\w+)[^)]*\)\s*=>\s*\{|function\s+get(?:Enc)?MediaType\s*\(\s*(\w+)[^)]*\)\s*\{)/g;

const addBranch = (source) => source.replace(DECLARATION_RE, (whole, a, b) => `${whole}\nif (${a || b}?.protocolMessage?.type === 34) { return 'chat_theme'; }`);

function patchChatTheme(root) {
	try {
		const base = root || path.dirname(require.resolve('@whiskeysockets/baileys'));
		const files = ['Socket/messages-send.js', 'Utils/messages.js', 'Utils/enc-media-type.js'].map((f) => path.join(base, f)).filter((f) => fs.existsSync(f));
		let present = false;
		let patched = false;
		for (const file of files) {
			const source = fs.readFileSync(file, 'utf8');
			if (source.includes("return 'chat_theme';")) { present = true; continue; }
			const next = addBranch(source);
			if (next !== source) { fs.writeFileSync(file, next); patched = true; }
		}
		// 'present' for both: this runs before Baileys is loaded, so a fresh patch is already in effect.
		return present || patched ? 'present' : 'failed: media type function not found';
	} catch (error) {
		return `failed: ${error.message}`;
	}
}

module.exports = { patchChatTheme };
