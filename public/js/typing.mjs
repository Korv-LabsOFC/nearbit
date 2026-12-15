export function updateTypingUsers(users, sender, active) {
	if (active) users.add(sender);
	else users.delete(sender);
	return users;
}

export function formatTypingUsers(users) {
	const names = [...new Set(users ?? [])]
		.filter((name) => typeof name === 'string' && name.trim());

	if (names.length === 0) return '';
	if (names.length === 1) return `${names[0]} está escrevendo...`;
	if (names.length === 2) return `${names[0]} e ${names[1]} estão escrevendo...`;

	return `${names.slice(0, -1).join(', ')} e ${names.at(-1)} estão escrevendo...`;
}
