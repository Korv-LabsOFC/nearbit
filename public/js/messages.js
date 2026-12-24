import { formatMessageTime } from './time.mjs';
const MAX_RENDERED_ENTRIES = 200;

export function addMessage(container, payload) {
	const element = document.createElement('article');
	element.className = payload.type === 'system' ? 'message system' : 'message';

	if (payload.type === 'system') {
		element.textContent = payload.content;
	} else {
		const meta = document.createElement('div');
		meta.className = 'message-meta';
		const author = document.createElement('span');
		author.className = 'message-author';
		author.textContent = payload.sender;
		meta.append(author, formatMessageTime(payload.timestamp));

		const content = document.createElement('p');
		content.className = 'message-content';
		content.textContent = payload.content;
		element.append(meta, content);
	}

	container.append(element);
	while (container.childElementCount > MAX_RENDERED_ENTRIES) {
		container.firstElementChild.remove();
	}
	if (payload.type === 'message' || payload.type === 'system') {
		container.dispatchEvent(new CustomEvent('nearbit:chat-entry-added', { detail: payload }));
	}
	container.scrollTop = container.scrollHeight;
}
