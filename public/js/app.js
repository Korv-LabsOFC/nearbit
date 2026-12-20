import { createSocket } from './socket.js';
import { addMessage } from './messages.js';
import { renderUsers } from './users.js';
import { setConnectionStatus, setTyping, setUserCount } from './ui.js';
import { updateTypingUsers } from './typing.mjs';

const joinScreen = document.querySelector('#join-screen');
const chatScreen = document.querySelector('#chat-screen');
const joinForm = document.querySelector('#join-form');
const usernameInput = document.querySelector('#username');
const joinError = document.querySelector('#join-error');
const messageForm = document.querySelector('#message-form');
const messageInput = document.querySelector('#message-input');
const messages = document.querySelector('#messages');
const userList = document.querySelector('#user-list');
const connection = document.querySelector('#connection-status');
const connectionLabel = document.querySelector('#connection-label');
const typingIndicator = document.querySelector('#typing-indicator');
const onlineCount = document.querySelector('#online-count');
const panelCount = document.querySelector('#panel-count');
let username = '';
let typingTimer;
const typingExpiryTimers = new Map();
const typingUsers = new Set();
let socket;
let joined = false;
let hasJoinedBefore = false;
let joinRetries = 0;
let joinPending = false;
let joinRetryTimer;

joinForm.addEventListener('submit', (event) => {
	event.preventDefault();
	if (joinPending || hasJoinedBefore) return;
	username = usernameInput.value.trim();
	if (!username) {
		joinError.textContent = 'O nome de usuário não pode ficar vazio.';
		return;
	}
	joinPending = true;
	joinError.textContent = '';
	// Stay on the join screen until the server confirms with `welcome`;
	// a taken name must not strand the user in a chat they never joined.
	const previousSocket = socket;
	let attemptSocket;
	attemptSocket = createSocket({
		onEvent: (message) => {
			if (socket === attemptSocket) handleEvent(message);
		},
			onStatus: (state) => {
				if (socket !== attemptSocket) return;
					const displayState = state === 'open' && hasJoinedBefore && !joined ? 'joining' : state;
					setConnectionStatus(connection, connectionLabel, displayState);
					if (state === 'open') attemptSocket.send({ type: 'join', username });
				if (state === 'closed' || state === 'connect-failed') {
					joined = false;
					if (!hasJoinedBefore) joinPending = false;
				}
				if (state === 'connect-failed' && hasJoinedBefore) {
					if (joinRetries < 5) joinRetries += 1;
					else returnToJoinScreen();
				}
			}
	});
	socket = attemptSocket;
	previousSocket?.close();
	attemptSocket.connect();
});

messageForm.addEventListener('submit', (event) => {
	event.preventDefault();
	const content = messageInput.value.trim();
	if (!content) return;
	if (!joined || !socket.send({ type: 'message', content })) {
		addMessage(messages, { type: 'system', content: 'Sem conexão com a sala. Sua mensagem não foi enviada.' });
		return;
	}
	messageInput.value = '';
	socket.send({ type: 'typing', active: false });
});

messageInput.addEventListener('input', () => {
	socket?.send({ type: 'typing', active: true });
	window.clearTimeout(typingTimer);
	typingTimer = window.setTimeout(() => socket?.send({ type: 'typing', active: false }), 900);
});

document.querySelector('#leave-button').addEventListener('click', () => {
	socket?.close();
	window.location.reload();
});

function handleEvent(event) {
	if (event.type === 'welcome') {
			joined = true;
			hasJoinedBefore = true;
			joinPending = false;
			joinRetries = 0;
			window.clearTimeout(joinRetryTimer);
			joinRetryTimer = undefined;
			messages.replaceChildren();
			setConnectionStatus(connection, connectionLabel, 'open');
			messages.dispatchEvent(new CustomEvent('nearbit:session-start'));
		joinScreen.classList.add('is-hidden');
		chatScreen.classList.remove('is-hidden');
		messageInput.focus();
		return;
	}
	if (event.type === 'message' || event.type === 'system') addMessage(messages, event);
	if (event.type === 'user_list') {
			renderUsers(userList, event.users, username);
			setUserCount([onlineCount], event.users.length);
			panelCount.textContent = event.users.length;
			for (const sender of typingUsers) {
				if (!event.users.includes(sender)) {
					typingUsers.delete(sender);
					window.clearTimeout(typingExpiryTimers.get(sender));
					typingExpiryTimers.delete(sender);
				}
			}
			setTyping(typingIndicator, typingUsers);
		}
		if (event.type === 'typing' && event.sender !== username) {
			updateTypingUsers(typingUsers, event.sender, event.active);
			setTyping(typingIndicator, typingUsers);
			window.clearTimeout(typingExpiryTimers.get(event.sender));
			if (event.active) {
				const timer = window.setTimeout(() => {
					updateTypingUsers(typingUsers, event.sender, false);
					typingExpiryTimers.delete(event.sender);
					setTyping(typingIndicator, typingUsers);
				}, 3000);
				typingExpiryTimers.set(event.sender, timer);
			} else {
				typingExpiryTimers.delete(event.sender);
			}
		}
	if (event.type === 'error') {
		if (!joined && !hasJoinedBefore) {
			joinError.textContent = event.message;
			joinPending = false;
			socket?.close();
			} else if (!joined && joinRetries < 5) {
				// Reconnect raced the old connection: the name may still look taken.
				joinRetries += 1;
				window.clearTimeout(joinRetryTimer);
				joinRetryTimer = window.setTimeout(() => {
					joinRetryTimer = undefined;
					if (!joined) socket?.send({ type: 'join', username });
				}, 1000);
			} else if (!joined) {
				returnToJoinScreen();
			} else {
				addMessage(messages, { type: 'system', content: event.message });
			}
		}
}

function returnToJoinScreen() {
	const failedSocket = socket;
	socket = undefined;
	joined = false;
	hasJoinedBefore = false;
	joinPending = false;
	joinRetries = 0;
	window.clearTimeout(joinRetryTimer);
	joinRetryTimer = undefined;
	window.clearTimeout(typingTimer);
	for (const timer of typingExpiryTimers.values()) window.clearTimeout(timer);
	typingExpiryTimers.clear();
	typingUsers.clear();
	setTyping(typingIndicator, typingUsers);
	joinError.textContent = 'Não foi possível voltar à sala automaticamente. Tente entrar novamente ou escolha outro nome se ele estiver ocupado.';
	chatScreen.classList.add('is-hidden');
	joinScreen.classList.remove('is-hidden');
	failedSocket?.close();
	usernameInput.focus();
}

usernameInput.focus();
