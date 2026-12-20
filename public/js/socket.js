const RECONNECT_DELAY = 1800;

export function createSocket({ onEvent, onStatus }) {
	let socket;
	let shouldReconnect = true;
	let reconnectTimer;

	function connect() {
		let didOpen = false;
		const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
		socket = new WebSocket(`${protocol}//${window.location.host}`);
		onStatus('connecting');
		socket.addEventListener('open', () => {
			didOpen = true;
			onStatus('open');
		});
		socket.addEventListener('message', (event) => {
			try { onEvent(JSON.parse(event.data)); } catch { onStatus('error'); }
		});
		socket.addEventListener('close', () => {
			onStatus(didOpen ? 'closed' : 'connect-failed');
			if (shouldReconnect) reconnectTimer = window.setTimeout(connect, RECONNECT_DELAY);
		});
		socket.addEventListener('error', () => onStatus('error'));
	}

	return {
		connect,
		send(payload) {
			if (socket?.readyState !== WebSocket.OPEN) return false;
			socket.send(JSON.stringify(payload));
			return true;
		},
		close() {
			shouldReconnect = false;
			window.clearTimeout(reconnectTimer);
			socket?.close();
		}
	};
}
