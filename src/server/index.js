const express = require('express');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { HOST, PORT } = require('../shared/constants');
const { attachWebSocketServer } = require('./websocket');

function createServer(options = {}) {
	const app = express();
	const publicDirectory = path.resolve(__dirname, '../../public');

	app.disable('x-powered-by');
	app.use((_request, response, next) => {
		response.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; frame-ancestors 'none'");
		response.setHeader('X-Frame-Options', 'DENY');
		response.setHeader('X-Content-Type-Options', 'nosniff');
		response.setHeader('Referrer-Policy', 'no-referrer');
		next();
	});
	app.use(express.static(publicDirectory));
	app.get('/health', (_request, response) => response.json({ status: 'ok', service: 'nearbit' }));

	const server = http.createServer(app);
	const websocketServer = attachWebSocketServer(server, options);

	return { app, server, websocketServer };
}

function lanAddresses() {
	return Object.values(os.networkInterfaces())
		.flat()
		.filter((entry) => entry && entry.family === 'IPv4' && !entry.internal)
		.map((entry) => entry.address);
}

function startServer() {
	const { server, websocketServer } = createServer();
	server.on('error', (error) => {
		console.error(`Nearbit não conseguiu ouvir em ${HOST}:${PORT} (${error.code || error.message}).`);
		process.exitCode = 1;
	});
	server.listen(PORT, HOST, () => {
		const { port } = server.address();
		console.log(`Nearbit disponível em http://localhost:${port}`);
		for (const address of lanAddresses()) {
			console.log(`Na rede local: http://${address}:${port}`);
		}
	});
	const shutdown = () => {
		websocketServer.close();
		for (const client of websocketServer.clients) {
			client.close(1001, 'Server shutting down');
		}
		server.close(() => process.exit(0));
		setTimeout(() => process.exit(0), 3000).unref();
	};
	process.once('SIGINT', shutdown);
	process.once('SIGTERM', shutdown);
	return server;
}

if (require.main === module) startServer();

module.exports = { createServer, startServer };
