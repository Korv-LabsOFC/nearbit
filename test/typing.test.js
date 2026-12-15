const test = require('node:test');
const assert = require('node:assert/strict');

const getTypingTools = () => import('../public/js/typing.mjs');

test('shows no typing label when nobody is typing', async () => {
	const { formatTypingUsers } = await getTypingTools();
	assert.equal(formatTypingUsers([]), '');
});

test('uses singular wording for one participant', async () => {
	const { formatTypingUsers } = await getTypingTools();
	assert.equal(formatTypingUsers(['Ana']), 'Ana está escrevendo...');
});

test('joins two and multiple participant names naturally', async () => {
	const { formatTypingUsers } = await getTypingTools();
	assert.equal(formatTypingUsers(['Ana', 'Bia']), 'Ana e Bia estão escrevendo...');
	assert.equal(formatTypingUsers(['Ana', 'Bia', 'Caio']), 'Ana, Bia e Caio estão escrevendo...');
});

test('removes duplicate and blank names from the label', async () => {
	const { formatTypingUsers } = await getTypingTools();
	assert.equal(formatTypingUsers(['Ana', 'Ana', '  ', 'Bia']), 'Ana e Bia estão escrevendo...');
});

test('deactivating one participant keeps the other typers active', async () => {
	const { updateTypingUsers } = await getTypingTools();
	const users = new Set();

	updateTypingUsers(users, 'Ana', true);
	updateTypingUsers(users, 'Bia', true);
	updateTypingUsers(users, 'Ana', false);

	assert.deepEqual([...users], ['Bia']);
});
