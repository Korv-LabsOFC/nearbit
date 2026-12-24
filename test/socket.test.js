const test = require('node:test');
const assert = require('node:assert/strict');

const MAX_BUFFERED_BYTES = 1024 * 1024;
const encoder = new TextEncoder();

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
		this.bufferedAmount += encoder.encode(payload).byteLength;
	}
	close() {
		this.readyState = FakeWebSocket.CLOSED;
		this.emit('close');
	}
}

test('enforces a strict UTF-8 byte cap per socket and resumes after drain', async (t) => {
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

	const { createSocket } = await import('../public/js/socket.js?strict-send-buffer-regression');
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

	const acceptedPayloads = [
		'Olá 🌿',
		{ type: 'message', content: 'áé🙂' },
		42,
		true,
		null,
		[1, '✓'],
		undefined,
		() => {},
		Symbol('payload')
	];
	for (const payload of acceptedPayloads) {
		healthyTransport.bufferedAmount = 0;
		const serializedPayload = JSON.stringify(payload);
		const expectedMessage = serializedPayload === undefined ? 'undefined' : serializedPayload;
		assert.equal(healthyClient.send(payload), true);
		assert.equal(healthyTransport.sent.at(-1), expectedMessage);
		assert.equal(healthyTransport.bufferedAmount, encoder.encode(expectedMessage).byteLength);
	}

	const boundaryPayload = 'Olá 🌿';
	const serializedBoundaryPayload = JSON.stringify(boundaryPayload);
	const boundaryBytes = encoder.encode(serializedBoundaryPayload).byteLength;
	healthyTransport.bufferedAmount = MAX_BUFFERED_BYTES - boundaryBytes + 1;
	const bufferedBeforeOvershoot = healthyTransport.bufferedAmount;
	const sentCountBeforeOvershoot = healthyTransport.sent.length;
	assert.equal(healthyClient.send(boundaryPayload), false, 'rejects a send that would exceed the limit by one byte');
	assert.equal(healthyTransport.sent.length, sentCountBeforeOvershoot);
	assert.equal(healthyTransport.bufferedAmount, bufferedBeforeOvershoot);

	healthyTransport.bufferedAmount = MAX_BUFFERED_BYTES - boundaryBytes;
	assert.equal(healthyClient.send(boundaryPayload), true, 'allows a send that lands exactly on the limit');
	assert.equal(healthyTransport.bufferedAmount, MAX_BUFFERED_BYTES);
	assert.equal(healthyTransport.sent.at(-1), serializedBoundaryPayload);
	assert.equal(busyTransport.bufferedAmount, MAX_BUFFERED_BYTES + 1, 'other socket remains independently saturated');

	busyTransport.bufferedAmount = 0;
	assert.equal(busyClient.send({ type: 'message', content: 'after drain' }), true);
	assert.equal(busyTransport.sent.at(-1), JSON.stringify({ type: 'message', content: 'after drain' }));
	assert.equal(timers.size, 0);
});
