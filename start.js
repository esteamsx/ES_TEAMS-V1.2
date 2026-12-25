const path = require('path');
const { spawn } = require('child_process');

const BASE_DELAY_MS = 3000;
const MAX_DELAY_MS = 2 * 60 * 1000;
const STABLE_AFTER_MS = 60 * 1000;
try { console.log('Chat theme support:', require('./lib/chatThemePatch').patchChatTheme()); } catch (error) { console.warn('Chat theme support:', error.message); }
let quickExits = 0;
let child = null;
let stopping = false;

// Heroku sends SIGTERM on every restart. Wait for the bot to save its WhatsApp session before this parent exits.
for (const signal of ['SIGTERM', 'SIGINT']) {
	process.once(signal, () => {
		stopping = true;
		if (!child) process.exit(0);
		child.once('exit', () => process.exit(0));
		child.kill(signal);
		setTimeout(() => process.exit(0), 10000).unref?.();
	});
}

function restartAfter(startedAt) {
	quickExits = Date.now() - startedAt < STABLE_AFTER_MS ? quickExits + 1 : 0;
	const delay = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.max(0, quickExits - 1));
	console.log('Restarting in ' + Math.round(delay / 1000) + 's...');
	setTimeout(start, delay);
}

function start() {
	const startedAt = Date.now();
	let restartRequested = false;
	const args = [path.join(__dirname, 'index.js'), ...process.argv.slice(2)];
	const p = spawn(process.argv[0], args, {
		stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
	}).on('message', data => {
		if (data == 'reset') {
			console.log('Restarting Bot...');
			restartRequested = true;
			p.kill();
			restartAfter(startedAt);
		}
	}).on('exit', (code, signal) => {
		console.error('Exited with code:', code);
		if (restartRequested || stopping) return;
		// A signal here means the process was killed (usually out of memory): start it again instead of leaving it dead.
		if (code == '.' || code == 1 || code == 0 || (code === null && signal)) restartAfter(startedAt);
	});
	child = p;
}
start();
