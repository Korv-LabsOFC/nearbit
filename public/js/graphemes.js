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

	function countGraphemes(text) {
		if (!segmenter) return Array.from(text).length;
		let count = 0;
		for (const _segment of segmenter.segment(text)) count += 1;
		return count;
	}

	function truncateGraphemes(text, maximum) {
		if (!segmenter) return Array.from(text).slice(0, maximum).join('');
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
