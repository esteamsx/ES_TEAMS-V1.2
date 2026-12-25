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
	try {
		const res = await axios.post(`${SITE_ORIGIN}/api/internal/bot-owner${path}`, { uid: OWNER_UID, token: OWNER_TOKEN, ...body }, { timeout: 20000, validateStatus: () => true });
		if (res.status >= 400) throw new Error(res.data?.error || `Request failed (HTTP ${res.status}).`);
		return res.data;
	} catch (error) {
		if (error.response) throw new Error(error.response.data?.error || 'Request failed.');
		throw new Error('Could not reach the website right now. Please try again shortly.');
	}
}

const listServers = () => call('/servers', {}).then((d) => d.servers || []);
const pairServer = (id) => call(`/servers/${encodeURIComponent(id)}/pair`, {});
const serverAction = (id, action) => call(`/servers/${encodeURIComponent(id)}/${action}`, {});
const createServer = (planId) => call('/servers/create', { planId });
const listPlans = () => call('/plans', {}).then((d) => d.plans || []);

module.exports = { configured, listServers, pairServer, serverAction, createServer, listPlans };
