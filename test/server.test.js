const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { createServer } = require('../src/server/index');

async function startTestServer(t) {
  const { server, websocketServer } = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    for (const client of websocketServer.clients) client.terminate();
    websocketServer.close();
    await new Promise((resolve) => server.close(resolve));
  });
  return `ws://127.0.0.1:${server.address().port}`;
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.events = [];
    socket.on('message', (raw) => socket.events.push(JSON.parse(raw.toString())));
    socket.once('open', () => resolve(socket));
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

test('health endpoint responds', async (t) => {
  const url = await startTestServer(t);
  const response = await fetch(url.replace('ws://', 'http://') + '/health');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  const body = await response.json();
  assert.equal(body.status, 'ok');
});

test('serves the browser time helper as JavaScript', async (t) => {
  const url = await startTestServer(t);
  const response = await fetch(url.replace('ws://', 'http://') + '/js/time.mjs');

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /javascript/);
});
