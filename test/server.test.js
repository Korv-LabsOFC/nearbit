const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { randomBytes } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { createServer } = require('../src/server/index');
const { LIMITS } = require('../src/shared/constants');
const { getServerControlFrameByteLength, getServerFrameByteLength } = require('../src/server/websocket');
const MAX_BUFFERED_BYTES = 1024 * 1024;

async function startTestServer(t, options = {}, networkOptions = {}) {
	const { url } = await startTestServerWithHandle(t, options, networkOptions);
	return url;
}

async function startTestServerWithHandle(t, options = {}, {
  listenHost = '127.0.0.1',
  connectHost = listenHost
} = {}) {
  const { server, websocketServer } = createServer(options);
  await new Promise((resolve) => server.listen(0, listenHost, resolve));
  t.after(async () => {
    for (const client of websocketServer.clients) client.terminate();
    websocketServer.close();
    await new Promise((resolve) => server.close(resolve));
  });
  const formattedHost = connectHost.includes(':') ? `[${connectHost}]` : connectHost;
  return { url: `ws://${formattedHost}:${server.address().port}`, websocketServer };
}

function connect(url, options = {}) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, options);
    socket.events = [];
    socket.on('message', (raw) => socket.events.push(JSON.parse(raw.toString())));
    socket.once('open', () => resolve(socket));
    socket.once('error', reject);
  });
}

function connectUnresponsiveWebSocket(url) {
  return new Promise((resolve, reject) => {
    const address = new URL(url);
    const socket = net.createConnection({ host: address.hostname, port: Number(address.port) });
    const closePromise = new Promise((resolveClose) => socket.once('close', resolveClose));
    let response = '';
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new Error('Timed out waiting for a WebSocket upgrade.'));
    }, 2000);
    socket.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(error);
    });
    socket.on('data', function onData(chunk) {
      response += chunk.toString('latin1');
      const headerEnd = response.indexOf('\r\n\r\n');
      if (headerEnd === -1) return;
      socket.removeListener('data', onData);
      clearTimeout(timeout);
      settled = true;
      const statusLine = response.slice(0, response.indexOf('\r\n'));
      if (!/^HTTP\/1\.1 101\b/u.test(statusLine)) {
        socket.destroy();
        reject(new Error(`Unexpected WebSocket upgrade response: ${statusLine}`));
        return;
      }
      resolve({ socket, closePromise });
    });
    socket.once('connect', () => {
      const key = randomBytes(16).toString('base64');
      socket.write([
        'GET / HTTP/1.1',
        `Host: ${address.host}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
        `Origin: http://${address.host}`,
        '',
        ''
      ].join('\r\n'));
    });
  });
}

function rejectedHandshakeStatus(url, headers) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { headers });
    socket.once('unexpected-response', (_request, response) => {
      const status = response.statusCode;
      response.resume();
      socket.terminate();
      resolve(status);
    });
    socket.once('open', () => {
      socket.terminate();
      reject(new Error('Expected the server to reject the WebSocket handshake.'));
    });
    socket.once('error', reject);
  });
}

async function waitFor(socket, type, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = socket.events.find((event) => event.type === type);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${type}; got ${JSON.stringify(socket.events)}`);
}

async function waitForCount(socket, type, count, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = socket.events.filter((event) => event.type === type);
    if (found.length >= count) return found;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${count} ${type} events; got ${JSON.stringify(socket.events)}`);
}

async function waitForWebSocketClientCount(websocketServer, count, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (websocketServer.clients.size !== count && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(websocketServer.clients.size, count, 'WebSocket server client count should settle');
}

function waitForSocketEvent(socket, eventName, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.removeListener(eventName, handleEvent);
      reject(new Error(`Timed out waiting for WebSocket ${eventName}.`));
    }, timeoutMs);
    const handleEvent = (...args) => {
      clearTimeout(timeout);
      resolve(args);
    };
    socket.once(eventName, handleEvent);
  });
}

test('same-host browser origins can connect', async (t) => {
  const url = await startTestServer(t);
  const socket = await connect(url, { headers: { Origin: url.replace(/^ws:/, 'http:') } });
  t.after(() => socket.terminate());

  socket.send(JSON.stringify({ type: 'join', username: 'Ana' }));
  const welcome = await waitFor(socket, 'welcome');
  assert.equal(welcome.username, 'Ana');
  assert.equal(welcome.room, 'geral');
});

test('calculates unmasked server data and control frame bytes', () => {
  assert.equal(getServerFrameByteLength('a'.repeat(125)), 127);
  assert.equal(getServerFrameByteLength('a'.repeat(126)), 130);
  assert.equal(getServerFrameByteLength('a'.repeat(65_535)), 65_539);
  assert.equal(getServerFrameByteLength('a'.repeat(65_536)), 65_546);
  assert.equal(getServerFrameByteLength('é'), 4);
  assert.equal(getServerControlFrameByteLength(Buffer.alloc(0)), 2);
  assert.equal(getServerControlFrameByteLength(Buffer.alloc(125)), 127);
});

test('counts UTF-8 server frame bytes before crossing the cap without affecting another socket', async (t) => {
  const { url, websocketServer } = await startTestServerWithHandle(t);
  const slow = await connect(url);
  const slowServerSocket = [...websocketServer.clients][0];
  const fast = await connect(url);
  t.after(() => [slow, fast].forEach((socket) => socket.terminate()));

  const originalSend = slowServerSocket.send.bind(slowServerSocket);
  const originalTerminate = slowServerSocket.terminate.bind(slowServerSocket);
  let sendCalls = 0;
  let terminateCalls = 0;
  slowServerSocket.send = (...args) => {
    sendCalls += 1;
    return originalSend(...args);
  };
  slowServerSocket.terminate = () => {
    terminateCalls += 1;
    return originalTerminate();
  };

  const expectedError = JSON.stringify({ type: 'error', message: 'A mensagem precisa ser um JSON válido.' });
  const frameBytes = getServerFrameByteLength(expectedError);
  let bufferedAmount = MAX_BUFFERED_BYTES - frameBytes;
  Object.defineProperty(slowServerSocket, 'bufferedAmount', {
    configurable: true,
    get: () => bufferedAmount
  });

  slow.send('{');
  assert.deepEqual(await waitFor(slow, 'error'), JSON.parse(expectedError));
  assert.equal(sendCalls, 1, 'an exact-fit UTF-8 frame is sent');

  bufferedAmount += 1;
  const slowClosed = new Promise((resolve) => slow.once('close', resolve));
  slow.send('{');
  await slowClosed;
  assert.equal(terminateCalls, 1, 'the overflowing frame is rejected before it is queued');
  assert.equal(sendCalls, 1);

  fast.send(JSON.stringify({ type: 'ping' }));
  assert.equal((await waitFor(fast, 'pong')).type, 'pong');
  assert.equal(fast.readyState, WebSocket.OPEN, 'the other socket remains healthy');
});

test('routes protocol pongs through the buffer cap and allows exact fit', async (t) => {
  const { url, websocketServer } = await startTestServerWithHandle(t);
  const slow = await connect(url);
  const fast = await connect(url);
  t.after(() => [slow, fast].forEach((socket) => socket.terminate()));

  const [slowServerSocket] = websocketServer.clients;
  let bufferedAmount = MAX_BUFFERED_BYTES - 127;
  Object.defineProperty(slowServerSocket, 'bufferedAmount', {
    configurable: true,
    get: () => bufferedAmount
  });
  const payload = Buffer.alloc(125, 0x61);
  const exactFitPong = waitForSocketEvent(slow, 'pong');
  slow.ping(payload);
  assert.deepEqual((await exactFitPong)[0], payload);

  bufferedAmount = MAX_BUFFERED_BYTES - 126;
  const slowClosed = waitForSocketEvent(slow, 'close');
  slow.ping(payload);
  await slowClosed;

  const healthyPong = waitForSocketEvent(fast, 'pong');
  fast.ping('healthy');
  assert.deepEqual((await healthyPong)[0], Buffer.from('healthy'));
  assert.equal(fast.readyState, WebSocket.OPEN);
});

test('bounds a burst of 60 protocol pings instead of queuing unaccounted auto-pongs', async (t) => {
  const { url, websocketServer } = await startTestServerWithHandle(t);
  const slow = await connect(url);
  const fast = await connect(url);
  t.after(() => [slow, fast].forEach((socket) => socket.terminate()));

  const [slowServerSocket] = websocketServer.clients;
  let bufferedAmount = MAX_BUFFERED_BYTES - 5 * 127;
  let pongCalls = 0;
  Object.defineProperty(slowServerSocket, 'bufferedAmount', {
    configurable: true,
    get: () => bufferedAmount
  });
  const originalPong = slowServerSocket.pong.bind(slowServerSocket);
  slowServerSocket.pong = (payload, ...args) => {
    pongCalls += 1;
    bufferedAmount += getServerControlFrameByteLength(payload);
    return originalPong(payload, ...args);
  };

  const slowClosed = waitForSocketEvent(slow, 'close');
  const payload = Buffer.alloc(125, 0x62);
  for (let index = 0; index < 60; index += 1) slow.ping(payload);
  await slowClosed;
  assert.equal(pongCalls, 5, 'five maximum-size pongs fill the exact remaining budget');

  const healthyPong = waitForSocketEvent(fast, 'pong');
  fast.ping('healthy');
  assert.deepEqual((await healthyPong)[0], Buffer.from('healthy'));
  assert.equal(fast.readyState, WebSocket.OPEN);
});

test('heartbeat pings use the shared buffer cap and continue for healthy clients', async (t) => {
  const { url, websocketServer } = await startTestServerWithHandle(t, { heartbeatIntervalMs: 500 });
  const slow = await connect(url);
  const healthy = await connect(url);
  t.after(() => [slow, healthy].forEach((socket) => socket.terminate()));

  const [slowServerSocket, healthyServerSocket] = websocketServer.clients;
  Object.defineProperty(slowServerSocket, 'bufferedAmount', {
    configurable: true,
    value: MAX_BUFFERED_BYTES - 1
  });
  const slowClosed = waitForSocketEvent(slow, 'close');
  const healthyPing = waitForSocketEvent(healthy, 'ping');
  const healthyPong = waitForSocketEvent(healthyServerSocket, 'pong');

  const [pingPayload] = await healthyPing;
  assert.equal(pingPayload.length, 0);
  await healthyPong;
  await slowClosed;
  assert.equal(healthy.readyState, WebSocket.OPEN);
});

test('heartbeat terminates unresponsive peers and keeps healthy clients connected', { timeout: 3000 }, async (t) => {
  const { url, websocketServer } = await startTestServerWithHandle(t, {
    heartbeatIntervalMs: 100,
    unjoinedClientTimeoutMs: 5000
  });
  const healthy = await connect(url);
  t.after(() => healthy.terminate());
  const [healthyServerSocket] = websocketServer.clients;
  const healthyPing = waitForSocketEvent(healthy, 'ping', 1000);
  const healthyPong = waitForSocketEvent(healthyServerSocket, 'pong', 1000);
  const { socket: unresponsive, closePromise } = await connectUnresponsiveWebSocket(url);
  t.after(() => unresponsive.destroy());

  let closeTimeout;
  try {
    const timeout = new Promise((_, reject) => {
      closeTimeout = setTimeout(() => reject(new Error('Heartbeat did not terminate the unresponsive peer.')), 1000);
    });
    await Promise.all([healthyPing, healthyPong, Promise.race([closePromise, timeout])]);
  } finally {
    clearTimeout(closeTimeout);
  }

  await waitForWebSocketClientCount(websocketServer, 1);
  assert.equal(healthy.readyState, WebSocket.OPEN);
});

test('rejects WebSocket handshakes from a different host', async (t) => {
  const url = await startTestServer(t);
  const statusCode = await rejectedHandshakeStatus(url, { Origin: 'http://attacker.example' });

  assert.equal(statusCode, 403);
});

test('rejects same-host WebSocket origins from a different scheme', async (t) => {
  const url = await startTestServer(t);
  const statusCode = await rejectedHandshakeStatus(url, {
    Origin: url.replace(/^ws:/, 'https:')
  });

  assert.equal(statusCode, 403);
});

test('ignores forwarded protocol headers from untrusted clients', async (t) => {
  const url = await startTestServer(t);
  const statusCode = await rejectedHandshakeStatus(url, {
    Origin: url.replace(/^ws:/, 'https:'),
    'X-Forwarded-Proto': 'https'
  });

  assert.equal(statusCode, 403);
});

test('accepts HTTPS origins forwarded by an explicitly trusted TLS proxy', async (t) => {
  const url = await startTestServer(t, { trustedProxyAddresses: new Set(['127.0.0.1']) });
  const socket = await connect(url, {
    headers: {
      Origin: url.replace(/^ws:/, 'https:'),
      'X-Forwarded-Proto': 'https'
    }
  });
  t.after(() => socket.terminate());

  socket.send(JSON.stringify({ type: 'join', username: 'Ana' }));
  assert.equal((await waitFor(socket, 'welcome')).username, 'Ana');
});

test('accepts an IPv4-mapped IPv6 peer when its IPv4 address is trusted', async (t) => {
  const url = await startTestServer(t, {
    trustedProxyAddresses: new Set(['127.0.0.1'])
  }, {
    listenHost: '::',
    connectHost: '127.0.0.1'
  });
  const socket = await connect(url, {
    headers: {
      Origin: url.replace(/^ws:/, 'https:'),
      'X-Forwarded-Proto': 'https'
    }
  });
  t.after(() => socket.terminate());

  socket.send(JSON.stringify({ type: 'join', username: 'Ana' }));
  assert.equal((await waitFor(socket, 'welcome')).username, 'Ana');
});

test('matches an IPv4 peer with its equivalent IPv4-mapped IPv6 allowlist entry', async (t) => {
  const url = await startTestServer(t, {
    trustedProxyAddresses: new Set(['::ffff:127.0.0.1'])
  });
  const socket = await connect(url, {
    headers: {
      Origin: url.replace(/^ws:/, 'https:'),
      'X-Forwarded-Proto': 'https'
    }
  });
  t.after(() => socket.terminate());

  socket.send(JSON.stringify({ type: 'join', username: 'Ana' }));
  assert.equal((await waitFor(socket, 'welcome')).username, 'Ana');
});

test('matches equivalent expanded and compressed IPv6 proxy addresses', async (t) => {
  const url = await startTestServer(t, {
    trustedProxyAddresses: new Set(['0:0:0:0:0:0:0:1'])
  }, {
    listenHost: '::1',
    connectHost: '::1'
  });
  const socket = await connect(url, {
    headers: {
      Origin: url.replace(/^ws:/, 'https:'),
      'X-Forwarded-Proto': 'https'
    }
  });
  t.after(() => socket.terminate());

  socket.send(JSON.stringify({ type: 'join', username: 'Ana' }));
  assert.equal((await waitFor(socket, 'welcome')).username, 'Ana');
});

test('does not trust a true IPv6 peer from an IPv4 proxy allowlist', async (t) => {
  const url = await startTestServer(t, {
    trustedProxyAddresses: new Set(['127.0.0.1'])
  }, {
    listenHost: '::',
    connectHost: '::1'
  });
  const statusCode = await rejectedHandshakeStatus(url, {
    Origin: url.replace(/^ws:/, 'https:'),
    'X-Forwarded-Proto': 'https'
  });

  assert.equal(statusCode, 403);
});

test('does not treat proxy CIDR notation as a trusted IP address', async (t) => {
  const url = await startTestServer(t, {
    trustedProxyAddresses: new Set(['127.0.0.0/8'])
  });
  const statusCode = await rejectedHandshakeStatus(url, {
    Origin: url.replace(/^ws:/, 'https:'),
    'X-Forwarded-Proto': 'https'
  });

  assert.equal(statusCode, 403);
});

test('rejects non-object JSON events and keeps the socket usable', async (t) => {
  const url = await startTestServer(t);
  const socket = await connect(url);
  t.after(() => socket.terminate());

  for (const payload of ['null', '[]', '"text"', '42']) socket.send(payload);
  const errors = await waitForCount(socket, 'error', 4);
  assert.deepEqual(errors.map((event) => event.message), Array(4).fill('O payload precisa ser um objeto JSON.'));

  socket.send(JSON.stringify({ type: 'join', username: 'Ana' }));
  assert.equal((await waitFor(socket, 'welcome')).username, 'Ana');
});

test('join flow: welcome, duplicate name rejected, broadcast only to joined', async (t) => {
  const url = await startTestServer(t);
  const ana = await connect(url);
  const lurker = await connect(url);
  const impostor = await connect(url);
  t.after(() => [ana, lurker, impostor].forEach((s) => s.terminate()));

  ana.send(JSON.stringify({ type: 'join', username: 'Ana' }));
  const welcome = await waitFor(ana, 'welcome');
  assert.equal(welcome.username, 'Ana');

  impostor.send(JSON.stringify({ type: 'join', username: 'ana' }));
  const error = await waitFor(impostor, 'error');
  assert.match(error.message, /já está em uso/);

  ana.send(JSON.stringify({ type: 'message', content: 'olá sala' }));
  const message = await waitFor(ana, 'message');
  assert.equal(message.sender, 'Ana');
  assert.equal(message.content, 'olá sala');

  // The lurker never joined, so it must not receive room traffic.
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(lurker.events.filter((e) => e.type === 'message').length, 0);
  assert.equal(lurker.events.filter((e) => e.type === 'user_list').length, 0);
});

test('terminates over-limit WebSocket peers that do not answer the close frame', async (t) => {
  const { server, websocketServer } = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let unresponsiveSocket;
  t.after(async () => {
    unresponsiveSocket?.destroy();
    for (const client of websocketServer.clients) client.terminate();
    websocketServer.close();
    await new Promise((resolve) => server.close(resolve));
  });

  const url = `ws://127.0.0.1:${server.address().port}`;
  const admitted = await Promise.all(Array.from({ length: LIMITS.clients }, () => connect(url)));
  assert.equal(admitted.length, LIMITS.clients);
  await waitForWebSocketClientCount(websocketServer, LIMITS.clients);

  const rejected = await connectUnresponsiveWebSocket(url);
  unresponsiveSocket = rejected.socket;
  let closeTimeout;
  const closedPromptly = await Promise.race([
    rejected.closePromise.then(() => true),
    new Promise((resolve) => { closeTimeout = setTimeout(() => resolve(false), 1000); })
  ]);
  clearTimeout(closeTimeout);

  assert.equal(closedPromptly, true, 'the server should not wait for an over-limit peer to complete the close handshake');
  await waitForWebSocketClientCount(websocketServer, LIMITS.clients);
});

test('terminates a slow client when its outbound buffer reaches the cap', async (t) => {
  const { server, websocketServer } = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    for (const client of websocketServer.clients) client.terminate();
    websocketServer.close();
    await new Promise((resolve) => server.close(resolve));
  });

  const url = `ws://127.0.0.1:${server.address().port}`;
  const slow = await connect(url);
  const fast = await connect(url);
  t.after(() => [slow, fast].forEach((socket) => socket.terminate()));

  slow.send(JSON.stringify({ type: 'join', username: 'Slow' }));
  await waitFor(slow, 'welcome');
  fast.send(JSON.stringify({ type: 'join', username: 'Fast' }));
  await waitFor(fast, 'welcome');

  const serverSockets = Array.from(websocketServer.clients);
  assert.equal(serverSockets.length, 2);
  Object.defineProperty(serverSockets[0], 'bufferedAmount', { value: Number.MAX_SAFE_INTEGER });
  const slowClosed = new Promise((resolve) => {
    const timeout = setTimeout(() => resolve(false), 2000);
    slow.once('close', () => {
      clearTimeout(timeout);
      resolve(true);
    });
  });

  fast.send(JSON.stringify({ type: 'message', content: 'healthy client stays connected' }));
  assert.equal((await waitFor(fast, 'message')).content, 'healthy client stays connected');
  assert.equal(await slowClosed, true);
  assert.equal(fast.readyState, WebSocket.OPEN);
});

test('joined clients receive join and leave system messages while unjoined clients do not', async (t) => {
  const url = await startTestServer(t);
  const ana = await connect(url);
  const bia = await connect(url);
  const lurker = await connect(url);
  t.after(() => [ana, bia, lurker].forEach((socket) => socket.terminate()));

  ana.send(JSON.stringify({ type: 'join', username: 'Ana' }));
  await waitFor(ana, 'welcome');
  assert.equal((await waitFor(ana, 'system')).content, 'Ana entrou na conversa.');

  bia.send(JSON.stringify({ type: 'join', username: 'Bia' }));
  await waitFor(bia, 'welcome');
  const anaJoinNotices = await waitForCount(ana, 'system', 2);
  assert.equal(anaJoinNotices[1].content, 'Bia entrou na conversa.');
  assert.equal((await waitFor(bia, 'system')).content, 'Bia entrou na conversa.');

  const biaClosed = new Promise((resolve) => bia.once('close', resolve));
  bia.close();
  await biaClosed;
  const anaNoticesAfterLeave = await waitForCount(ana, 'system', 3);
  assert.equal(anaNoticesAfterLeave[2].content, 'Bia saiu da conversa.');

  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(lurker.events.filter((event) => event.type === 'system').length, 0);
});

test('rejects Greek usernames that differ only by final sigma casing', async (t) => {
  const url = await startTestServer(t);
  const first = await connect(url);
  const duplicate = await connect(url);
  t.after(() => [first, duplicate].forEach((socket) => socket.terminate()));

  first.send(JSON.stringify({ type: 'join', username: 'ΟΣ' }));
  assert.equal((await waitFor(first, 'welcome')).username, 'ΟΣ');

  duplicate.send(JSON.stringify({ type: 'join', username: 'οσ' }));
  const error = await waitFor(duplicate, 'error');
  assert.match(error.message, /já está em uso/);
});

test('typing bursts do not consume the message rate limit', async (t) => {
  const url = await startTestServer(t);
  const socket = await connect(url);
  t.after(() => socket.terminate());

  socket.send(JSON.stringify({ type: 'join', username: 'Ana' }));
  await waitFor(socket, 'welcome');
  for (let index = 0; index < 60; index += 1) {
    socket.send(JSON.stringify({ type: 'typing', active: true }));
  }
  socket.send(JSON.stringify({ type: 'message', content: 'still within the message quota' }));

  const rateLimitError = await waitFor(socket, 'error');
  assert.match(rateLimitError.message, /Muitos eventos/);
  const message = await waitFor(socket, 'message');
  assert.equal(message.content, 'still within the message quota');
});

test('the message rate limit still allows 60 messages and rejects the next', async (t) => {
  const url = await startTestServer(t);
  const socket = await connect(url);
  t.after(() => socket.terminate());

  socket.send(JSON.stringify({ type: 'join', username: 'Ana' }));
  await waitFor(socket, 'welcome');
  for (let index = 0; index < 61; index += 1) {
    socket.send(JSON.stringify({ type: 'message', content: `message-${index}` }));
  }

  const messages = await waitForCount(socket, 'message', 60);
  assert.equal(messages.length, 60);
  const rateLimitError = await waitFor(socket, 'error');
  assert.match(rateLimitError.message, /Muitos eventos/);
  assert.equal(socket.events.filter((event) => event.type === 'message').length, 60);
});

test('the message rate limit uses monotonic time and resets after its window', { timeout: 5000 }, async (t) => {
  const url = await startTestServer(t);
  let monotonicNow = performance.now();
  t.mock.method(performance, 'now', () => monotonicNow);
  let socket;

  try {
    socket = await connect(url);
    t.after(() => socket.terminate());

    socket.send(JSON.stringify({ type: 'join', username: 'Ana' }));
    await waitFor(socket, 'welcome');
    for (let index = 0; index < 61; index += 1) {
      socket.send(JSON.stringify({ type: 'message', content: `before-reset-${index}` }));
    }

    await waitForCount(socket, 'message', 60);
    assert.match((await waitFor(socket, 'error')).message, /Muitos eventos/);

    let wallClockNow = Date.now();
    t.mock.method(Date, 'now', () => wallClockNow);
    wallClockNow += LIMITS.rateWindowMs + 1;
    const prematureMessage = waitForSocketEvent(socket, 'message', 200);
    socket.send(JSON.stringify({ type: 'message', content: 'after-wall-clock-jump' }));
    await assert.rejects(prematureMessage, /Timed out waiting for WebSocket message/);

    monotonicNow += LIMITS.rateWindowMs + 1;
    wallClockNow -= (LIMITS.rateWindowMs * 2) + 2;
    const messagePromise = waitForSocketEvent(socket, 'message');
    socket.send(JSON.stringify({ type: 'message', content: 'after-reset' }));
    const [raw] = await messagePromise;
    const resumedMessage = JSON.parse(raw.toString());
    assert.equal(resumedMessage.type, 'message');
    assert.equal(resumedMessage.content, 'after-reset');
    assert.equal(socket.events.filter((event) => event.type === 'error').length, 1);
  } finally {
    t.mock.restoreAll();
  }
});

test('rate-limit errors are sent once per quota during a burst', async (t) => {
  const url = await startTestServer(t);
  const socket = await connect(url);
  t.after(() => socket.terminate());

  socket.send(JSON.stringify({ type: 'join', username: 'Ana' }));
  await waitFor(socket, 'welcome');
  for (let index = 0; index < 70; index += 1) {
    socket.send(JSON.stringify({ type: 'ping' }));
  }
  await waitForCount(socket, 'pong', 59);
  await waitForCount(socket, 'error', 1);

  for (let index = 0; index < 70; index += 1) {
    socket.send(JSON.stringify({ type: 'message', content: `burst-${index}` }));
  }
  await waitForCount(socket, 'message', 60);
  await waitForCount(socket, 'error', 2);
  await new Promise((resolve) => setTimeout(resolve, 100));

  assert.equal(socket.events.filter((event) => event.type === 'error').length, 2);
  assert.equal(socket.events.filter((event) => event.type === 'pong').length, 59);
  assert.equal(socket.events.filter((event) => event.type === 'message').length, 60);
});

test('health endpoint responds with security headers', async (t) => {
  const url = await startTestServer(t);
  const response = await fetch(url.replace('ws://', 'http://') + '/health');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-security-policy'), "default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; frame-ancestors 'none'");
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(response.headers.get('x-powered-by'), null);
  const body = await response.json();
  assert.equal(body.status, 'ok');
});

test('serves the browser time helper as JavaScript', async (t) => {
  const url = await startTestServer(t);
  const response = await fetch(url.replace('ws://', 'http://') + '/js/time.mjs');

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /javascript/);
});

test('serves the grapheme helper and disables UTF-16 maxlength on text fields', async (t) => {
  const url = await startTestServer(t);
  const baseUrl = url.replace('ws://', 'http://');
  const [helperResponse, pageResponse] = await Promise.all([
    fetch(`${baseUrl}/js/graphemes.js`),
    fetch(baseUrl)
  ]);
  const helper = await helperResponse.text();
  const page = await pageResponse.text();

  assert.equal(helperResponse.status, 200);
  assert.match(helperResponse.headers.get('content-type') || '', /javascript/);
  assert.match(helper, /Intl\.Segmenter/);
  assert.equal(pageResponse.status, 200);
  assert.match(page, /data-max-graphemes="24"/);
  assert.match(page, /data-max-graphemes="500"/);
  assert.doesNotMatch(page, /maxlength=/i);
});

test('enforces the message limit by grapheme clusters over WebSocket', async (t) => {
  const url = await startTestServer(t);
  const socket = await connect(url);
  t.after(() => socket.terminate());

  socket.send(JSON.stringify({ type: 'join', username: 'Ana' }));
  await waitFor(socket, 'welcome');

  const family = '👨‍👩‍👧‍👦';
  const maximumContent = family.repeat(500);
  socket.send(JSON.stringify({ type: 'message', content: maximumContent }));
  assert.equal((await waitFor(socket, 'message')).content, maximumContent);

  socket.send(JSON.stringify({ type: 'message', content: `${maximumContent}${family}` }));
  assert.match((await waitFor(socket, 'error')).message, /500/);
});

test('new clients receive only the latest 50 messages from the current session', async (t) => {
  const url = await startTestServer(t);
  const sender = await connect(url);
  const newcomer = await connect(url);
  t.after(() => [sender, newcomer].forEach((socket) => socket.terminate()));

  sender.send(JSON.stringify({ type: 'join', username: 'Ana' }));
  await waitFor(sender, 'welcome');
  for (let index = 0; index < 51; index += 1) {
    sender.send(JSON.stringify({ type: 'message', content: `msg-${index}` }));
  }
  await waitForCount(sender, 'message', 51);

  newcomer.send(JSON.stringify({ type: 'join', username: 'Bia' }));
  await waitFor(newcomer, 'welcome');
  const replay = await waitForCount(newcomer, 'message', 50);

  const welcomeIndex = newcomer.events.findIndex((event) => event.type === 'welcome');
  const firstReplayIndex = newcomer.events.findIndex((event) => event.type === 'message');
  assert.deepEqual(replay.map((message) => message.content), Array.from({ length: 50 }, (_, index) => `msg-${index + 1}`));
  assert.ok(firstReplayIndex > welcomeIndex);
  assert.ok(replay.every((message) => Number.isFinite(Date.parse(message.timestamp))));
});

test('named rooms isolate messages, typing, presence, system events, and history', async (t) => {
  const url = await startTestServer(t);
  const ana = await connect(url);
  const bia = await connect(url);
  const caio = await connect(url);
  const dora = await connect(url);
  const eva = await connect(url);
  const sockets = [ana, bia, caio, dora, eva];
  t.after(() => sockets.forEach((socket) => socket.terminate()));

  ana.send(JSON.stringify({ type: 'join', username: 'Ana', room: 'Projeto' }));
  assert.equal((await waitFor(ana, 'welcome')).room, 'Projeto');
  await waitFor(ana, 'system');
  await waitFor(ana, 'user_list');

  bia.send(JSON.stringify({ type: 'join', username: 'Bia', room: 'Outro' }));
  assert.equal((await waitFor(bia, 'welcome')).room, 'Outro');
  await waitFor(bia, 'system');
  await waitFor(bia, 'user_list');

  caio.send(JSON.stringify({ type: 'join', username: 'Caio', room: 'projeto' }));
  assert.equal((await waitFor(caio, 'welcome')).room, 'Projeto');
  await waitForCount(ana, 'system', 2);
  await waitForCount(ana, 'user_list', 2);
  await waitFor(caio, 'user_list');
  await new Promise((resolve) => setTimeout(resolve, 50));

  assert.deepEqual(ana.events.filter((event) => event.type === 'user_list').at(-1).users, ['Ana', 'Caio']);
  assert.deepEqual(bia.events.filter((event) => event.type === 'user_list').map((event) => event.users), [['Bia']]);
  assert.deepEqual(bia.events.filter((event) => event.type === 'system').map((event) => event.content), ['Bia entrou na conversa.']);

  ana.send(JSON.stringify({ type: 'message', content: 'Mensagem do projeto' }));
  assert.equal((await waitFor(ana, 'message')).content, 'Mensagem do projeto');
  assert.equal((await waitFor(caio, 'message')).content, 'Mensagem do projeto');
  bia.send(JSON.stringify({ type: 'message', content: 'Mensagem de outro' }));
  assert.equal((await waitFor(bia, 'message')).content, 'Mensagem de outro');

  ana.send(JSON.stringify({ type: 'typing', active: true }));
  assert.equal((await waitFor(caio, 'typing')).sender, 'Ana');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(ana.events.some((event) => event.type === 'message' && event.content === 'Mensagem de outro'), false);
  assert.equal(bia.events.some((event) => event.type === 'typing'), false);

  const caioClosed = new Promise((resolve) => caio.once('close', resolve));
  caio.close();
  await caioClosed;
  await waitForCount(ana, 'system', 3);
  await waitForCount(ana, 'user_list', 3);
  assert.deepEqual(ana.events.filter((event) => event.type === 'system').map((event) => event.content), [
    'Ana entrou na conversa.', 'Caio entrou na conversa.', 'Caio saiu da conversa.'
  ]);

  const anaClosed = new Promise((resolve) => ana.once('close', resolve));
  ana.close();
  await anaClosed;

  dora.send(JSON.stringify({ type: 'join', username: 'Dora', room: 'PROJETO' }));
  assert.equal((await waitFor(dora, 'welcome')).room, 'Projeto');
  assert.deepEqual((await waitForCount(dora, 'message', 1)).map((event) => event.content), ['Mensagem do projeto']);

  eva.send(JSON.stringify({ type: 'join', username: 'Eva', room: 'outro' }));
  assert.equal((await waitFor(eva, 'welcome')).room, 'Outro');
  assert.deepEqual((await waitForCount(eva, 'message', 1)).map((event) => event.content), ['Mensagem de outro']);
});

test('room names compare Greek final sigma like ordinary sigma', async (t) => {
  const url = await startTestServer(t);
  const first = await connect(url);
  const second = await connect(url);
  t.after(() => [first, second].forEach((socket) => socket.terminate()));

  first.send(JSON.stringify({ type: 'join', username: 'Sigma1', room: 'ΟΣ' }));
  assert.equal((await waitFor(first, 'welcome')).room, 'ΟΣ');
  await waitFor(first, 'system');
  await waitFor(first, 'user_list');

  second.send(JSON.stringify({ type: 'join', username: 'Sigma2', room: 'οσ' }));
  assert.equal((await waitFor(second, 'welcome')).room, 'ΟΣ');
  await waitForCount(first, 'system', 2);
  const lists = await waitForCount(first, 'user_list', 2);
  assert.deepEqual(lists.at(-1).users, ['Sigma1', 'Sigma2']);
});

test('usernames remain globally unique across different rooms', async (t) => {
  const url = await startTestServer(t);
  const first = await connect(url);
  const duplicate = await connect(url);
  t.after(() => [first, duplicate].forEach((socket) => socket.terminate()));

  first.send(JSON.stringify({ type: 'join', username: 'MesmoNome', room: 'um' }));
  await waitFor(first, 'welcome');
  duplicate.send(JSON.stringify({ type: 'join', username: 'mesmonome', room: 'dois' }));
  assert.match((await waitFor(duplicate, 'error')).message, /já está em uso/);
});

test('room limit rejects a new active room but reuses an inactive slot', async (t) => {
  const url = await startTestServer(t);
  const sockets = [];
  t.after(() => sockets.forEach((socket) => socket.terminate()));

  for (let index = 0; index < LIMITS.roomCount; index += 1) {
    const socket = await connect(url);
    sockets.push(socket);
    const room = index === 0 ? 'geral' : `bounded-${index}`;
    socket.send(JSON.stringify({ type: 'join', username: `Bound${index}`, ...(index === 0 ? {} : { room }) }));
    assert.equal((await waitFor(socket, 'welcome')).room, room);
  }

  const defaultJoiner = await connect(url);
  sockets.push(defaultJoiner);
  defaultJoiner.send(JSON.stringify({ type: 'join', username: 'DefaultExtra' }));
  assert.equal((await waitFor(defaultJoiner, 'welcome')).room, 'geral');

  const overflow = await connect(url);
  sockets.push(overflow);
  const overflowJoin = JSON.stringify({ type: 'join', username: 'Overflow', room: 'extra' });
  overflow.send(overflowJoin);
  assert.match((await waitFor(overflow, 'error')).message, /limite de salas ativas/);

  const inactiveRoomClosed = new Promise((resolve) => sockets[1].once('close', resolve));
  sockets[1].close();
  await inactiveRoomClosed;
  overflow.send(overflowJoin);
  assert.equal((await waitFor(overflow, 'welcome')).room, 'extra');
});

test('terminates WebSocket clients that never join within the timeout', async (t) => {
  const url = await startTestServer(t, { unjoinedClientTimeoutMs: 200 });
  const socket = await connect(url);
  const closed = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Unjoined WebSocket was not terminated.')), 2000);
    socket.once('close', (code) => {
      clearTimeout(timeout);
      resolve(code);
    });
  });

  assert.equal(await closed, 1006);
});

test('closes active WebSocket sessions gracefully on SIGTERM', async (t) => {
	let serverOutput = '';
	let serverError = '';
	const entry = require.resolve('../src/server/index');
	const child = spawn(process.execPath, ['-e', `require(${JSON.stringify(entry)}).startServer()`], {
		env: { ...process.env, HOST: '127.0.0.1', PORT: '0' },
		stdio: ['ignore', 'pipe', 'pipe']
	});
	child.stdout.setEncoding('utf8');
	child.stderr.setEncoding('utf8');
	child.stderr.on('data', (chunk) => { serverError += chunk; });
	t.after(() => {
		if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
	});

	const port = await new Promise((resolve, reject) => {
		const timeout = setTimeout(() => {
			cleanup();
			reject(new Error(`Server did not start. stdout=${serverOutput}; stderr=${serverError}`));
		}, 5000);
		const cleanup = () => {
			clearTimeout(timeout);
			child.stdout.off('data', onOutput);
			child.off('error', onError);
			child.off('exit', onExit);
		};
		const onOutput = (chunk) => {
			serverOutput += chunk;
			const match = /Nearbit disponível em http:\/\/localhost:(\d+)/u.exec(serverOutput);
			if (match) {
				cleanup();
				resolve(Number(match[1]));
			}
		};
		const onError = (error) => {
			cleanup();
			reject(error);
		};
		const onExit = (code, signal) => {
			cleanup();
			reject(new Error(`Server exited before starting (${code ?? signal}). stderr=${serverError}`));
		};
		child.stdout.on('data', onOutput);
		child.once('error', onError);
		child.once('exit', onExit);
	});

	const socket = await connect(`ws://127.0.0.1:${port}`);
	t.after(() => socket.terminate());
	socket.send(JSON.stringify({ type: 'join', username: 'Graceful' }));
	await waitFor(socket, 'welcome');
	const socketClosed = waitForSocketEvent(socket, 'close', 2500);
	const processClosed = new Promise((resolve, reject) => {
		const timeout = setTimeout(() => reject(new Error('Server did not finish shutdown within 2.5 seconds.')), 2500);
		child.once('exit', (code, signal) => {
			clearTimeout(timeout);
			resolve({ code, signal });
		});
	});
	const shutdownStartedAt = Date.now();
	child.kill('SIGTERM');
	const [[code, reason], exit] = await Promise.all([socketClosed, processClosed]);

	assert.equal(code, 1001);
	assert.equal(reason.toString(), 'Server shutting down');
	assert.deepEqual(exit, { code: 0, signal: null });
	assert.ok(Date.now() - shutdownStartedAt < 2500);
});

test('joining before the timeout keeps a WebSocket connection open', async (t) => {
  const url = await startTestServer(t, { unjoinedClientTimeoutMs: 100 });
  const socket = await connect(url);
  t.after(() => socket.terminate());
  socket.send(JSON.stringify({ type: 'join', username: 'Ana' }));

  await waitFor(socket, 'welcome');
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(socket.readyState, WebSocket.OPEN);
});
