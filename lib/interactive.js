'use strict';
/*
 * Interactive WhatsApp messages: native buttons, expandable lists, carousels.
 *
 * Built on the OFFICIAL Baileys 7.2+ message types (`list`, `replyButtons`, `interactive`). Since 7.2 the library itself adds the
 * <biz> stanza WhatsApp requires and adapts the payload per device, which is what silently stopped the old hand-built messages
 * (viewOnce + interactiveMessage relayed without a <biz> node) from rendering. Nothing here touches relayMessage or proto.
 *
 * Rules this module follows:
 * - Every interactive send has a plain fallback. If the interactive send fails (validation, media fetch, server refusal) the caller's
 *   fallback runs, so a command never ends with no reply. Connection-level failures are NOT retried as text (the message may have
 *   been delivered), so a timeout can never produce a duplicate.
 * - After repeated interactive failures on one connection the module switches itself off for that connection and says so once.
 * - INTERACTIVE_MESSAGES=off turns everything interactive off (plain text and links only).
 * - WhatsApp Web shows either quick-reply buttons OR link buttons in one message, never both, so they are never mixed.
 */

const MAX_CONSECUTIVE_FAILURES = 3;
// HTTP-ish codes where trying the plain version is right. 408/428/440/503 (timeouts, closed connection, replaced) are deliberately absent.
const FALLBACK_STATUS = new Set([400, 403, 404, 405, 406, 415, 422, 479, 500, 501]);

const isOff = () => /^(0|off|false|no|disabled)$/i.test(String(process.env.INTERACTIVE_MESSAGES || 'on').trim());
const enabled = (sock) => !isOff() && !(sock && sock.__interactiveDisabled);

/** Truncates by characters (not UTF-16 units) so emoji and the bot's bold-serif letters are never cut in half. */
function clip(text, max) {
	const chars = Array.from(String(text == null ? '' : text));
	return chars.length <= max ? chars.join('') : chars.slice(0, Math.max(0, max - 1)).join('') + '\u2026';
}

const statusOf = (error) => {
	const n = Number(error && ((error.output && error.output.statusCode) || (error.data && error.data.statusCode) || error.statusCode));
	return Number.isInteger(n) && n > 0 ? n : undefined;
};

/**
 * Sends `content` interactively; on a send failure runs `fallback()` instead.
 * `label` only names the message kind in the log.
 */
async function send(sock, jid, content, options, fallback, label = 'message') {
	if (!enabled(sock)) return fallback();
	try {
		const result = await sock.sendMessage(jid, content, options);
		sock.__interactiveFailures = 0;
		return result;
	} catch (error) {
		const code = statusOf(error);
		if (code !== undefined && !FALLBACK_STATUS.has(code)) throw error;
		sock.__interactiveFailures = (sock.__interactiveFailures || 0) + 1;
		console.warn('[interactive] ' + label + ' could not be sent (' + (code || 'error') + ': ' + ((error && error.message) || error) + '). Sending the plain version instead.');
		if (sock.__interactiveFailures >= MAX_CONSECUTIVE_FAILURES && !sock.__interactiveDisabled) {
			sock.__interactiveDisabled = true;
			console.warn('[interactive] ' + MAX_CONSECUTIVE_FAILURES + ' interactive sends failed in a row. Interactive messages are switched off until the next reconnect (plain text is used).');
		}
		return fallback();
	}
}

// ------------------------------------------------------------------------------------------------------------------ builders
const isHttpUrl = (url) => typeof url === 'string' && url.length <= 2000 && /^https?:\/\/[^\s]+$/i.test(url);

/** Expandable list (one tap opens it). Single-select, shown by every client. Rows: { id, title, description? }. */
function listContent({ title, body, footer, buttonText = 'Open', sections }) {
	return {
		list: {
			title: title ? clip(title, 60) : undefined,
			body: clip(body, 1000),
			footer: footer ? clip(footer, 60) : undefined,
			buttonText: clip(buttonText, 20),
			sections: sections.map((s) => ({
				title: s.title ? clip(s.title, 24) : undefined,
				rows: s.rows.map((r) => ({ id: String(r.id), title: clip(r.title, 24), description: r.description ? clip(r.description, 72) : undefined })),
			})),
		},
	};
}

/** Up to 3 link buttons on a message with optional image/video header. Anything that is not a valid http(s) link is returned in `rest`. */
function splitLinkButtons(buttons) {
	const ok = []; const rest = [];
	for (const b of buttons || []) {
		if (b && isHttpUrl(b.url) && ok.length < 3) ok.push({ type: 'cta_url', text: clip(b.displayText || b.text || 'Open', 25), url: b.url });
		else if (b && b.url) rest.push(b);
	}
	return { ok, rest };
}

function linkButtonsContent({ body, footer, image, video, buttons }) {
	const header = video ? { video: Buffer.isBuffer(video) ? video : { url: video } } : image ? { image: Buffer.isBuffer(image) ? image : { url: image } } : undefined;
	return { interactive: { body: clip(body, 1000), footer: footer ? clip(footer, 60) : undefined, header, nativeFlow: { buttons } } };
}

/** Up to 10 quick-reply buttons ({ id, text }); tapping one sends `id` back to the bot as if the user had typed it. */
function replyButtonsContent({ body, footer, image, video, buttons }) {
	const header = video ? { video: Buffer.isBuffer(video) ? video : { url: video } } : image ? { image: Buffer.isBuffer(image) ? image : { url: image } } : undefined;
	return { replyButtons: { body: clip(body, 1000), footer: footer ? clip(footer, 60) : undefined, header, buttons: buttons.slice(0, 10).map((b) => ({ id: String(b.id), text: clip(b.text, 25) })) } };
}

/** Horizontally scrollable cards. Each card: { image, body, footer?, buttons:[{id,text}] }; images are mandatory (max 10 cards). */
function carouselContent({ body, footer, cards }) {
	return {
		interactive: {
			body: clip(body, 1000),
			footer: footer ? clip(footer, 60) : undefined,
			carousel: {
				cards: cards.slice(0, 10).map((c) => ({
					header: { image: Buffer.isBuffer(c.image) ? c.image : { url: c.image } },
					body: clip(c.body, 300),
					footer: c.footer ? clip(c.footer, 60) : undefined,
					buttons: c.buttons.slice(0, 3).map((b) => ({ type: 'quick_reply', id: String(b.id), text: clip(b.text, 25) })),
				})),
			},
		},
	};
}

/**
 * Old-style `buttons` / `templateButtons` content is silently sent as plain text by current Baileys. Convert it to the
 * supported interactive format so the buttons show. Anything without such buttons is returned unchanged.
 */
function fromLegacyButtons(content) {
	const legacy = content && (content.buttons || content.templateButtons);
	if (!Array.isArray(legacy) || !legacy.length || content.interactive || content.replyButtons) return content;
	const buttons = legacy.map((b) => {
		if (b.name) return { name: b.name, buttonParamsJson: typeof b.buttonParamsJson === 'string' ? b.buttonParamsJson : JSON.stringify(b.buttonParamsJson || {}) };
		if (b.urlButton) return { type: 'cta_url', text: clip(b.urlButton.displayText, 25), url: b.urlButton.url };
		if (b.callButton) return { type: 'cta_call', text: clip(b.callButton.displayText, 25), phoneNumber: b.callButton.phoneNumber };
		const quick = b.quickReplyButton || b;
		const id = quick.buttonId || quick.id;
		const text = (quick.buttonText && quick.buttonText.displayText) || quick.displayText || quick.text;
		return id && text ? { type: 'quick_reply', id: String(id), text: clip(text, 25) } : null;
	}).filter(Boolean).slice(0, 10);
	if (!buttons.length) return content;
	const { buttons: _b, templateButtons: _t, headerType: _h, viewOnce: _v, text, caption, footer, image, video, document: doc, mimetype, fileName, title, ...rest } = content;
	const header = image ? { image } : video ? { video } : doc ? { document: doc, mimetype, fileName } : title ? { title } : undefined;
	return { ...rest, interactive: { body: String(text || caption || ' '), footer: footer || undefined, header, nativeFlow: { buttons } } };
}

// ------------------------------------------------------------------------------------------------------------------ menu model
const ICONS = { DOWNLOAD: '\u{1F4E5}', GROUP: '\u{1F465}', 'SCRAPE / STALK': '\u{1F50E}', TOOLS: '\u{1F6E0}\uFE0F', CREATIVE: '\u{1F3A8}', AI: '\u{1F916}', MEDIA: '\u{1F39E}\uFE0F', FUN: '\u{1F389}', GAMES: '\u{1F3AE}', LEVEL: '\u{1F4C8}', UTILITY: '\u2699\uFE0F', USER: '\u{1F464}', OWNER: '\u{1F451}' };
const LIST_ROWS = 10; // total rows WhatsApp is happy with in one list message
const CATEGORIES_PER_PAGE = LIST_ROWS - 2; // leave room for "previous" and "next"
const COMMANDS_PER_PAGE = LIST_ROWS - 2;
const CARDS_PER_PAGE = 4; // + one navigation card

const slugOf = (title) => String(title).toLowerCase().replace(/\s+menu$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'menu';
const commandName = (entry) => String(entry).trim().split(/[\s<|(\[]/, 1)[0].toLowerCase();
const titleCase = (text) => String(text).toLowerCase().replace(/(^|[\s/])([a-z])/g, (_, a, b) => a + b.toUpperCase());

/** MENU_SECTIONS ([{ title, commands: ['tiktok <link>', ...] }]) -> categories with stable slugs. */
function buildModel(sections) {
	const used = new Set();
	return sections.filter((s) => s && s.commands && s.commands.length).map((s) => {
		let slug = slugOf(s.title); let n = 2;
		while (used.has(slug)) slug = slugOf(s.title) + '-' + n++;
		used.add(slug);
		const key = String(s.title).replace(/\s+MENU$/i, '').trim().toUpperCase();
		return {
			slug,
			title: s.title,
			label: titleCase(key),
			icon: ICONS[key] || '\u{1F4C1}',
			commands: s.commands.map((entry) => ({ name: commandName(entry), usage: String(entry).trim() })).filter((c) => c.name),
		};
	});
}

const pageOf = (items, page, size) => {
	const pages = Math.max(1, Math.ceil(items.length / size));
	const p = Math.min(Math.max(1, Number.parseInt(page, 10) || 1), pages);
	return { page: p, pages, items: items.slice((p - 1) * size, p * size) };
};

/** The main menu: categories as rows of one expandable list. */
function mainMenuList(model, { prefix, header, footer, buttonText = '\u{1F4C2} Open menu', page = 1 }) {
	const pg = pageOf(model, page, CATEGORIES_PER_PAGE);
	const rows = [];
	if (pg.page > 1) rows.push({ id: `${prefix}menu page ${pg.page - 1}`, title: '\u2B05\uFE0F Previous', description: `Categories, page ${pg.page - 1} of ${pg.pages}` });
	for (const c of pg.items) rows.push({ id: `${prefix}menu ${c.slug}`, title: `${c.icon} ${c.label}`, description: `${c.commands.length} command${c.commands.length === 1 ? '' : 's'}` });
	if (pg.page < pg.pages) rows.push({ id: `${prefix}menu page ${pg.page + 1}`, title: 'More \u27A1\uFE0F', description: `Categories, page ${pg.page + 1} of ${pg.pages}` });
	return listContent({
		body: header,
		footer,
		buttonText,
		sections: [{ title: pg.pages > 1 ? `Categories ${pg.page}/${pg.pages}` : 'Categories', rows }],
	});
}

/** One category: its commands (tapping a row runs it), with paging and a way back. Returns null for an unknown slug. */
function categoryList(model, slug, { prefix, footer, page = 1 }) {
	const cat = model.find((c) => c.slug === String(slug || '').toLowerCase());
	if (!cat) return null;
	const pg = pageOf(cat.commands, page, COMMANDS_PER_PAGE);
	const rows = [];
	if (pg.page > 1) rows.push({ id: `${prefix}menu ${cat.slug} ${pg.page - 1}`, title: '\u2B05\uFE0F Previous', description: `${cat.label}, page ${pg.page - 1} of ${pg.pages}` });
	for (const c of pg.items) rows.push({ id: `${prefix}${c.name}`, title: c.name, description: `${prefix}${c.usage}` });
	if (pg.page < pg.pages) rows.push({ id: `${prefix}menu ${cat.slug} ${pg.page + 1}`, title: 'More \u27A1\uFE0F', description: `${cat.label}, page ${pg.page + 1} of ${pg.pages}` });
	const hasBack = rows.length < LIST_ROWS;
	const sections = [{ title: `${cat.label}${pg.pages > 1 ? ` ${pg.page}/${pg.pages}` : ''}`, rows }];
	if (hasBack) sections.push({ title: 'Navigation', rows: [{ id: `${prefix}menu`, title: '\u{1F4DC} Main menu', description: 'Back to all categories' }] });
	return {
		cat,
		content: listContent({
			title: `${cat.icon} ${cat.label}`,
			body: `${cat.icon} *${cat.label}*\n${cat.commands.length} command${cat.commands.length === 1 ? '' : 's'}${pg.pages > 1 ? ` \u2022 page ${pg.page}/${pg.pages}` : ''}\n\nTap a command to run it. If it needs input (a link, a name), the bot replies with how to use it.`,
			footer,
			buttonText: 'Commands',
			sections,
		}),
	};
}

/** Category cards as a carousel page, plus one navigation card when there are more pages. Cards need an image. */
function menuCarousel(model, { prefix, image, header, footer, page = 1 }) {
	const pg = pageOf(model, page, CARDS_PER_PAGE);
	const cards = pg.items.map((c) => ({
		image,
		body: `${c.icon} ${c.label}\n${c.commands.length} commands\n\n` + c.commands.slice(0, 3).map((x) => `\u2022 ${prefix}${x.name}`).join('\n'),
		footer,
		buttons: [{ id: `${prefix}menu ${c.slug}`, text: 'Open' }],
	}));
	if (pg.pages > 1) {
		const next = pg.page < pg.pages;
		cards.push({ image, body: next ? `More categories\nPage ${pg.page + 1} of ${pg.pages}` : `Back to the start\nPage 1 of ${pg.pages}`, footer, buttons: [{ id: `${prefix}menu carousel ${next ? pg.page + 1 : 1}`, text: next ? 'More \u27A1\uFE0F' : '\u2B05\uFE0F Start' }] });
	}
	return carouselContent({ body: header, footer, cards });
}

/** Plain text for one category (used when interactive messages are off or fail). */
function categoryText(cat, prefix) {
	return `${cat.icon} *${cat.label}*\n\n` + cat.commands.map((c) => `\u2022 ${prefix}${c.usage}`).join('\n');
}

// ------------------------------------------------------------------------------------------------------------------ incoming taps
/**
 * Turns a tapped button / list row / carousel button into the command text it stands for.
 * Uses Baileys' own reader (guarded, handles every reply type and wrappers). Only ids that start with the bot prefix are
 * accepted, so a crafted reply can never inject arbitrary non-command text into the bot.
 */
function replyToCommand(message, prefix) {
	let baileys;
	try { baileys = require('@whiskeysockets/baileys'); } catch { return undefined; }
	if (typeof baileys.getInteractiveResponse !== 'function') return undefined;
	let reply;
	try { reply = baileys.getInteractiveResponse(message); } catch { return undefined; }
	const id = reply && typeof reply.id === 'string' ? reply.id.trim() : '';
	if (!id || id.length > 300 || !prefix || !id.startsWith(prefix)) return undefined;
	return id;
}

module.exports = {
	enabled, send, clip, statusOf, fromLegacyButtons,
	listContent, linkButtonsContent, replyButtonsContent, carouselContent, splitLinkButtons, isHttpUrl,
	buildModel, mainMenuList, categoryList, menuCarousel, categoryText, replyToCommand,
	LIST_ROWS,
};
