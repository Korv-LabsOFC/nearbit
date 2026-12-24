const test = require('node:test');
const assert = require('node:assert/strict');

const MAX_BUFFERED_BYTES = 1024 * 1024;

class FakeWebSocket {
	static CONNECTING = 0;
	static OPEN = 1;
	static CLOSING = 2;
	static CLOSED = 3;
	static instances = [];

	constructor(url) {
		this.url = url;
		this.readyState = FakeWebSocket.CONNECTING;
		this.bufferedAmount = 0;
		this.listeners = new Map();
		this.sent = [];
		FakeWebSocket.instances.push(this);
	}
	addEventListener(type, listener) {
		const listeners = this.listeners.get(type) || [];
		listeners.push(listener);
		this.listeners.set(type, listeners);
	}
	emit(type, event = {}) {
		for (const listener of this.listeners.get(type) || []) listener(event);
	}
	open() {
		this.readyState = FakeWebSocket.OPEN;
		this.emit('open');
	}
	send(payload) {
		this.sent.push(payload);
		this.bufferedAmount += new TextEncoder().encode(payload).byteLength;
	}
	close() {
		this.readyState = FakeWebSocket.CLOSED;
		this.emit('close');
	}
}

test('limits a busy socket without blocking another socket and resumes after drain', async (t) => {
	let nextTimer = 1;
	const timers = new Map();
	const window = {
		location: { protocol: 'http:', host: 'nearbit.test' },
		setTimeout(callback) {
			const id = nextTimer++;
			timers.set(id, callback);
			return id;
		},
		clearTimeout(id) { timers.delete(id); }
	};
	const previousGlobals = {
		window: globalThis.window,
		WebSocket: globalThis.WebSocket
	};
	globalThis.window = window;
	globalThis.WebSocket = FakeWebSocket;
	FakeWebSocket.instances = [];
	const clients = [];
	t.after(() => {
		for (const client of clients) client.close();
		for (const [key, value] of Object.entries(previousGlobals)) {
			if (value === undefined) delete globalThis[key];
			else globalThis[key] = value;
		}
	});

	const { createSocket } = await import('../public/js/socket.js?send-buffer-limit-regression');
	const busyClient = createSocket({ onEvent() {}, onStatus() {} });
	const healthyClient = createSocket({ onEvent() {}, onStatus() {} });
	clients.push(busyClient, healthyClient);
	busyClient.connect();
	healthyClient.connect();
	const [busyTransport, healthyTransport] = FakeWebSocket.instances;
	busyTransport.open();
	healthyTransport.open();

	busyTransport.bufferedAmount = MAX_BUFFERED_BYTES + 1;
	assert.equal(busyClient.send({ type: 'message', content: 'held' }), false);
	assert.deepEqual(busyTransport.sent, []);

	const healthyPayload = { type: 'message', content: 'independent connection' };
	const healthyPayloadSize = new TextEncoder().encode(JSON.stringify(healthyPayload)).byteLength;
	healthyTransport.bufferedAmount = MAX_BUFFERED_BYTES - healthyPayloadSize;
	assert.equal(healthyClient.send(healthyPayload), true);
	assert.equal(healthyTransport.bufferedAmount, MAX_BUFFERED_BYTES);
	assert.deepEqual(healthyTransport.sent.map(JSON.parse), [healthyPayload]);
	assert.equal(busyTransport.bufferedAmount, MAX_BUFFERED_BYTES + 1);

	busyTransport.bufferedAmount = 0;
	assert.equal(busyClient.send({ type: 'message', content: 'after drain' }), true);
	assert.deepEqual(busyTransport.sent.map(JSON.parse), [{ type: 'message', content: 'after drain' }]);
	assert.equal(timers.size, 0);
});
