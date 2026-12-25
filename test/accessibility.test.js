const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const layoutCss = readFileSync(require.resolve('../public/css/layout.css'), 'utf8');

test('text inputs expose a visible keyboard focus indicator', () => {
	const focusRule = /\.input-row input:focus-visible\s*,\s*\.message-form input:focus-visible\s*\{[^}]*\}/u.exec(layoutCss);
	assert.ok(focusRule, 'join and message inputs should share a :focus-visible rule');
	assert.match(focusRule[0], /outline:\s*2px solid var\(--accent-dark\)/u);
	assert.match(focusRule[0], /outline-offset:\s*2px/u);
});
