'use strict';
/*
 * Talks to the website on behalf of this bot's own owner only. OWNER_UID/OWNER_TOKEN are set once, at deploy time,
 * by the hosting service itself (bot-service/bots.js) -- nothing here lets the bot act as any other account.
 */
const axios = require('axios');

const SITE_ORIGIN = (process.env.SITE_ORIGIN || (global.deployUrl || 'https://esteamstv.devs.surf/deploy-bot').replace(/\/deploy-bot\/?$/, '')).replace(/\/+$/, '');
const OWNER_UID = process.env.OWNER_UID || '';
const OWNER_TOKEN = process.env.OWNER_TOKEN || '';

function configured() {
	return !!(OWNER_UID && OWNER_TOKEN);
}

async function call(path, body) {
	if (!configured()) {
		const error = new Error('This server was deployed before owner linking was added. Redeploy it to use .pair and .server.');
		error.code = 'NOT_CONFIGURED';
		throw error;
	}
	// A genuine network failure (no response at all -- DNS, timeout, connection refused) is the only case that
	// gets the generic "could not reach" message. Anything that actually reached the website and answered with
	// an error status surfaces that answer's real message, so a real cause is never hidden behind a fake one.
	let res;
	try {
		res = await axios.post(`${SITE_ORIGIN}/api/internal/bot-owner${path}`, { uid: OWNER_UID, token: OWNER_TOKEN, ...body }, { timeout: 20000, validateStatus: () => true });
	} catch (networkError) {
		throw new Error('Could not reach the website right now. Please try again shortly.');
	}
	if (res.status >= 400) throw new Error(res.data?.error || `Request failed (HTTP ${res.status}).`);
	return res.data;
}

const listServers = () => call('/servers', {}).then((d) => d.servers || []);
const pairServer = (id) => call(`/servers/${encodeURIComponent(id)}/pair`, {});
const serverAction = (id, action) => call(`/servers/${encodeURIComponent(id)}/${action}`, {});
const createServer = (planId) => call('/servers/create', { planId });
const listPlans = () => call('/plans', {}).then((d) => d.plans || []);
const updateServer = (id) => call(`/servers/${encodeURIComponent(id)}/update`, {});

module.exports = { configured, listServers, pairServer, serverAction, createServer, listPlans, updateServer };
