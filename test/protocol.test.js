const test = require('node:test');
const assert = require('node:assert/strict');
const { countGraphemes, truncateGraphemes } = require('../public/js/graphemes');
const { parseClientMessage } = require('../src/server/protocol');

test('accepts a valid join event', () => {
  assert.deepEqual(parseClientMessage('{"type":"join","username":" Ana "}'), {
    value: { type: 'join', username: 'Ana' }
  });
});

test('rejects invisible bidirectional formatting controls in usernames', () => {
  const result = parseClientMessage(JSON.stringify({ type: 'join', username: 'Ana\u061c' }));

  assert.equal(result.error, 'O nome de usuário contém caracteres não permitidos.');
});

test('rejects invisible word joiners in usernames without changing valid messages', () => {
  const result = parseClientMessage(JSON.stringify({ type: 'join', username: 'A\u2060na' }));

  assert.equal(result.error, 'O nome de usuário contém caracteres não permitidos.');
  assert.deepEqual(parseClientMessage(JSON.stringify({ type: 'message', content: 'A\u2060na' })), {
    value: { type: 'message', content: 'A\u2060na' }
  });
});

test('rejects soft hyphens in usernames without changing valid messages', () => {
  const result = parseClientMessage(JSON.stringify({ type: 'join', username: 'A\u00adna' }));

  assert.equal(result.error, 'O nome de usuário contém caracteres não permitidos.');
  assert.deepEqual(parseClientMessage(JSON.stringify({ type: 'message', content: 'A\u00adna' })), {
    value: { type: 'message', content: 'A\u00adna' }
  });
});

test('rejects malformed JSON and oversized messages', () => {
  assert.equal(parseClientMessage('{bad').error, 'A mensagem precisa ser um JSON válido.');
  const maximumContent = 'x'.repeat(500);
  assert.deepEqual(parseClientMessage(JSON.stringify({ type: 'message', content: maximumContent })), {
    value: { type: 'message', content: maximumContent }
  });
  const content = 'x'.repeat(501);
  assert.match(parseClientMessage(JSON.stringify({ type: 'message', content })).error, /500/);
});

test('counts visible grapheme clusters rather than UTF-16 code units', () => {
  const family = '👨‍👩‍👧‍👦';
  assert.equal(countGraphemes(family), 1);
  assert.equal(countGraphemes('e\u0301'), 1);
  assert.equal(truncateGraphemes(`${family}a`, 1), family);
});

test('allows usernames up to 24 visible characters, including emoji', () => {
  const username = '😀'.repeat(24);
  assert.equal(username.length, 48);
  assert.deepEqual(parseClientMessage(JSON.stringify({ type: 'join', username })), {
    value: { type: 'join', username }
  });
  assert.match(parseClientMessage(JSON.stringify({ type: 'join', username: '😀'.repeat(25) })).error, /24/);
});

test('allows messages up to 500 visible family-emoji sequences', () => {
  const content = '👨‍👩‍👧‍👦'.repeat(500);
  assert.equal(countGraphemes(content), 500);
  assert.equal(content.length > 500, true);
  assert.deepEqual(parseClientMessage(JSON.stringify({ type: 'message', content })), {
    value: { type: 'message', content }
  });
  assert.match(parseClientMessage(JSON.stringify({ type: 'message', content: `${content}👨‍👩‍👧‍👦` })).error, /500/);
});

test('rejects unknown event types', () => {
  assert.equal(parseClientMessage('{"type":"admin"}').error, 'Tipo de evento desconhecido.');
});
