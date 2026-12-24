const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { countGraphemes, truncateGraphemes } = require('../public/js/graphemes');
const { parseClientMessage } = require('../src/server/protocol');
const graphemesSource = readFileSync(require.resolve('../public/js/graphemes'), 'utf8');

function createUtilitiesWithoutSegmenter() {
  const sandbox = { Intl: { Segmenter: undefined }, module: { exports: {} } };
  runInNewContext(graphemesSource, sandbox);
  return sandbox.module.exports;
}

test('accepts a valid join event', () => {
  assert.deepEqual(parseClientMessage('{"type":"join","username":" Ana "}'), {
    value: { type: 'join', username: 'Ana' }
  });
});

test('accepts an optional room name and normalizes it independently', () => {
  assert.deepEqual(parseClientMessage(JSON.stringify({
    type: 'join', username: 'Ana', room: '  Cafe\u0301 A  '
  })), {
    value: { type: 'join', username: 'Ana', room: 'Café A' }
  });
});

test('rejects empty, unsafe, unsupported, and oversized room names', () => {
  for (const room of ['  ', 'Sala\u202e', 'Sala/Privada']) {
    assert.match(parseClientMessage(JSON.stringify({ type: 'join', username: 'Ana', room })).error, /sala/i);
  }
  assert.match(parseClientMessage(JSON.stringify({ type: 'join', username: 'Ana', room: 'a'.repeat(25) })).error, /24/);
});

test('rejects username controls even when they appear at trimmed edges', () => {
  const invalidUsernames = ['\tAna', 'Ana\n', '\uFEFFAna', 'Ana\uFEFF'];

  for (const username of invalidUsernames) {
    assert.equal(
      parseClientMessage(JSON.stringify({ type: 'join', username })).error,
      'O nome de usuário contém caracteres não permitidos.',
      JSON.stringify(username)
    );
  }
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

test('fallback counts and truncates grapheme clusters without Intl.Segmenter', () => {
  const { countGraphemes: count, truncateGraphemes: truncate } = createUtilitiesWithoutSegmenter();
  const family = '👨‍👩‍👧‍👦';
  const flag = '🇧🇷';
  const accentedLetter = 'e\u0301';
  const modifiedEmoji = '👩🏽‍💻';
  const text = `${family}a${flag}${accentedLetter}${modifiedEmoji}`;

  for (const cluster of [family, flag, accentedLetter, modifiedEmoji, '1️⃣', '각', '\r\n', 'क्ष', 'क्‍ष']) {
    assert.equal(count(cluster), 1, `expected ${JSON.stringify(cluster)} to be one grapheme`);
  }
  assert.equal(count('🇧🇷🇺'), 2);
  assert.equal(count('a🏽'), 1);
  assert.equal(count('नमस्ते'), 3);
  assert.equal(count('क्a'), 2);
  assert.equal(count('क्अ'), 2);
  assert.equal(count(text), 5);
  assert.equal(truncate(text, 4), `${family}a${flag}${accentedLetter}`);
  assert.equal(truncate(text, 0), '');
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
