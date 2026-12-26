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
		this.children = [];
		this.dispatchedEvents = [];
		this.attributes = new Map();
		this.dispatchedLiveRegionStates = [];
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
	dispatchEvent(event) {
		this.dispatchedEvents.push(event);
		this.dispatchedLiveRegionStates.push({ type: event.type, value: this.attributes.get('aria-live') });
		return true;
	}
	setAttribute(name, value) { this.attributes.set(name, String(value)); }
	getAttribute(name) { return this.attributes.get(name) ?? null; }
	focus() {}
	append(...children) { this.children.push(...children); }
	replaceChildren(...children) { this.children = [...children]; }
}

class FakeCustomEvent {
	constructor(type, options = {}) {
		this.type = type;
		this.detail = options.detail;
	}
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
	disconnect() {
		this.readyState = FakeWebSocket.CLOSED;
		this.emit('close');
	}
	failBeforeOpen() {
		this.readyState = FakeWebSocket.CLOSED;
		this.emit('error');
		this.emit('close');
	}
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
		WebSocket: globalThis.WebSocket,
		CustomEvent: globalThis.CustomEvent
	};
	globalThis.document = document;
	globalThis.window = window;
	globalThis.WebSocket = FakeWebSocket;
	globalThis.CustomEvent = FakeCustomEvent;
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
		const roomInput = document.querySelector('#room-name');
		const roomTitle = document.querySelector('#room-title');
		const joinError = document.querySelector('#join-error');
		const userList = document.querySelector('#user-list');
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

		// The server normalizes to NFC; preserve that identity for alerts and the “(você)” label.
		usernameInput.value = 'Cafe\u0301';
		roomInput.value = 'Projeto A';
		submitJoin();
		assert.equal(usernameInput.value, 'Café');
	assert.equal(FakeWebSocket.instances.length, 2);
	const secondSocket = FakeWebSocket.instances[1];

	// A late event from the rejected connection must not submit or accept a stale join.
	firstSocket.open();
	firstSocket.receive({ type: 'welcome', username: 'Ana' });
		assert.deepEqual(secondSocket.sent, []);

		secondSocket.open();
		assert.deepEqual(secondSocket.sent.map(JSON.parse), [{ type: 'join', username: 'Café', room: 'Projeto A' }]);
		secondSocket.receive({ type: 'welcome', username: 'Café', room: 'Projeto A' });
		assert.equal(roomTitle.textContent, '#Projeto A');
		secondSocket.receive({ type: 'user_list', users: ['Café', 'Bia'] });
		assert.equal(userList.children[0].textContent, 'Café (você)');
		assert.equal(userList.children[1].textContent, 'Bia');
		const messageInput = document.querySelector('#message-input');
		messageInput.dataset = { maxGraphemes: '500', maxPayloadBytes: '16384' };
		const messageForm = document.querySelector('#message-form');
		const messages = document.querySelector('#messages');
		const chatEntryCountBeforeOversize = messages.dispatchedEvents
			.filter((event) => event.type === 'nearbit:chat-entry-added').length;
		const longSingleGrapheme = 'a' + '\u0301'.repeat(9000);
		messageInput.value = longSingleGrapheme;
		messageInput.dispatch('input');
		assert.equal(messageInput.value, longSingleGrapheme, 'the grapheme limit alone allows this single cluster');
		const sentBeforeOversize = secondSocket.sent.length;
		messageForm.dispatch('submit');
		assert.equal(secondSocket.sent.length, sentBeforeOversize, 'oversize content is rejected before WebSocket send');
		assert.equal(secondSocket.readyState, FakeWebSocket.OPEN, 'rejection keeps the connection open');
		assert.equal(messageInput.value, longSingleGrapheme, 'the rejected message remains available to edit');
		assert.match(messages.children.at(-1).textContent, /excede o tamanho máximo/);
		assert.equal(messages.dispatchedEvents.filter((event) => event.type === 'nearbit:chat-entry-added').length,
			chatEntryCountBeforeOversize, 'a local warning must not mark initial server history as complete');
		const exactLimitBase = '😀' + 'a'.repeat(499);
		const emptyJsonBytes = new TextEncoder().encode(JSON.stringify({ type: 'message', content: '' })).byteLength;
		const baseContentBytes = new TextEncoder().encode(exactLimitBase).byteLength;
		const combiningMarkCount = (16384 - emptyJsonBytes - baseContentBytes) / 2;
		assert.ok(Number.isInteger(combiningMarkCount));
		const exactLimitContent = '😀' + '\u0301'.repeat(combiningMarkCount) + 'a'.repeat(499);
		const exactLimitPayload = { type: 'message', content: exactLimitContent };
		assert.equal(globalThis.NearbitText.countGraphemes(exactLimitContent), 500);
		assert.equal(new TextEncoder().encode(JSON.stringify(exactLimitPayload)).byteLength, 16384);
		messageInput.value = exactLimitContent;
		messageInput.dispatch('input');
		const sentBeforeExactLimit = secondSocket.sent.length;
		messageForm.dispatch('submit');
		assert.ok(secondSocket.sent.slice(sentBeforeExactLimit).map(JSON.parse)
			.some((event) => event.type === 'message' && event.content === exactLimitContent), 'an exact-size Unicode payload is accepted');
		assert.equal(messageInput.value, '', 'the exact-limit message is cleared after sending');
		messageInput.value = 'Olá 🌿';
		messageInput.dispatch('input');
		const sentBeforeValidMessage = secondSocket.sent.length;
		messageForm.dispatch('submit');
		assert.ok(secondSocket.sent.slice(sentBeforeValidMessage).map(JSON.parse)
			.some((event) => event.type === 'message' && event.content === 'Olá 🌿'));
		assert.equal(messageInput.value, '', 'a message inside both limits is sent normally');
		const { shouldAlertForMessage } = await import('../public/js/preferences.mjs');
	assert.equal(shouldAlertForMessage({ ready: true, isOwnMessage: 'Café' === usernameInput.value.trim() }), false);
	assert.equal(shouldAlertForMessage({ ready: true, isOwnMessage: 'Bia' === usernameInput.value.trim() }), true);
	submitJoin();
	assert.equal(FakeWebSocket.instances.length, 2);
	assert.equal(timers.size, 0);
});

test('reports typing transitions instead of every input event', async (t) => {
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
		setTimeout(callback, delay) {
			const id = nextTimer++;
			timers.set(id, { callback, delay });
			return id;
		},
		clearTimeout(id) { timers.delete(id); }
	};
	const previousGlobals = {
		document: globalThis.document,
		window: globalThis.window,
		WebSocket: globalThis.WebSocket,
		CustomEvent: globalThis.CustomEvent
	};
	globalThis.document = document;
	globalThis.window = window;
	globalThis.WebSocket = FakeWebSocket;
	globalThis.CustomEvent = FakeCustomEvent;
	FakeWebSocket.instances = [];
	t.after(() => {
		for (const [key, value] of Object.entries(previousGlobals)) {
			if (value === undefined) delete globalThis[key];
			else globalThis[key] = value;
		}
	});

	await import('../public/js/app.js?typing-transition-regression');
	const joinForm = document.querySelector('#join-form');
	const usernameInput = document.querySelector('#username');
	const messageInput = document.querySelector('#message-input');
	const messageForm = document.querySelector('#message-form');
	usernameInput.value = 'Ana';
	joinForm.dispatch('submit');
	const socket = FakeWebSocket.instances[0];
	socket.open();
	socket.receive({ type: 'welcome', username: 'Ana' });

	messageInput.dataset = { maxGraphemes: '500' };
	for (let index = 1; index <= 100; index += 1) {
		messageInput.value = 'x'.repeat(index);
		messageInput.dispatch('input');
	}
	const typingEvents = () => socket.sent.map(JSON.parse).filter((event) => event.type === 'typing');
	assert.deepEqual(typingEvents(), [{ type: 'typing', active: true }]);

	const [idleTimerId, idleTimer] = [...timers].find(([, timer]) => timer.delay === 900);
	assert.equal(typeof idleTimer.callback, 'function');
	timers.delete(idleTimerId);
	idleTimer.callback();
	assert.deepEqual(typingEvents(), [
		{ type: 'typing', active: true },
		{ type: 'typing', active: false }
	]);

	messageInput.value = 'next burst';
	messageInput.dispatch('input');
	messageForm.dispatch('submit');
	assert.deepEqual(typingEvents(), [
		{ type: 'typing', active: true },
		{ type: 'typing', active: false },
		{ type: 'typing', active: true },
		{ type: 'typing', active: false }
	]);
	assert.equal(messageInput.value, '');

	messageInput.value = 'typing before disconnect';
	messageInput.dispatch('input');
	const [typingTimerId] = [...timers].find(([, timer]) => timer.delay === 900);
	socket.disconnect();
	assert.equal(timers.has(typingTimerId), false);

	const [reconnectTimerId, reconnectTimer] = [...timers].find(([, timer]) => timer.delay === 1800);
	timers.delete(reconnectTimerId);
	reconnectTimer.callback();
	const reconnectedSocket = FakeWebSocket.instances[1];
	reconnectedSocket.open();
	reconnectedSocket.receive({ type: 'welcome', username: 'Ana' });
	messageInput.value = 'typing after reconnect';
	messageInput.dispatch('input');
	const reconnectedTypingEvents = () => reconnectedSocket.sent.map(JSON.parse).filter((event) => event.type === 'typing');
	assert.deepEqual(reconnectedTypingEvents(), [{ type: 'typing', active: true }]);
	messageInput.value = 'message after reconnect';
	messageForm.dispatch('submit');
	assert.deepEqual(reconnectedTypingEvents(), [
		{ type: 'typing', active: true },
		{ type: 'typing', active: false }
	]);
	assert.equal(timers.size, 0);
});

test('returns to the join form after rejoin retries are exhausted, without reloading', async (t) => {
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
		WebSocket: globalThis.WebSocket,
		CustomEvent: globalThis.CustomEvent
	};
	globalThis.document = document;
	globalThis.window = window;
	globalThis.WebSocket = FakeWebSocket;
	globalThis.CustomEvent = FakeCustomEvent;
	FakeWebSocket.instances = [];
	t.after(() => {
		for (const [key, value] of Object.entries(previousGlobals)) {
			if (value === undefined) delete globalThis[key];
			else globalThis[key] = value;
		}
	});

	await import('../public/js/app.js?rejoin-exhausted-recovery');
	const joinForm = document.querySelector('#join-form');
	const usernameInput = document.querySelector('#username');
	const joinError = document.querySelector('#join-error');
	const joinScreen = document.querySelector('#join-screen');
	const chatScreen = document.querySelector('#chat-screen');
	const connectionLabel = document.querySelector('#connection-label');
	const messages = document.querySelector('#messages');

	usernameInput.value = 'Ana';
	joinForm.dispatch('submit');
	const initialSocket = FakeWebSocket.instances[0];
	initialSocket.open();
	initialSocket.receive({ type: 'welcome', username: 'Ana' });
	assert.equal(chatScreen.classList.values.has('is-hidden'), false);
	assert.equal(connectionLabel.textContent, 'Conectado');
	messages.append({ content: 'old session message' });

	// Simulate the network dropping the session and the server rejecting each rejoin.
	initialSocket.disconnect();
	const [reconnectTimerId, reconnectTimer] = timers.entries().next().value;
	timers.delete(reconnectTimerId);
	reconnectTimer();

	const rejoinSocket = FakeWebSocket.instances[1];
	rejoinSocket.open();
	assert.equal(connectionLabel.textContent, 'Voltando à sala');
	rejoinSocket.receive({ type: 'error', message: 'Esse nome já está em uso. Escolha outro.' });

	for (let retry = 0; retry < 5; retry += 1) {
		const [retryTimerId, retryTimer] = timers.entries().next().value;
		timers.delete(retryTimerId);
		retryTimer();
		rejoinSocket.receive({ type: 'error', message: 'Esse nome já está em uso. Escolha outro.' });
	}

	assert.equal(chatScreen.classList.values.has('is-hidden'), true);
	assert.equal(joinScreen.classList.values.has('is-hidden'), false);
	assert.match(joinError.textContent, /Tente entrar novamente/);
	assert.equal(usernameInput.value, 'Ana');
	assert.ok(rejoinSocket.closeCalls > 0);
	assert.equal(timers.size, 0);

	// The user can retry or choose a different name without refreshing the page.
	usernameInput.value = 'Bia';
	joinForm.dispatch('submit');
	assert.equal(FakeWebSocket.instances.length, 3);
	const nextSocket = FakeWebSocket.instances[2];
	nextSocket.open();
	assert.deepEqual(nextSocket.sent.map(JSON.parse), [{ type: 'join', username: 'Bia' }]);
	nextSocket.receive({ type: 'welcome', username: 'Bia' });
	assert.equal(chatScreen.classList.values.has('is-hidden'), false);
	assert.equal(connectionLabel.textContent, 'Conectado');
	assert.equal(messages.children.length, 0);
});

test('returns to the join form after five automatic WebSocket handshake retries fail', async (t) => {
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
		WebSocket: globalThis.WebSocket,
		CustomEvent: globalThis.CustomEvent
	};
	globalThis.document = document;
	globalThis.window = window;
	globalThis.WebSocket = FakeWebSocket;
	globalThis.CustomEvent = FakeCustomEvent;
	FakeWebSocket.instances = [];
	t.after(() => {
		for (const [key, value] of Object.entries(previousGlobals)) {
			if (value === undefined) delete globalThis[key];
			else globalThis[key] = value;
		}
	});

	await import('../public/js/app.js?handshake-recovery');
	const joinForm = document.querySelector('#join-form');
	const joinScreen = document.querySelector('#join-screen');
	const chatScreen = document.querySelector('#chat-screen');
	const joinError = document.querySelector('#join-error');
	const usernameInput = document.querySelector('#username');

	usernameInput.value = 'Ana';
	joinForm.dispatch('submit');
	const initialSocket = FakeWebSocket.instances[0];
	initialSocket.open();
	initialSocket.receive({ type: 'welcome', username: 'Ana' });
	initialSocket.disconnect();

	function runNextTimer() {
		const [timerId, callback] = timers.entries().next().value;
		assert.equal(typeof callback, 'function');
		timers.delete(timerId);
		callback();
	}

	runNextTimer();
	for (let failure = 0; failure < 6; failure += 1) {
		FakeWebSocket.instances.at(-1).failBeforeOpen();
		if (failure < 5) {
			assert.equal(timers.size, 1);
			runNextTimer();
		}
	}

	assert.equal(FakeWebSocket.instances.length, 7);
	assert.equal(chatScreen.classList.values.has('is-hidden'), true);
	assert.equal(joinScreen.classList.values.has('is-hidden'), false);
		assert.match(joinError.textContent, /Tente entrar novamente/);
			assert.ok(FakeWebSocket.instances.at(-1).closeCalls > 0);
			assert.equal(timers.size, 0);
		});

test('times out a pending handshake so the user can retry joining', async (t) => {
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
		setTimeout(callback, delay) {
			const id = nextTimer++;
			timers.set(id, { callback, delay });
			return id;
		},
		clearTimeout(id) { timers.delete(id); },
		reload() {}
	};
	const previousGlobals = {
		document: globalThis.document,
		window: globalThis.window,
		WebSocket: globalThis.WebSocket,
		CustomEvent: globalThis.CustomEvent
	};
	globalThis.document = document;
	globalThis.window = window;
	globalThis.WebSocket = FakeWebSocket;
	globalThis.CustomEvent = FakeCustomEvent;
	FakeWebSocket.instances = [];
	t.after(() => {
		for (const [key, value] of Object.entries(previousGlobals)) {
			if (value === undefined) delete globalThis[key];
			else globalThis[key] = value;
		}
	});

	await import('../public/js/app.js?pending-handshake-timeout');
	const joinForm = document.querySelector('#join-form');
	const usernameInput = document.querySelector('#username');
	const joinError = document.querySelector('#join-error');
	const joinScreen = document.querySelector('#join-screen');
	const chatScreen = document.querySelector('#chat-screen');
	joinScreen.classList.remove('is-hidden');
	chatScreen.classList.add('is-hidden');

	function runTimer(delay) {
		const next = [...timers].find(([, timer]) => timer.delay === delay);
		assert.ok(next, `expected a pending ${delay}ms timer`);
		timers.delete(next[0]);
		next[1].callback();
	}

	usernameInput.value = 'Ana';
	joinForm.dispatch('submit');
	const pendingSocket = FakeWebSocket.instances[0];
	assert.deepEqual([...timers.values()].map((timer) => timer.delay), [10_000]);
	runTimer(10_000);
	assert.ok(pendingSocket.closeCalls > 0);
	assert.equal(joinError.textContent, 'Não foi possível conectar ao servidor. Verifique sua rede e tente novamente.');
	assert.equal(joinScreen.classList.values.has('is-hidden'), false);
	assert.equal(chatScreen.classList.values.has('is-hidden'), true);
	assert.deepEqual([...timers.values()].map((timer) => timer.delay), [1800]);

	usernameInput.value = 'Bia';
	joinForm.dispatch('submit');
	assert.equal(FakeWebSocket.instances.length, 2);
	assert.equal(timers.size, 1, 'retry replaces the scheduled reconnect with its own connection timeout');
	const retrySocket = FakeWebSocket.instances[1];
	retrySocket.open();
	assert.deepEqual(retrySocket.sent.map(JSON.parse), [{ type: 'join', username: 'Bia' }]);
	retrySocket.receive({ type: 'welcome', username: 'Bia' });
	assert.equal(chatScreen.classList.values.has('is-hidden'), false);
	assert.equal(timers.size, 0);
});

	test('times out silent join acknowledgements and cleans up stale events and timers', async (t) => {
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
	const pageLifecycle = new Map();
	const window = {
		location: { protocol: 'http:', host: 'nearbit.test' },
		setTimeout(callback, delay) {
			const id = nextTimer++;
			timers.set(id, { callback, delay });
			return id;
		},
		clearTimeout(id) { timers.delete(id); },
		addEventListener(type, listener) {
			const listeners = pageLifecycle.get(type) || [];
			listeners.push(listener);
			pageLifecycle.set(type, listeners);
		},
		reload() {}
	};
	const previousGlobals = {
		document: globalThis.document,
		window: globalThis.window,
		WebSocket: globalThis.WebSocket,
		CustomEvent: globalThis.CustomEvent
	};
	globalThis.document = document;
	globalThis.window = window;
	globalThis.WebSocket = FakeWebSocket;
	globalThis.CustomEvent = FakeCustomEvent;
	FakeWebSocket.instances = [];
	t.after(() => {
		for (const [key, value] of Object.entries(previousGlobals)) {
			if (value === undefined) delete globalThis[key];
			else globalThis[key] = value;
		}
	});

	await import('../public/js/app.js?join-ack-timeout');
	const joinForm = document.querySelector('#join-form');
	const usernameInput = document.querySelector('#username');
	const joinError = document.querySelector('#join-error');
	const joinScreen = document.querySelector('#join-screen');
	const chatScreen = document.querySelector('#chat-screen');
	const messages = document.querySelector('#messages');
	joinScreen.classList.remove('is-hidden');
	chatScreen.classList.add('is-hidden');

	function runTimer(delay) {
		const next = [...timers].find(([, timer]) => timer.delay === delay);
		assert.ok(next, `expected a pending ${delay}ms timer`);
		timers.delete(next[0]);
		next[1].callback();
	}

	usernameInput.value = 'Ana';
	joinForm.dispatch('submit');
	const initialSocket = FakeWebSocket.instances[0];
	initialSocket.open();
	assert.deepEqual(initialSocket.sent.map(JSON.parse), [{ type: 'join', username: 'Ana' }]);
	assert.deepEqual([...timers.values()].map((timer) => timer.delay), [10_000]);

	// A close cancels the acknowledgement deadline but preserves normal reconnect.
	initialSocket.disconnect();
	assert.deepEqual([...timers.values()].map((timer) => timer.delay), [1800]);
	runTimer(1800);
	const silentSocket = FakeWebSocket.instances[1];
	silentSocket.open();
	assert.deepEqual([...timers.values()].map((timer) => timer.delay), [10_000]);
	runTimer(10_000);
	assert.ok(silentSocket.closeCalls > 0);
	assert.match(joinError.textContent, /não confirmou sua entrada/);
	assert.equal(joinScreen.classList.values.has('is-hidden'), false);
	assert.equal(chatScreen.classList.values.has('is-hidden'), true);
	assert.equal(timers.size, 0);

	// A welcome arriving after timeout is stale and must not navigate to chat.
	silentSocket.receive({ type: 'welcome', username: 'Ana' });
	assert.equal(joinScreen.classList.values.has('is-hidden'), false);
	assert.equal(chatScreen.classList.values.has('is-hidden'), true);
	assert.equal(messages.dispatchedEvents.length, 0);

	// A server error cancels the deadline and keeps the form available.
	joinForm.dispatch('submit');
	const rejectedSocket = FakeWebSocket.instances[2];
	rejectedSocket.open();
	assert.deepEqual([...timers.values()].map((timer) => timer.delay), [10_000]);
	rejectedSocket.receive({ type: 'error', message: 'Esse nome já está em uso. Escolha outro.' });
	assert.equal(timers.size, 0);

	usernameInput.value = 'Bia';
	joinForm.dispatch('submit');
	const acceptedSocket = FakeWebSocket.instances[3];
	acceptedSocket.open();
	assert.deepEqual([...timers.values()].map((timer) => timer.delay), [10_000]);
	acceptedSocket.receive({ type: 'welcome', username: 'Bia' });
	assert.equal(timers.size, 0);
	assert.equal(chatScreen.classList.values.has('is-hidden'), false);
	assert.equal(messages.dispatchedEvents.filter((event) => event.type === 'nearbit:session-start').length, 1);
	acceptedSocket.receive({ type: 'welcome', username: 'Bia' });
	assert.equal(messages.dispatchedEvents.filter((event) => event.type === 'nearbit:session-start').length, 1);

	// A silent rejoin also times out; its late welcome cannot reopen chat.
	acceptedSocket.disconnect();
	runTimer(1800);
	const rejoinSocket = FakeWebSocket.instances[4];
	rejoinSocket.open();
	assert.deepEqual(rejoinSocket.sent.map(JSON.parse), [{ type: 'join', username: 'Bia' }]);
	assert.deepEqual([...timers.values()].map((timer) => timer.delay), [10_000]);
	rejoinSocket.receive({ type: 'error', message: 'Tente novamente.' });
	assert.deepEqual([...timers.values()].map((timer) => timer.delay), [1000]);
	runTimer(1000);
	assert.equal(rejoinSocket.sent.length, 2);
	assert.deepEqual([...timers.values()].map((timer) => timer.delay), [10_000]);
	runTimer(10_000);
	assert.ok(rejoinSocket.closeCalls > 0);
	assert.equal(chatScreen.classList.values.has('is-hidden'), true);
	assert.equal(joinScreen.classList.values.has('is-hidden'), false);
	assert.match(joinError.textContent, /Não foi possível voltar à sala automaticamente/);
	assert.equal(timers.size, 0);
	rejoinSocket.receive({ type: 'welcome', username: 'Bia' });
	assert.equal(chatScreen.classList.values.has('is-hidden'), true);
	assert.equal(messages.dispatchedEvents.filter((event) => event.type === 'nearbit:session-start').length, 1);

	joinForm.dispatch('submit');
	const pagehideSocket = FakeWebSocket.instances[5];
	pagehideSocket.open();
	assert.deepEqual([...timers.values()].map((timer) => timer.delay), [10_000]);
	for (const listener of pageLifecycle.get('pagehide') || []) listener();
	assert.equal(timers.size, 0, 'page teardown cancels the acknowledgement deadline');
});

test('initial room history is not announced by the live region', async (t) => {
	const elements = new Map();
	const document = {
		querySelector(selector) {
			if (!elements.has(selector)) elements.set(selector, new FakeElement());
			return elements.get(selector);
		},
		createElement() { return new FakeElement(); }
	};
	const window = {
		location: { protocol: 'http:', host: 'nearbit.test' },
		setTimeout() { return 1; },
		clearTimeout() {},
		reload() {}
	};
	const previousGlobals = {
		document: globalThis.document,
		window: globalThis.window,
		WebSocket: globalThis.WebSocket,
		CustomEvent: globalThis.CustomEvent
	};
	globalThis.document = document;
	globalThis.window = window;
	globalThis.WebSocket = FakeWebSocket;
	globalThis.CustomEvent = FakeCustomEvent;
	FakeWebSocket.instances = [];
	t.after(() => {
		for (const [key, value] of Object.entries(previousGlobals)) {
			if (value === undefined) delete globalThis[key];
			else globalThis[key] = value;
		}
	});

	await import('../public/js/app.js?aria-live-history-regression');
	const messages = document.querySelector('#messages');
	messages.setAttribute('aria-live', 'polite');
	document.querySelector('#username').value = 'Ana';
	document.querySelector('#join-form').dispatch('submit');
	const socket = FakeWebSocket.instances[0];
	socket.open();
	socket.receive({ type: 'welcome', username: 'Ana' });
	assert.equal(messages.getAttribute('aria-live'), 'off');

	socket.receive({ type: 'message', sender: 'Bia', content: 'Histórico 1', timestamp: '2026-01-01T12:00:00.000Z' });
	socket.receive({ type: 'message', sender: 'Caio', content: 'Histórico 2', timestamp: '2026-01-01T12:01:00.000Z' });
	socket.receive({ type: 'system', content: 'Ana entrou na conversa.' });
	assert.equal(messages.getAttribute('aria-live'), 'polite');
	socket.receive({ type: 'message', sender: 'Bia', content: 'Mensagem nova', timestamp: '2026-01-01T12:02:00.000Z' });

	const announcedStates = messages.dispatchedLiveRegionStates
		.filter((event) => event.type === 'nearbit:chat-entry-added')
		.map((event) => event.value);
	assert.deepEqual(announcedStates, ['off', 'off', 'off', 'polite']);
});
