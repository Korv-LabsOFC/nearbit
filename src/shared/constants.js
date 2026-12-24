function parsePort(value) {
	if (value === undefined || (typeof value === 'string' && value.trim() === '')) return 5050;
	const port = Number(value);
	return Number.isInteger(port) && port >= 0 && port <= 65535 ? port : 5050;
}

function parseHost(value) {
	if (typeof value !== 'string' || value.trim() === '') return '0.0.0.0';
	return value.trim();
}

const PORT = parsePort(process.env.PORT);
const HOST = parseHost(process.env.HOST);

const DEFAULT_ROOM = 'geral';
const LIMITS = Object.freeze({
	username: 24,
	message: 500,
	roomName: 24,
	roomCount: 32,
	payloadBytes: 16 * 1024,
	clients: 100,
	historyMessages: 50,
	eventsPerWindow: 60,
	messagesPerWindow: 60,
	rateWindowMs: 10_000
});

const MESSAGE_TYPES = Object.freeze({
	JOIN: 'join',
	MESSAGE: 'message',
	USER_LIST: 'user_list',
	TYPING: 'typing',
	PING: 'ping',
	PONG: 'pong',
	WELCOME: 'welcome',
	SYSTEM: 'system',
	ERROR: 'error'
});

module.exports = { DEFAULT_ROOM, HOST, LIMITS, MESSAGE_TYPES, PORT, parseHost, parsePort };
