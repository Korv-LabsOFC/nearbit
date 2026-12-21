import { formatTypingUsers } from './typing.mjs';

export function setConnectionStatus(element, label, state) {
	element.classList.toggle('is-online', state === 'open');
	element.classList.toggle('is-offline', state !== 'open');
	label.textContent = state === 'open' ? 'Conectado' : state === 'joining' ? 'Voltando à sala' : state === 'connecting' ? 'Conectando' : 'Reconectando';
}

export function setTyping(element, users) {
	element.textContent = formatTypingUsers(users);
}

export function setUserCount(countElements, count) {
	countElements.forEach((element) => { element.textContent = `${count} online`; });
}
