function createClientRegistry() {
	const clients = new Map();

	function addClient(socket, username) {
		const client = { socket, username, room: null };
		clients.set(socket, client);
		return client;
	}

	function removeClient(socket) {
		const client = clients.get(socket);
		clients.delete(socket);
		return client;
	}

	function getClient(socket) {
		return clients.get(socket);
	}

	function getUsernames(room = undefined) {
		return [...clients.values()]
			.filter((client) => client.username && (room === undefined || client.room === room))
			.map((client) => client.username);
	}

	function hasClientsInRoom(room) {
		return [...clients.values()].some((client) => client.username && client.room === room);
	}

	function isClientInRoom(socket, room) {
		const client = clients.get(socket);
		return Boolean(client && client.username && client.room === room);
	}

	function normalizeUsername(username) {
		// Case-insensitive matching treats Greek final sigma (ς) like sigma (σ).
		return username
			.normalize('NFC')
			.toLocaleLowerCase()
			.replace(/\u03c2/gu, '\u03c3');
	}

	function isUsernameTaken(username) {
		const wanted = normalizeUsername(username);
		return getUsernames().some(
			(current) => normalizeUsername(current) === wanted
		);
	}

	function forEachClient(callback) {
		clients.forEach(callback);
	}

	return {
		addClient,
		forEachClient,
		getClient,
		getUsernames,
		hasClientsInRoom,
		isUsernameTaken,
		isClientInRoom,
		removeClient,
		get size() {
			return clients.size;
		}
	};
}

module.exports = { createClientRegistry };
