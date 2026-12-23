'use strict';
/*
 * WhatsApp Channel (newsletter) operations: thin wrapper over the Baileys functions.
 *
 * BACKGROUND
 * Baileys implements every channel call through `executeWMexQuery`, which runs an unguarded
 * `JSON.parse(child.content.toString())` on WhatsApp's answer. When WhatsApp answers in a binary (protobuf-framed) body that throws
 *   SyntaxError: Unexpected token '\x12', "\x12\xNN\x011203633"... is not valid JSON
 * (the "1203633..." is the channel id inside the bytes). That is what the bot logged as
 * "Post-connect task failed" / "Failed to follow channel".
 *
 * ROOT CAUSE FIXED ELSEWHERE: the bot used to advertise a WhatsApp Web client version newer than the Baileys code it ran
 * (fetchLatestBaileysVersion() vs rc14) and WhatsApp answers per client version. index.js now runs Baileys 7.3.0 with the client
 * version bundled with it, so code and advertised version agree.
 *
 * WHAT THIS FILE STILL DOES
 * - calls the library's own functions (no re-implemented protocol that could drift from the library),
 * - turns an unreadable answer into one clear error instead of a raw SyntaxError,
 * - pauses channel actions for the rest of that connection after an unreadable answer (retrying only adds traffic to the account),
 * - never reports success for something that did not happen.
 */

class ChannelOperationError extends Error {
	constructor(message, code, extra = {}) {
		super(message);
		this.name = 'ChannelOperationError';
		this.code = code;
		Object.assign(this, extra);
	}
}

const UNREADABLE_PATTERN = /not valid JSON|Unexpected token|Unexpected end of JSON|Unexpected non-whitespace/i;
const isUnreadableAnswer = (error) => error instanceof SyntaxError || UNREADABLE_PATTERN.test(String((error && error.message) || ''));

async function guarded(sock, label, call) {
	if (sock.__channelOpsBlocked) throw new ChannelOperationError(sock.__channelOpsBlocked, 'blocked');
	if (typeof call !== 'function') throw new ChannelOperationError('This Baileys build does not support that channel action.', 'unsupported_library');
	try {
		return await call();
	} catch (error) {
		if (error instanceof ChannelOperationError) throw error;
		if (isUnreadableAnswer(error)) {
			// Keep the library's own message in the log: it contains the first bytes of the answer, which identify the real format.
			console.warn('[channels] WhatsApp answered ' + label + ' in an unreadable (non-JSON) format: ' + (error.message || error));
			sock.__channelOpsBlocked = 'Channel actions are paused for this connection because WhatsApp answers them in an unsupported format.';
			throw new ChannelOperationError('WhatsApp answered the channel request in a format this bot cannot read, so the action was NOT performed.', 'non_json', { cause: error });
		}
		throw error;
	}
}

async function newsletterMetadata(sock, type, key) {
	const meta = await guarded(sock, 'newsletterMetadata', typeof sock.newsletterMetadata === 'function' ? () => sock.newsletterMetadata(type, key) : null);
	if (!meta || typeof meta.id !== 'string') throw new ChannelOperationError('That channel could not be found.', 'not_found');
	return meta;
}

async function newsletterFollow(sock, jid) {
	return guarded(sock, 'newsletterFollow', typeof sock.newsletterFollow === 'function' ? () => sock.newsletterFollow(jid) : null);
}

/** Short human text for logs and replies; never claims success. */
function describeChannelError(error) {
	if (error instanceof ChannelOperationError) return error.message;
	const msg = String((error && error.message) || error || 'Unknown error');
	if (UNREADABLE_PATTERN.test(msg)) return 'WhatsApp answered in a format this bot cannot read, so the action was NOT performed.';
	return msg;
}

module.exports = { ChannelOperationError, newsletterMetadata, newsletterFollow, describeChannelError };
