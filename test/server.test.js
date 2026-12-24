const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { createServer } = require('../src/server/index');

async function startTestServer(t, options = {}, {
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
  return `ws://${formattedHost}:${server.address().port}`;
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

test('same-host browser origins can connect', async (t) => {
  const url = await startTestServer(t);
  const socket = await connect(url, { headers: { Origin: url.replace(/^ws:/, 'http:') } });
  t.after(() => socket.terminate());

  socket.send(JSON.stringify({ type: 'join', username: 'Ana' }));
  assert.equal((await waitFor(socket, 'welcome')).username, 'Ana');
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

test('joining before the timeout keeps a WebSocket connection open', async (t) => {
  const url = await startTestServer(t, { unjoinedClientTimeoutMs: 100 });
  const socket = await connect(url);
  t.after(() => socket.terminate());
  socket.send(JSON.stringify({ type: 'join', username: 'Ana' }));

  await waitFor(socket, 'welcome');
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(socket.readyState, WebSocket.OPEN);
});
