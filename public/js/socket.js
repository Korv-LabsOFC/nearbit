const RECONNECT_DELAY = 1800;
const CONNECTION_TIMEOUT_MS = 10_000;
const MAX_BUFFERED_BYTES = 1024 * 1024;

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
			if (socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount >= MAX_BUFFERED_BYTES) return false;
			socket.send(JSON.stringify(payload));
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
