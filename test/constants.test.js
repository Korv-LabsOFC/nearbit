const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { LIMITS, parseHost, parsePort } = require('../src/shared/constants');

test('uses the default port when PORT is missing or blank', () => {
  assert.equal(parsePort(undefined), 5050);
  assert.equal(parsePort(''), 5050);
  assert.equal(parsePort('   '), 5050);
  assert.equal(parsePort('\t  \n'), 5050);
});

test('uses the default host when HOST is missing or blank', () => {
  assert.equal(parseHost(undefined), '0.0.0.0');
  assert.equal(parseHost(''), '0.0.0.0');
  assert.equal(parseHost('   '), '0.0.0.0');
  assert.equal(parseHost('\t  \n'), '0.0.0.0');
});

test('trims configured HOST values without changing the selected host', () => {
  assert.equal(parseHost(' 127.0.0.1 '), '127.0.0.1');
  assert.equal(parseHost('localhost'), 'localhost');
});

test('accepts valid port values, including port zero', () => {
  assert.equal(parsePort('0'), 0);
  assert.equal(parsePort('5050'), 5050);
  assert.equal(parsePort('65535'), 65535);
});

test('falls back to the default for invalid or out-of-range ports', () => {
  assert.equal(parsePort('not-a-port'), 5050);
  assert.equal(parsePort('-1'), 5050);
  assert.equal(parsePort('65536'), 5050);
});

test('exposes the server WebSocket payload limit to the browser message form', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const messageInput = /<input\b[^>]*\bid="message-input"[^>]*>/u.exec(html)?.[0];
  assert.ok(messageInput, 'message input exists in the page');
  const payloadLimit = /data-max-payload-bytes="(\d+)"/u.exec(messageInput);
  assert.ok(payloadLimit, 'message input exposes its byte limit');
  assert.equal(Number(payloadLimit[1]), LIMITS.payloadBytes);
});
