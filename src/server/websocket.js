const { WebSocketServer, WebSocket } = require('ws');
const { isIP } = require('node:net');
const { performance } = require('node:perf_hooks');
const { DEFAULT_ROOM, LIMITS, MESSAGE_TYPES } = require('../shared/constants');
const { createClientRegistry } = require('./clients');
const { parseClientMessage, serialize } = require('./protocol');

const HEARTBEAT_MS = 30_000;
const UNJOINED_CLIENT_TIMEOUT_MS = 30_000;
const MAX_BUFFERED_BYTES = 1024 * 1024;
const EMPTY_CONTROL_PAYLOAD = Buffer.alloc(0);
const DEFAULT_ROOM_KEY = normalizeRoomKey(DEFAULT_ROOM);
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
	unjoinedClientTimeoutMs = UNJOINED_CLIENT_TIMEOUT_MS,
	heartbeatIntervalMs = HEARTBEAT_MS
} = {}) {
	const normalizedTrustedProxyAddresses = new Set(
		Array.from(trustedProxyAddresses, normalizeIpAddress).filter(Boolean)
	);
	const registry = createClientRegistry();
		const websocketServer = new WebSocketServer({
			server,
			maxPayload: LIMITS.payloadBytes,
			perMessageDeflate: false,
			autoPong: false,
			verifyClient: ({ origin, req }, done) => {
				const allowed = isAllowedOrigin(origin, req, normalizedTrustedProxyAddresses);
				done(allowed, 403, 'WebSocket origin is not allowed.');
		}
	});
	const rooms = new Map([[DEFAULT_ROOM_KEY, { key: DEFAULT_ROOM_KEY, name: DEFAULT_ROOM, messages: [] }]]);

	websocketServer.on('connection', (socket) => {
		if (registry.size >= LIMITS.clients) {
			// Rejected peers may ignore the close frame and otherwise linger until ws times out.
			socket.terminate();
			return;
		}
		const client = registry.addClient(socket, null);
		client.joinTimeout = setTimeout(() => {
			if (!client.username) socket.terminate();
		}, unjoinedClientTimeoutMs);
		client.joinTimeout.unref();
		client.isAlive = true;
		const now = performance.now();
		client.rateBuckets = {
			events: { windowStart: now, count: 0, rateLimitErrorSent: false },
			messages: { windowStart: now, count: 0, rateLimitErrorSent: false }
		};
		socket.on('ping', (payload) => sendControlFrame(socket, 'pong', payload));
		socket.on('pong', () => { client.isAlive = true; });
		socket.on('message', (raw) => handleMessage(registry, socket, raw, rooms));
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
				sendControlFrame(client.socket, 'ping');
			});
		}, heartbeatIntervalMs);
	heartbeat.unref();
	websocketServer.on('close', () => clearInterval(heartbeat));

	return websocketServer;
}

function isRateLimited(client, bucketName) {
	const now = performance.now();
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

function normalizeRoomKey(roomName) {
	return roomName.normalize('NFC').toLowerCase().replace(/\u03c2/gu, '\u03c3');
}

function touchRoom(rooms, room) {
	rooms.delete(room.key);
	rooms.set(room.key, room);
}

function getOrCreateRoom(registry, rooms, roomName) {
	const key = normalizeRoomKey(roomName);
	const existingRoom = rooms.get(key);
	if (existingRoom) {
		touchRoom(rooms, existingRoom);
		return existingRoom;
	}

	if (rooms.size >= LIMITS.roomCount) {
		const inactiveRoom = [...rooms.values()].find((room) =>
			room.key !== DEFAULT_ROOM_KEY && !registry.hasClientsInRoom(room.key)
		);
		if (!inactiveRoom) return null;
		rooms.delete(inactiveRoom.key);
	}

	const room = { key, name: roomName, messages: [] };
	rooms.set(key, room);
	return room;
}

function handleMessage(registry, socket, raw, rooms) {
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
	if (payload.type === MESSAGE_TYPES.JOIN) {
		return joinClient(registry, socket, payload.username, payload.room ?? DEFAULT_ROOM, rooms);
	}
	if (payload.type === MESSAGE_TYPES.PING) return send(socket, MESSAGE_TYPES.PONG);
	if (!client.username || !client.room || !registry.isClientInRoom(socket, client.room)) {
		return sendError(socket, 'Entre em uma sala antes de enviar eventos.');
	}
	const room = rooms.get(client.room);
	if (!room) return sendError(socket, 'A sala desta conexão não está disponível. Entre novamente.');
	touchRoom(rooms, room);

	if (payload.type === MESSAGE_TYPES.MESSAGE) {
		const message = { sender: client.username, content: payload.content, timestamp: new Date().toISOString() };
		room.messages.push(message);
		if (room.messages.length > LIMITS.historyMessages) room.messages.shift();
		broadcast(registry, room.key, MESSAGE_TYPES.MESSAGE, message);
	} else if (payload.type === MESSAGE_TYPES.TYPING) {
		broadcast(registry, room.key, MESSAGE_TYPES.TYPING, { sender: client.username, active: payload.active }, socket);
	}
}

function joinClient(registry, socket, username, roomName, rooms) {
	const client = registry.getClient(socket);
	if (!client || client.username) return sendError(socket, 'Esta conexão já entrou no servidor.');
	if (registry.isUsernameTaken(username)) return sendError(socket, 'Esse nome já está em uso. Escolha outro.');
	const room = getOrCreateRoom(registry, rooms, roomName);
	if (!room) return sendError(socket, 'O limite de salas ativas foi atingido. Tente novamente mais tarde.');

	clearTimeout(client.joinTimeout);
	client.joinTimeout = undefined;
	client.username = username;
	client.room = room.key;
	send(socket, MESSAGE_TYPES.WELCOME, { username, room: room.name });
	for (const message of room.messages) send(socket, MESSAGE_TYPES.MESSAGE, message);
	broadcast(registry, room.key, MESSAGE_TYPES.SYSTEM, { content: `${username} entrou na conversa.` });
	broadcastUserList(registry, room.key);
}

function handleDisconnect(registry, socket) {
	const client = registry.removeClient(socket);
	if (client) clearTimeout(client.joinTimeout);
	if (client && client.username && client.room) {
		broadcast(registry, client.room, MESSAGE_TYPES.SYSTEM, { content: `${client.username} saiu da conversa.` });
		broadcastUserList(registry, client.room);
	}
}

function broadcast(registry, room, type, data, excludedSocket = null) {
	// A socket receives room traffic only while the registry confirms membership in that room.
	registry.forEachClient((client) => {
		if (client.socket !== excludedSocket && registry.isClientInRoom(client.socket, room)) {
			send(client.socket, type, data);
		}
	});
}

function broadcastUserList(registry, room) {
	broadcast(registry, room, MESSAGE_TYPES.USER_LIST, { users: registry.getUsernames(room) });
}

// With compression disabled, bufferedAmount is queued socket bytes plus Sender bytes still pending.
function getServerFrameByteLength(message) {
	const payloadBytes = Buffer.byteLength(message, 'utf8');
	const headerBytes = payloadBytes < 126 ? 2 : payloadBytes < 65_536 ? 4 : 10;
	return payloadBytes + headerBytes;
}

function getServerControlFrameByteLength(payload = EMPTY_CONTROL_PAYLOAD) {
	const payloadBytes = Buffer.isBuffer(payload) ? payload.length : Buffer.byteLength(payload, 'utf8');
	return payloadBytes + 2;
}

function sendControlFrame(socket, method, payload = EMPTY_CONTROL_PAYLOAD) {
	if (socket.readyState !== WebSocket.OPEN) return;
	if (socket.bufferedAmount + getServerControlFrameByteLength(payload) > MAX_BUFFERED_BYTES) {
		socket.terminate();
		return;
	}
	socket[method](payload);
}

function send(socket, type, data) {
	if (socket.readyState !== WebSocket.OPEN) return;
	const message = serialize(type, data);
	if (socket.bufferedAmount + getServerFrameByteLength(message) > MAX_BUFFERED_BYTES) {
		socket.terminate();
		return;
	}
	socket.send(message);
}

function sendError(socket, message) {
	send(socket, MESSAGE_TYPES.ERROR, { message });
}

module.exports = { attachWebSocketServer, getServerControlFrameByteLength, getServerFrameByteLength };
