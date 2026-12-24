const { WebSocketServer, WebSocket } = require('ws');
const { isIP } = require('node:net');
const { LIMITS, MESSAGE_TYPES } = require('../shared/constants');
const { createClientRegistry } = require('./clients');
const { parseClientMessage, serialize } = require('./protocol');

const HEARTBEAT_MS = 30_000;
const UNJOINED_CLIENT_TIMEOUT_MS = 30_000;
const MAX_BUFFERED_BYTES = 1024 * 1024;
const TRUSTED_PROXY_ADDRESSES = new Set((process.env.TRUSTED_PROXY_IPS || '')
	.split(',')
	.map((address) => address.trim().toLowerCase())
	.filter(Boolean));

function normalizeIpAddress(address) {
	if (typeof address !== 'string') return null;

	const normalizedAddress = address.trim().toLowerCase();
	const family = isIP(normalizedAddress);
	if (family === 4) return `ipv4:${normalizedAddress}`;
	if (family !== 6) return null;

	const canonicalAddress = new URL(`http://[${normalizedAddress}]/`).hostname.slice(1, -1);
	const mappedIPv4 = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/u.exec(canonicalAddress);
	if (mappedIPv4) {
		const high = Number.parseInt(mappedIPv4[1], 16);
		const low = Number.parseInt(mappedIPv4[2], 16);
		return `ipv4:${[high >> 8, high & 0xff, low >> 8, low & 0xff].join('.')}`;
	}

	return `ipv6:${canonicalAddress}`;
}

function getRequestProtocol(req, trustedProxyAddresses) {
	if (req.socket.encrypted) return 'https:';

	const remoteAddress = normalizeIpAddress(req.socket.remoteAddress);
	if (!remoteAddress || !trustedProxyAddresses.has(remoteAddress)) return 'http:';

	const forwardedProtocol = req.headers['x-forwarded-proto'];
	if (typeof forwardedProtocol !== 'string') return null;
	const normalizedProtocol = forwardedProtocol.trim().toLowerCase();
	if (normalizedProtocol === 'https') return 'https:';
	if (normalizedProtocol === 'http') return 'http:';
	return null;
}

function isAllowedOrigin(origin, req, trustedProxyAddresses) {
	if (origin === undefined) return true;

	try {
		const parsedOrigin = new URL(origin);
		return ['http:', 'https:'].includes(parsedOrigin.protocol)
			&& parsedOrigin.protocol === getRequestProtocol(req, trustedProxyAddresses)
			&& parsedOrigin.host.toLowerCase() === req.headers.host?.toLowerCase();
	} catch {
		return false;
	}
}

function attachWebSocketServer(server, {
	trustedProxyAddresses = TRUSTED_PROXY_ADDRESSES,
	unjoinedClientTimeoutMs = UNJOINED_CLIENT_TIMEOUT_MS
} = {}) {
	const normalizedTrustedProxyAddresses = new Set(
		Array.from(trustedProxyAddresses, normalizeIpAddress).filter(Boolean)
	);
	const registry = createClientRegistry();
	const websocketServer = new WebSocketServer({
		server,
		maxPayload: LIMITS.payloadBytes,
		verifyClient: ({ origin, req }, done) => {
			const allowed = isAllowedOrigin(origin, req, normalizedTrustedProxyAddresses);
			done(allowed, 403, 'WebSocket origin is not allowed.');
		}
	});
	const messageHistory = [];

	websocketServer.on('connection', (socket) => {
		if (registry.size >= LIMITS.clients) {
			socket.close(1013, 'Server is full');
			return;
		}
		const client = registry.addClient(socket, null);
		client.joinTimeout = setTimeout(() => {
			if (!client.username) socket.terminate();
		}, unjoinedClientTimeoutMs);
		client.joinTimeout.unref();
		client.isAlive = true;
		const now = Date.now();
		client.rateBuckets = {
			events: { windowStart: now, count: 0, rateLimitErrorSent: false },
			messages: { windowStart: now, count: 0, rateLimitErrorSent: false }
		};
		socket.on('pong', () => { client.isAlive = true; });
		socket.on('message', (raw) => handleMessage(registry, socket, raw, messageHistory));
		socket.on('close', () => handleDisconnect(registry, socket));
		socket.on('error', () => handleDisconnect(registry, socket));
	});

	const heartbeat = setInterval(() => {
		registry.forEachClient((client) => {
			if (!client.isAlive) {
				client.socket.terminate();
				return;
			}
			client.isAlive = false;
			client.socket.ping();
		});
	}, HEARTBEAT_MS);
	heartbeat.unref();
	websocketServer.on('close', () => clearInterval(heartbeat));

	return websocketServer;
}

function isRateLimited(client, bucketName) {
	const now = Date.now();
	const bucket = client.rateBuckets[bucketName];
	if (now - bucket.windowStart >= LIMITS.rateWindowMs) {
		bucket.windowStart = now;
		bucket.count = 0;
		bucket.rateLimitErrorSent = false;
	}
	bucket.count += 1;
	const limit = bucketName === 'messages' ? LIMITS.messagesPerWindow : LIMITS.eventsPerWindow;
	return bucket.count > limit;
}

function handleMessage(registry, socket, raw, messageHistory) {
	const client = registry.getClient(socket);
	if (!client) return;

	const result = parseClientMessage(raw);
	const bucketName = !result.error && result.value.type === MESSAGE_TYPES.MESSAGE ? 'messages' : 'events';
	if (isRateLimited(client, bucketName)) {
		const bucket = client.rateBuckets[bucketName];
		if (!bucket.rateLimitErrorSent) {
			bucket.rateLimitErrorSent = true;
			sendError(socket, 'Muitos eventos em pouco tempo. Aguarde um instante.');
		}
		return;
	}
	if (result.error) return sendError(socket, result.error);

	const payload = result.value;
	if (payload.type === MESSAGE_TYPES.JOIN) return joinClient(registry, socket, payload.username, messageHistory);
	if (!client.username) return sendError(socket, 'Entre com um nome antes de enviar eventos.');

	if (payload.type === MESSAGE_TYPES.MESSAGE) {
		const message = { sender: client.username, content: payload.content, timestamp: new Date().toISOString() };
		messageHistory.push(message);
		if (messageHistory.length > LIMITS.historyMessages) messageHistory.shift();
		broadcast(registry, MESSAGE_TYPES.MESSAGE, message);
	} else if (payload.type === MESSAGE_TYPES.TYPING) {
		broadcast(registry, MESSAGE_TYPES.TYPING, { sender: client.username, active: payload.active }, socket);
	} else if (payload.type === MESSAGE_TYPES.PING) {
		send(socket, MESSAGE_TYPES.PONG);
	}
}

function joinClient(registry, socket, username, messageHistory) {
	const client = registry.getClient(socket);
	if (!client || client.username) return sendError(socket, 'Esta conexão já entrou no servidor.');
	if (registry.isUsernameTaken(username)) return sendError(socket, 'Esse nome já está em uso. Escolha outro.');

	clearTimeout(client.joinTimeout);
	client.joinTimeout = undefined;
	client.username = username;
	send(socket, MESSAGE_TYPES.WELCOME, { username });
	for (const message of messageHistory) send(socket, MESSAGE_TYPES.MESSAGE, message);
	broadcast(registry, MESSAGE_TYPES.SYSTEM, { content: `${username} entrou na conversa.` });
	broadcastUserList(registry);
}

function handleDisconnect(registry, socket) {
	const client = registry.removeClient(socket);
	if (client) clearTimeout(client.joinTimeout);
	if (client && client.username) {
		broadcast(registry, MESSAGE_TYPES.SYSTEM, { content: `${client.username} saiu da conversa.` });
		broadcastUserList(registry);
	}
}

function broadcast(registry, type, data, excludedSocket = null) {
	// Only joined clients receive room traffic; merely connecting is not joining.
	registry.forEachClient((client) => {
		if (client.username && client.socket !== excludedSocket) send(client.socket, type, data);
	});
}

function broadcastUserList(registry) {
	broadcast(registry, MESSAGE_TYPES.USER_LIST, { users: registry.getUsernames() });
}

function send(socket, type, data) {
	if (socket.readyState !== WebSocket.OPEN) return;
	if (socket.bufferedAmount >= MAX_BUFFERED_BYTES) {
		socket.terminate();
		return;
	}
	socket.send(serialize(type, data));
}

function sendError(socket, message) {
	send(socket, MESSAGE_TYPES.ERROR, { message });
}

module.exports = { attachWebSocketServer };
