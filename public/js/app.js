import './graphemes.js';
import { createSocket } from './socket.js';
import { addMessage } from './messages.js';
import { renderUsers } from './users.js';
import { setConnectionStatus, setTyping, setUserCount } from './ui.js';
import { updateTypingUsers } from './typing.mjs';

const JOIN_ACK_TIMEOUT_MS = 10_000;
const textEncoder = new TextEncoder();

const joinScreen = document.querySelector('#join-screen');
const chatScreen = document.querySelector('#chat-screen');
const joinForm = document.querySelector('#join-form');
const usernameInput = document.querySelector('#username');
const roomInput = document.querySelector('#room-name');
const roomTitle = document.querySelector('#room-title');
const joinError = document.querySelector('#join-error');
const messageForm = document.querySelector('#message-form');
const messageInput = document.querySelector('#message-input');
const { countGraphemes, truncateGraphemes } = globalThis.NearbitText;
const messages = document.querySelector('#messages');
const userList = document.querySelector('#user-list');
const connection = document.querySelector('#connection-status');
const connectionLabel = document.querySelector('#connection-label');
const typingIndicator = document.querySelector('#typing-indicator');
const onlineCount = document.querySelector('#online-count');
const panelCount = document.querySelector('#panel-count');
let username = '';
let roomName = 'geral';
let typingTimer;
let typingActive = false;
const typingExpiryTimers = new Map();
const typingUsers = new Set();
let socket;
let joined = false;
let initialHistoryPending = false;
let hasJoinedBefore = false;
let joinRetries = 0;
let joinPending = false;
let joinRetryTimer;
let joinAckTimer;

function enforceGraphemeLimit(input) {
	const maximum = Number(input.dataset.maxGraphemes);
	if (countGraphemes(input.value) <= maximum) return;
	const selectionStart = input.selectionStart ?? input.value.length;
	const selectionEnd = input.selectionEnd ?? selectionStart;
	input.value = truncateGraphemes(input.value, maximum);
	input.setSelectionRange(
		Math.min(selectionStart, input.value.length),
		Math.min(selectionEnd, input.value.length)
	);
}

usernameInput.addEventListener('input', () => enforceGraphemeLimit(usernameInput));
roomInput.addEventListener('input', () => enforceGraphemeLimit(roomInput));

function clearJoinAckTimer() {
	window.clearTimeout(joinAckTimer);
	joinAckTimer = undefined;
}

function resetTypingState() {
	window.clearTimeout(typingTimer);
	typingTimer = undefined;
	typingActive = false;
}

function stopTyping() {
	window.clearTimeout(typingTimer);
	typingTimer = undefined;
	if (!typingActive) return;
	typingActive = false;
	socket?.send({ type: 'typing', active: false });
}

function startJoinAckTimer(attemptSocket) {
	clearJoinAckTimer();
	joinAckTimer = window.setTimeout(() => {
		joinAckTimer = undefined;
		if (socket !== attemptSocket || joined) return;
		if (hasJoinedBefore) {
			returnToJoinScreen();
			return;
		}
		socket = undefined;
		joinPending = false;
		joinError.textContent = 'O servidor não confirmou sua entrada em tempo hábil. Tente novamente.';
		attemptSocket.close();
	}, JOIN_ACK_TIMEOUT_MS);
}

function sendJoin(attemptSocket) {
	const payload = { type: 'join', username };
	if (roomName.normalize('NFC').toLowerCase() !== 'geral') payload.room = roomName;
	if (attemptSocket.send(payload)) startJoinAckTimer(attemptSocket);
}

window.addEventListener?.('pagehide', clearJoinAckTimer);

joinForm.addEventListener('submit', (event) => {
	event.preventDefault();
	if (joinPending || hasJoinedBefore) return;
		// Keep client identity checks aligned with the server's NFC normalization.
		username = usernameInput.value.normalize('NFC').trim();
		roomName = roomInput.value.normalize('NFC').trim() || 'geral';
		usernameInput.value = username;
		roomInput.value = roomName;
	if (!username) {
		joinError.textContent = 'O nome de usuário não pode ficar vazio.';
		return;
	}
	joinPending = true;
	clearJoinAckTimer();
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
					if (state === 'open') sendJoin(attemptSocket);
					if (state === 'closed' || state === 'connect-failed') {
						resetTypingState();
						clearJoinAckTimer();
						joined = false;
					if (!hasJoinedBefore) {
						joinPending = false;
						if (state === 'connect-failed') {
							joinError.textContent = 'Não foi possível conectar ao servidor. Verifique sua rede e tente novamente.';
						}
					}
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
	const payload = { type: 'message', content };
	const maxPayloadBytes = Number(messageInput.dataset.maxPayloadBytes);
	if (joined && Number.isSafeInteger(maxPayloadBytes) && maxPayloadBytes > 0
		&& textEncoder.encode(JSON.stringify(payload)).byteLength > maxPayloadBytes) {
		addMessage(messages, {
			type: 'system',
			content: 'A mensagem excede o tamanho máximo permitido e não foi enviada. Reduza o texto e tente novamente.'
		}, { emitChatEntryEvent: false });
		return;
	}
	if (!joined || !socket.send(payload)) {
		addMessage(messages, { type: 'system', content: 'Sem conexão com a sala. Sua mensagem não foi enviada.' }, { emitChatEntryEvent: false });
			return;
		}
		messageInput.value = '';
		stopTyping();
});

messageInput.addEventListener('input', () => {
	enforceGraphemeLimit(messageInput);
	if (!typingActive) typingActive = socket?.send({ type: 'typing', active: true }) === true;
	window.clearTimeout(typingTimer);
	typingTimer = window.setTimeout(stopTyping, 900);
});

document.querySelector('#leave-button').addEventListener('click', () => {
	socket?.close();
	window.location.reload();
});

function handleEvent(event) {
	if (event.type === 'welcome') {
		if (joined) return;
		initialHistoryPending = true;
		messages.setAttribute('aria-live', 'off');
		clearJoinAckTimer();
			joined = true;
			hasJoinedBefore = true;
			roomName = event.room || roomName;
			roomInput.value = roomName;
			roomTitle.textContent = `#${roomName}`;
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
	if (event.type === 'message' || event.type === 'system') {
		addMessage(messages, event);
		if (event.type === 'system' && initialHistoryPending) {
			initialHistoryPending = false;
			messages.setAttribute('aria-live', 'polite');
		}
	}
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
		clearJoinAckTimer();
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
				if (!joined && socket) sendJoin(socket);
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
	clearJoinAckTimer();
	joined = false;
	initialHistoryPending = false;
	messages.setAttribute('aria-live', 'polite');
	hasJoinedBefore = false;
	joinPending = false;
	joinRetries = 0;
	window.clearTimeout(joinRetryTimer);
	joinRetryTimer = undefined;
	resetTypingState();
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
