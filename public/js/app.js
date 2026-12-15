import { createSocket } from './socket.js';
import { addMessage } from './messages.js';
import { renderUsers } from './users.js';
import { setConnectionStatus, setTyping, setUserCount } from './ui.js';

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
let typingExpiryTimer;
let socket;
let joined = false;
let hasJoinedBefore = false;
let joinRetries = 0;
let joinPending = false;

joinForm.addEventListener('submit', (event) => {
	event.preventDefault();
	if (joinPending || hasJoinedBefore) return;
	username = usernameInput.value.trim();
	if (!username) return;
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
			setConnectionStatus(connection, connectionLabel, state);
			if (state === 'open') attemptSocket.send({ type: 'join', username });
			if (state === 'closed') {
				joined = false;
				if (!hasJoinedBefore) joinPending = false;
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
	}
	if (event.type === 'typing' && event.sender !== username) {
		setTyping(typingIndicator, event.sender, event.active);
		window.clearTimeout(typingExpiryTimer);
		if (event.active) {
			typingExpiryTimer = window.setTimeout(() => setTyping(typingIndicator, event.sender, false), 3000);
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
			window.setTimeout(() => socket?.send({ type: 'join', username }), 1000);
		} else {
			addMessage(messages, { type: 'system', content: event.message });
		}
	}
}

usernameInput.focus();
