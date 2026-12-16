const test = require('node:test');
const assert = require('node:assert/strict');

class FakeClassList {
	constructor() { this.values = new Set(); }
	add(value) { this.values.add(value); }
	remove(value) { this.values.delete(value); }
	toggle(value, force) {
		if (force) this.add(value);
		else this.remove(value);
		return this.values.has(value);
	}
}

class FakeElement {
	constructor() {
		this.listeners = new Map();
		this.classList = new FakeClassList();
		this.textContent = '';
		this.value = '';
	}
	addEventListener(type, listener) {
		const listeners = this.listeners.get(type) || [];
		listeners.push(listener);
		this.listeners.set(type, listeners);
	}
	dispatch(type, event = {}) {
		for (const listener of this.listeners.get(type) || []) {
			listener({ preventDefault() {}, ...event });
		}
	}
	focus() {}
	append() {}
}

class FakeWebSocket {
	static CONNECTING = 0;
	static OPEN = 1;
	static CLOSING = 2;
	static CLOSED = 3;
	static instances = [];

	constructor(url) {
		this.url = url;
		this.readyState = FakeWebSocket.CONNECTING;
		this.listeners = new Map();
		this.sent = [];
		this.closeCalls = 0;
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
	receive(message) {
		this.emit('message', { data: JSON.stringify(message) });
	}
	send(payload) { this.sent.push(payload); }
	close() {
		this.closeCalls += 1;
		this.readyState = FakeWebSocket.CLOSED;
		this.emit('close');
	}
}

test('a rejected join can be retried without duplicate or stale sockets', async (t) => {
	const elements = new Map();
	const document = {
		querySelector(selector) {
			if (!elements.has(selector)) elements.set(selector, new FakeElement());
			return elements.get(selector);
		},
		createElement() { return new FakeElement(); }
	};
	let nextTimer = 1;
	const timers = new Map();
	const window = {
		location: { protocol: 'http:', host: 'nearbit.test' },
		setTimeout(callback) {
			const id = nextTimer++;
			timers.set(id, callback);
			return id;
		},
		clearTimeout(id) { timers.delete(id); },
		reload() {}
	};
	const previousGlobals = {
		document: globalThis.document,
		window: globalThis.window,
		WebSocket: globalThis.WebSocket
	};
	globalThis.document = document;
	globalThis.window = window;
	globalThis.WebSocket = FakeWebSocket;
	FakeWebSocket.instances = [];
	 t.after(() => {
		for (const [key, value] of Object.entries(previousGlobals)) {
			if (value === undefined) delete globalThis[key];
			else globalThis[key] = value;
		}
	});

	await import('../public/js/app.js?join-retry-regression');
	const joinForm = document.querySelector('#join-form');
	const usernameInput = document.querySelector('#username');
	const joinError = document.querySelector('#join-error');
	const submitJoin = () => joinForm.dispatch('submit');

	usernameInput.value = '   ';
	submitJoin();
	assert.equal(FakeWebSocket.instances.length, 0);
	assert.equal(joinError.textContent, 'O nome de usuário não pode ficar vazio.');

	usernameInput.value = 'Ana';
	submitJoin();
	assert.equal(FakeWebSocket.instances.length, 1);
	assert.equal(joinError.textContent, '');
	const firstSocket = FakeWebSocket.instances[0];

	// Repeated clicks while the first join is pending must not open another socket.
	submitJoin();
	assert.equal(FakeWebSocket.instances.length, 1);
	firstSocket.open();
	assert.deepEqual(firstSocket.sent.map(JSON.parse), [{ type: 'join', username: 'Ana' }]);

	firstSocket.receive({ type: 'error', message: 'Esse nome já está em uso. Escolha outro.' });
	assert.equal(joinError.textContent, 'Esse nome já está em uso. Escolha outro.');
	assert.ok(firstSocket.closeCalls > 0);

	usernameInput.value = 'Bia';
	submitJoin();
	assert.equal(FakeWebSocket.instances.length, 2);
	const secondSocket = FakeWebSocket.instances[1];

	// A late event from the rejected connection must not submit or accept a stale join.
	firstSocket.open();
	firstSocket.receive({ type: 'welcome', username: 'Ana' });
	assert.deepEqual(secondSocket.sent, []);

	secondSocket.open();
	assert.deepEqual(secondSocket.sent.map(JSON.parse), [{ type: 'join', username: 'Bia' }]);
	secondSocket.receive({ type: 'welcome', username: 'Bia' });
	submitJoin();
	assert.equal(FakeWebSocket.instances.length, 2);
	assert.equal(timers.size, 0);
});
