'use strict';
/*
 * The Signal library under Baileys prints whole session objects (ratchet keys, chain keys, registration ids) to the console
 * whenever it rotates or closes a session. That leaks private key material into the host logs, floods them so the lines the
 * dashboard needs ("Connected to :") are pushed out, and costs CPU on a small dyno. This drops those dumps.
 */
const SESSION_DUMP_RE = /^(Closing session|Closing open session|Closing stale open session|Opening session|Removing old closed session|Session already (closed|open)|Migrating session|V1 session storage migration)/;
const DECRYPT_NOISE_RE = /^(Failed to decrypt message with any known session|Session error:|Decrypted message with closed session)/;
const NOTICE_EVERY_MS = 60 * 1000;

function quietSignalLogs(target = console, now = Date.now) {
	if (target.__signalLogsQuieted) return;
	let lastNotice = 0;
	for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
		const original = target[method];
		if (typeof original !== 'function') continue;
		target[method] = function (first, ...rest) {
			if (typeof first === 'string') {
				if (SESSION_DUMP_RE.test(first)) return;
				if (DECRYPT_NOISE_RE.test(first)) {
					if (now() - lastNotice < NOTICE_EVERY_MS) return;
					lastNotice = now();
					return original.call(this, '[signal] One message could not be decrypted yet. WhatsApp re-sends it automatically.');
				}
			}
			return original.call(this, first, ...rest);
		};
	}
	target.__signalLogsQuieted = true;
}

module.exports = { quietSignalLogs };
