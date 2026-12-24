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
		this.scrollTop = 0;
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
		return this.children.length;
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
	assert.equal(container.scrollTop, container.scrollHeight);
	assert.equal(container.events.length, 250);
});
