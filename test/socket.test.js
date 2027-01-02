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
		if (!this.suppressCloseEvent) this.emit('close');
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

test('clears the handshake timeout on open and reconnects once after a disconnect', async (t) => {
	let nextTimer = 1;
	const timers = new Map();
	const window = {
		location: { protocol: 'http:', host: 'nearbit.test' },
		setTimeout(callback, delay) {
			const id = nextTimer++;
			timers.set(id, { callback, delay });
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
	t.after(() => {
		for (const [key, value] of Object.entries(previousGlobals)) {
			if (value === undefined) delete globalThis[key];
			else globalThis[key] = value;
		}
	});

	const { createSocket } = await import('../public/js/socket.js?socket-lifecycle-reconnect');
	const statuses = [];
	const client = createSocket({ onEvent() {}, onStatus: (status) => statuses.push(status) });
	client.connect();
	const firstTransport = FakeWebSocket.instances[0];
	assert.deepEqual([...timers.values()].map((timer) => timer.delay), [10_000]);

	firstTransport.open();
	assert.equal(timers.size, 0, 'opening the socket cancels its handshake timeout');
	firstTransport.close();
	assert.deepEqual([...timers.values()].map((timer) => timer.delay), [1800]);

	const [reconnectTimerId, reconnectTimer] = timers.entries().next().value;
	timers.delete(reconnectTimerId);
	reconnectTimer.callback();
	assert.equal(FakeWebSocket.instances.length, 2, 'one disconnect creates one replacement transport');
	assert.deepEqual([...timers.values()].map((timer) => timer.delay), [10_000]);

	FakeWebSocket.instances[1].open();
	assert.equal(timers.size, 0, 'the replacement transport also clears its timeout on open');
	assert.deepEqual(statuses, ['connecting', 'open', 'closed', 'connecting', 'open']);
	client.close();
});

test('close cancels a pending handshake timeout and a scheduled reconnect', async (t) => {
	let nextTimer = 1;
	const timers = new Map();
	const window = {
		location: { protocol: 'http:', host: 'nearbit.test' },
		setTimeout(callback, delay) {
			const id = nextTimer++;
			timers.set(id, { callback, delay });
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

	const { createSocket } = await import('../public/js/socket.js?socket-lifecycle-close');
	const pendingClient = createSocket({ onEvent() {}, onStatus() {} });
	clients.push(pendingClient);
	pendingClient.connect();
	assert.deepEqual([...timers.values()].map((timer) => timer.delay), [10_000]);
	FakeWebSocket.instances.at(-1).suppressCloseEvent = true;
	pendingClient.close();
	assert.equal(timers.size, 0, 'close() cancels the timeout without waiting for the close event');

	const reconnectingClient = createSocket({ onEvent() {}, onStatus() {} });
	clients.push(reconnectingClient);
	reconnectingClient.connect();
	const reconnectTransport = FakeWebSocket.instances.at(-1);
	reconnectTransport.open();
	reconnectTransport.close();
	assert.deepEqual([...timers.values()].map((timer) => timer.delay), [1800]);
	reconnectingClient.close();
	assert.equal(timers.size, 0, 'closing after disconnect cancels the scheduled retry');
	assert.equal(FakeWebSocket.instances.length, 2, 'no replacement transport is created after close');
});
