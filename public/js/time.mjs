const DEFAULT_LOCALE = 'pt-BR';
const TIME_OPTIONS = { hour: '2-digit', minute: '2-digit' };

export function formatMessageTime(timestamp, locale = globalThis.navigator?.language ?? DEFAULT_LOCALE) {
	if (!timestamp) return '';

	const date = new Date(timestamp);
	if (Number.isNaN(date.getTime())) return '';

	try {
		return new Intl.DateTimeFormat(locale, TIME_OPTIONS).format(date);
	} catch (error) {
		if (!(error instanceof RangeError)) throw error;
		return new Intl.DateTimeFormat(DEFAULT_LOCALE, TIME_OPTIONS).format(date);
	}
}
