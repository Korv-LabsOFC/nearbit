const test = require('node:test');
const assert = require('node:assert/strict');

const timestamp = '2026-12-15T15:00:00.000Z';
const timeOptions = { hour: '2-digit', minute: '2-digit' };

test('uses the preferred browser locale by default', async () => {
	const { formatMessageTime } = await import('../public/js/time.mjs');
	const locale = globalThis.navigator?.language ?? 'pt-BR';
	const expected = new Intl.DateTimeFormat(locale, timeOptions).format(new Date(timestamp));

	assert.equal(formatMessageTime(timestamp), expected);
});

test('formats a timestamp using an explicit locale', async () => {
	const { formatMessageTime } = await import('../public/js/time.mjs');
	const expected = new Intl.DateTimeFormat('en-GB', timeOptions).format(new Date(timestamp));

	assert.equal(formatMessageTime(timestamp, 'en-GB'), expected);
});

test('returns an empty label for missing or invalid timestamps', async () => {
	const { formatMessageTime } = await import('../public/js/time.mjs');

	assert.equal(formatMessageTime(''), '');
	assert.equal(formatMessageTime('not-a-date'), '');
});

test('falls back to Brazilian Portuguese for an invalid locale', async () => {
	const { formatMessageTime } = await import('../public/js/time.mjs');
	const expected = new Intl.DateTimeFormat('pt-BR', timeOptions).format(new Date(timestamp));

	assert.equal(formatMessageTime(timestamp, 'invalid_locale!'), expected);
});
