const { LIMITS, MESSAGE_TYPES } = require('../shared/constants');
const { countGraphemes } = require('../../public/js/graphemes');

function parseClientMessage(raw) {
	let payload;

	try {
		payload = JSON.parse(raw.toString());
	} catch {
		return { error: 'A mensagem precisa ser um JSON válido.' };
	}

	if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
		return { error: 'O payload precisa ser um objeto JSON.' };
	}

	switch (payload.type) {
			case MESSAGE_TYPES.JOIN: {
				const usernameResult = validateText(payload.username, LIMITS.username, 'username', 'nome de usuário');
				if (usernameResult.error || !Object.hasOwn(payload, 'room')) return usernameResult;

				const roomResult = validateRoomName(payload.room);
				if (roomResult.error) return roomResult;
				return { value: { ...usernameResult.value, room: roomResult.value } };
			}
		case MESSAGE_TYPES.MESSAGE:
			return validateText(payload.content, LIMITS.message, 'content', 'mensagem');
		case MESSAGE_TYPES.TYPING:
			return typeof payload.active === 'boolean'
				? { value: { type: MESSAGE_TYPES.TYPING, active: payload.active } }
				: { error: 'O estado de digitação precisa ser booleano.' };
		case MESSAGE_TYPES.PING:
			return { value: { type: MESSAGE_TYPES.PING } };
		default:
			return { error: 'Tipo de evento desconhecido.' };
	}
}

const UNSAFE_USERNAME_CHARS = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/u;
const UNSAFE_ROOM_CHARS = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/u;
const ROOM_NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]*$/u;

function validateText(value, maxLength, field, label) {
	if (typeof value !== 'string') return { error: `O ${label} precisa ser texto.` };

	const normalizedValue = value.normalize('NFC');
	if (field === 'username' && UNSAFE_USERNAME_CHARS.test(normalizedValue)) {
		return { error: 'O nome de usuário contém caracteres não permitidos.' };
	}
	const text = normalizedValue.trim();
	if (!text) return { error: `O ${label} não pode ficar vazio.` };
	if (countGraphemes(text) > maxLength) return { error: `O ${label} pode ter no máximo ${maxLength} caracteres.` };

	return { value: { type: field === 'content' ? MESSAGE_TYPES.MESSAGE : MESSAGE_TYPES.JOIN, [field]: text } };
}

function validateRoomName(value) {
	if (typeof value !== 'string') return { error: 'O nome da sala precisa ser texto.' };

	const normalizedValue = value.normalize('NFC');
	if (UNSAFE_ROOM_CHARS.test(normalizedValue)) return { error: 'O nome da sala contém caracteres não permitidos.' };
	const text = normalizedValue.trim();
	if (!text) return { error: 'O nome da sala não pode ficar vazio.' };
	if (!ROOM_NAME_PATTERN.test(text)) return { error: 'A sala só pode usar letras, números, espaços, ponto, hífen e sublinhado.' };
	if (countGraphemes(text) > LIMITS.roomName) return { error: `O nome da sala pode ter no máximo ${LIMITS.roomName} caracteres.` };

	return { value: text };
}

function serialize(type, data = {}) {
	return JSON.stringify({ type, ...data });
}

module.exports = { parseClientMessage, serialize };
