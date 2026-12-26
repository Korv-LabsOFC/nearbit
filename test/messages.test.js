const test = require('node:test');
const assert = require('node:assert/strict');

class FakeElement {
	constructor(tagName) {
		this.tagName = tagName;
		this.className = '';
		this.textContent = '';
		this.parentElement = null;
	}

	remove() {
		this.parentElement?.removeChild(this);
	}
}

class FakeContainer {
	constructor() {
		this.children = [];
		this.events = [];
		this._scrollTop = 0;
		this.clientHeight = 100;
	}

	get scrollTop() {
		return this._scrollTop;
	}

	set scrollTop(value) {
		this._scrollTop = Math.min(Math.max(0, value), Math.max(0, this.scrollHeight - this.clientHeight));
	}

	append(element) {
		element.parentElement = this;
		this.children.push(element);
	}

	removeChild(element) {
		const index = this.children.indexOf(element);
		if (index === -1) throw new Error('Element is not a child of this container.');
		this.children.splice(index, 1);
		element.parentElement = null;
		return element;
	}

	get childElementCount() {
		return this.children.length;
	}

	get firstElementChild() {
		return this.children[0] || null;
	}

	get lastElementChild() {
		return this.children.at(-1) || null;
	}

	get scrollHeight() {
		return this.children.length * 20;
	}

	dispatchEvent(event) {
		this.events.push(event);
		return true;
	}
}

class FakeCustomEvent {
	constructor(type, options = {}) {
		this.type = type;
		this.detail = options.detail;
	}
}

test('preserves history reading position and follows new entries only near the bottom', async (t) => {
	const previousDocument = globalThis.document;
	const previousCustomEvent = globalThis.CustomEvent;
	globalThis.document = { createElement: (tagName) => new FakeElement(tagName) };
	globalThis.CustomEvent = FakeCustomEvent;
	t.after(() => {
		if (previousDocument === undefined) delete globalThis.document;
		else globalThis.document = previousDocument;
		if (previousCustomEvent === undefined) delete globalThis.CustomEvent;
		else globalThis.CustomEvent = previousCustomEvent;
	});

	const { addMessage } = await import('../public/js/messages.js?scroll-follow-regression');
	const readingHistory = new FakeContainer();
	for (let index = 0; index < 10; index += 1) {
		addMessage(readingHistory, { type: 'system', content: `entry-${index}` });
	}
	readingHistory.scrollTop = 20;
	addMessage(readingHistory, { type: 'system', content: 'new while reading history' });
	assert.equal(readingHistory.scrollTop, 20, 'new entries do not move a reader far from the bottom');

	const followingLatest = new FakeContainer();
	for (let index = 0; index < 10; index += 1) {
		addMessage(followingLatest, { type: 'system', content: `entry-${index}` });
	}
	followingLatest.scrollTop = 60;
	addMessage(followingLatest, { type: 'system', content: 'new while near bottom' });
	assert.equal(followingLatest.scrollTop, followingLatest.scrollHeight - followingLatest.clientHeight);
});

test('bounds rendered chat entries while retaining the newest messages', async (t) => {
	const previousDocument = globalThis.document;
	const previousCustomEvent = globalThis.CustomEvent;
	globalThis.document = { createElement: (tagName) => new FakeElement(tagName) };
	globalThis.CustomEvent = FakeCustomEvent;
	t.after(() => {
		if (previousDocument === undefined) delete globalThis.document;
		else globalThis.document = previousDocument;
		if (previousCustomEvent === undefined) delete globalThis.CustomEvent;
		else globalThis.CustomEvent = previousCustomEvent;
	});

	const { addMessage } = await import('../public/js/messages.js?bounded-dom-history-regression');
	const container = new FakeContainer();
	for (let index = 0; index < 250; index += 1) {
		addMessage(container, { type: 'system', content: `entry-${index}` });
	}

	assert.equal(container.childElementCount, 200);
	assert.equal(container.firstElementChild.textContent, 'entry-50');
	assert.equal(container.lastElementChild.textContent, 'entry-249');
	assert.equal(container.scrollTop, container.scrollHeight - container.clientHeight);
	assert.equal(container.events.length, 250);
});

test('local system notices can render without signaling a server chat entry', async (t) => {
	const previousDocument = globalThis.document;
	const previousCustomEvent = globalThis.CustomEvent;
	globalThis.document = { createElement: (tagName) => new FakeElement(tagName) };
	globalThis.CustomEvent = FakeCustomEvent;
	t.after(() => {
		if (previousDocument === undefined) delete globalThis.document;
		else globalThis.document = previousDocument;
		if (previousCustomEvent === undefined) delete globalThis.CustomEvent;
		else globalThis.CustomEvent = previousCustomEvent;
	});

	const { addMessage } = await import('../public/js/messages.js?local-notice-event-regression');
	const container = new FakeContainer();
	addMessage(container, { type: 'system', content: 'Local notice' }, { emitChatEntryEvent: false });

	assert.equal(container.lastElementChild.textContent, 'Local notice');
	assert.equal(container.events.length, 0);
});
