function createClientRegistry() {
	const clients = new Map();

	function addClient(socket, username) {
		const client = { socket, username };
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

	function getUsernames() {
		return [...clients.values()]
			.filter((client) => client.username)
			.map((client) => client.username);
	}

	function isUsernameTaken(username) {
		const wanted = username.normalize('NFC').toLocaleLowerCase();
		return getUsernames().some(
			(current) => current.normalize('NFC').toLocaleLowerCase() === wanted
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
		isUsernameTaken,
		removeClient,
		get size() {
			return clients.size;
		}
	};
}

module.exports = { createClientRegistry };
