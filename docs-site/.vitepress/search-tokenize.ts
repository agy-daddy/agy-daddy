const segmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('zh-CN', { granularity: 'word' })
    : null;

export function tokenizeSearchText(text: string): string[] {
  if (!text) return [];
  if (!segmenter) {
    return text.toLowerCase().split(/[\s\p{P}]+/u).filter(Boolean);
  }
  const tokens: string[] = [];
  for (const seg of segmenter.segment(text)) {
    if (seg.isWordLike) {
      tokens.push(seg.segment.toLowerCase());
    }
  }
  return tokens;
}
