(function exposeNearbitText(root, createUtilities) {
	const utilities = createUtilities();
	root.NearbitText = utilities;
	if (typeof module === 'object' && module.exports) {
		module.exports = utilities;
	}
})(globalThis, function createUtilities() {
	const segmenter = typeof Intl.Segmenter === 'function'
		? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
		: null;

	const GRAPHEME_EXTEND = /\p{Grapheme_Extend}/u;
	const EMOJI_MODIFIER = /\p{Emoji_Modifier}/u;
	const SPACING_MARK = /\p{Spacing_Mark}/u;
	const REGIONAL_INDICATOR = /\p{Regional_Indicator}/u;
	const EXTENDED_PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
	const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
	const INDIC_CONSONANT = /[\u0915-\u0939\u0958-\u095f\u0995-\u09b9\u09dc-\u09df\u09f0-\u09f1\u0a15-\u0a39\u0a59-\u0a5c\u0a5e\u0a95-\u0ab9\u0af9\u0b15-\u0b39\u0b5c-\u0b5d\u0b5f\u0b71\u0b95-\u0bb9\u0c15-\u0c39\u0c58-\u0c5a\u0c95-\u0cb9\u0cdc-\u0cde\u0d15-\u0d3a\u0d54-\u0d56\u0d9a-\u0dc6\u0f40-\u0f6c\u1000-\u102a\u1780-\u17a2]/u;
	const INDIC_LINKER = /[\u094d\u09cd\u0a4d\u0acd\u0b4d\u0bcd\u0c4d\u0ccd\u0d3b-\u0d3c\u0d4d\u0dca\u0f84\u1039-\u103a\u17d2]/u;
	const ZWJ = '\u200d';

	function codePoint(character) {
		return character.codePointAt(0);
	}

	function isExtend(character) {
		return GRAPHEME_EXTEND.test(character) || EMOJI_MODIFIER.test(character) || character === '\u200c';
	}

	function isPrepend(character) {
		const value = codePoint(character);
		return (value >= 0x0600 && value <= 0x0605)
			|| value === 0x06dd
			|| value === 0x070f
			|| (value >= 0x0890 && value <= 0x0891)
			|| value === 0x08e2
			|| value === 0x0d4e
			|| value === 0x110bd
			|| value === 0x110cd
			|| (value >= 0x111c2 && value <= 0x111c3)
			|| value === 0x113d1
			|| value === 0x1193f
			|| value === 0x11941
			|| value === 0x11a3a
			|| (value >= 0x11a84 && value <= 0x11a89)
			|| value === 0x11d46
			|| value === 0x11f02
			|| (value >= 0x13430 && value <= 0x1343f);
	}

	function isControl(character) {
		return CONTROL.test(character)
			&& character !== ZWJ
			&& !isExtend(character)
			&& !isPrepend(character);
	}

	function hangulType(character) {
		const value = codePoint(character);
		if ((value >= 0x1100 && value <= 0x115f) || (value >= 0xa960 && value <= 0xa97c)) return 'L';
		if ((value >= 0x1160 && value <= 0x11a7) || (value >= 0xd7b0 && value <= 0xd7c6)) return 'V';
		if ((value >= 0x11a8 && value <= 0x11ff) || (value >= 0xd7cb && value <= 0xd7fb)) return 'T';
		if (value >= 0xac00 && value <= 0xd7a3) return (value - 0xac00) % 28 === 0 ? 'LV' : 'LVT';
		return '';
	}

	function joinsHangul(previous, current) {
		const left = hangulType(previous);
		const right = hangulType(current);
		return (left === 'L' && ['L', 'V', 'LV', 'LVT'].includes(right))
			|| ((left === 'LV' || left === 'V') && (right === 'V' || right === 'T'))
			|| ((left === 'LVT' || left === 'T') && right === 'T');
	}

	function joinsEmojiSequence(codePoints, index) {
		if (!EXTENDED_PICTOGRAPHIC.test(codePoints[index]) || codePoints[index - 1] !== ZWJ) return false;
		let cursor = index - 2;
		while (cursor >= 0 && isExtend(codePoints[cursor])) cursor -= 1;
		return cursor >= 0 && EXTENDED_PICTOGRAPHIC.test(codePoints[cursor]);
	}

	function joinsIndicConjunct(codePoints, index) {
		if (!INDIC_CONSONANT.test(codePoints[index])) return false;
		let cursor = index - 1;
		let foundLinker = false;
		while (cursor >= 0) {
			if (INDIC_LINKER.test(codePoints[cursor])) {
				foundLinker = true;
				cursor -= 1;
				continue;
			}
			if (isExtend(codePoints[cursor]) || codePoints[cursor] === ZWJ || SPACING_MARK.test(codePoints[cursor])) {
				cursor -= 1;
				continue;
			}
			return foundLinker && INDIC_CONSONANT.test(codePoints[cursor]);
		}
		return false;
	}

	function shouldJoin(codePoints, index, regionalIndicatorRun) {
		const previous = codePoints[index - 1];
		const current = codePoints[index];
		if (previous === '\r' && current === '\n') return true;
		if (isControl(previous) || isControl(current)) return false;
		if (isExtend(current) || current === ZWJ || SPACING_MARK.test(current)) return true;
		if (isPrepend(previous) || joinsHangul(previous, current)) return true;
		if (joinsIndicConjunct(codePoints, index)) return true;
		if (REGIONAL_INDICATOR.test(previous) && REGIONAL_INDICATOR.test(current)) {
			return regionalIndicatorRun % 2 === 1;
		}
		return joinsEmojiSequence(codePoints, index);
	}

	function fallbackSegments(text) {
		const codePoints = Array.from(text);
		const segments = [];
		let regionalIndicatorRun = 0;
		for (let index = 0; index < codePoints.length; index += 1) {
			const current = codePoints[index];
			if (segments.length && shouldJoin(codePoints, index, regionalIndicatorRun)) {
				segments[segments.length - 1] += current;
			} else {
				segments.push(current);
			}
			regionalIndicatorRun = REGIONAL_INDICATOR.test(current)
				? (index > 0 && REGIONAL_INDICATOR.test(codePoints[index - 1]) ? regionalIndicatorRun + 1 : 1)
				: 0;
		}
		return segments;
	}

	function countGraphemes(text) {
		if (!segmenter) return fallbackSegments(text).length;
		let count = 0;
		for (const _segment of segmenter.segment(text)) count += 1;
		return count;
	}

	function truncateGraphemes(text, maximum) {
		if (!segmenter) return fallbackSegments(text).slice(0, maximum).join('');
		let result = '';
		let count = 0;
		for (const { segment } of segmenter.segment(text)) {
			if (count >= maximum) break;
			result += segment;
			count += 1;
		}
		return result;
	}

	return Object.freeze({ countGraphemes, truncateGraphemes });
});
