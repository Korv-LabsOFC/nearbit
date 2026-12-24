const RECONNECT_DELAY = 1800;
const CONNECTION_TIMEOUT_MS = 10_000;
const MAX_BUFFERED_BYTES = 1024 * 1024;
const textEncoder = new TextEncoder();

export function createSocket({ onEvent, onStatus }) {
	let socket;
	let shouldReconnect = true;
	let reconnectTimer;
	let connectionTimer;

	function connect() {
		let didOpen = false;
		const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
		socket = new WebSocket(`${protocol}//${window.location.host}`);
		const currentSocket = socket;
		onStatus('connecting');
		const timeoutId = window.setTimeout(() => {
			if (currentSocket.readyState === WebSocket.CONNECTING) currentSocket.close();
		}, CONNECTION_TIMEOUT_MS);
		connectionTimer = timeoutId;
		const clearConnectionTimer = () => {
			window.clearTimeout(timeoutId);
			if (connectionTimer === timeoutId) connectionTimer = undefined;
		};
		currentSocket.addEventListener('open', () => {
			clearConnectionTimer();
			didOpen = true;
			onStatus('open');
		});
		currentSocket.addEventListener('message', (event) => {
			try { onEvent(JSON.parse(event.data)); } catch { onStatus('error'); }
		});
		currentSocket.addEventListener('close', () => {
			clearConnectionTimer();
			onStatus(didOpen ? 'closed' : 'connect-failed');
			if (shouldReconnect) reconnectTimer = window.setTimeout(connect, RECONNECT_DELAY);
		});
		currentSocket.addEventListener('error', () => onStatus('error'));
	}

	return {
		connect,
		send(payload) {
			const currentSocket = socket;
			if (currentSocket?.readyState !== WebSocket.OPEN || currentSocket.bufferedAmount >= MAX_BUFFERED_BYTES) return false;
			const serializedPayload = JSON.stringify(payload);
			const message = serializedPayload === undefined ? 'undefined' : serializedPayload;
			const messageBytes = textEncoder.encode(message).byteLength;
			if (currentSocket.bufferedAmount + messageBytes > MAX_BUFFERED_BYTES) return false;
			currentSocket.send(message);
			return true;
		},
		close() {
			shouldReconnect = false;
			window.clearTimeout(reconnectTimer);
			window.clearTimeout(connectionTimer);
			connectionTimer = undefined;
			socket?.close();
		}
	};
}
