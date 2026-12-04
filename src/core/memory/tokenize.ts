const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
const HAN = /\p{Script=Han}/u;
const HAN_RUN = /\p{Script=Han}+/gu;
const NOT_WORD = /[^\p{L}\p{N}]+/u;

const STOPWORDS = new Set([
  "the",
  "an",
  "is",
  "are",
  "was",
  "be",
  "to",
  "of",
  "in",
  "on",
  "for",
  "and",
  "or",
  "with",
  "it",
  "this",
  "that",
  "我们",
  "你们",
  "他们",
  "一个",
  "这个",
  "那个",
  "什么",
  "怎么",
  "可以",
  "需要",
  "的话",
  "之后",
  "以后",
  "然后",
  "因为",
  "所以",
  "如果",
  "但是",
  "还是",
  "已经",
  "就是",
  "没有",
  "不是",
  "现在",
  "怎么办",
  "为什么",
]);

/**
 * The search terms of `text`: its words, lowercased, and every pair of adjacent Chinese
 * characters. The word segmenter splits words it does not know (such as 缓存) into single
 * characters; the pairs find them anyway. Single Chinese characters and one-letter words carry
 * too little meaning to be terms.
 */
export function tokenize(text: string): string[] {
  const normalized = text.normalize("NFKC").toLowerCase();
  const terms: string[] = [];
  for (const { segment, isWordLike } of segmenter.segment(normalized)) {
    if (!isWordLike) continue;
    if (!HAN.test(segment)) {
      terms.push(...wordTerms(segment));
      continue;
    }
    if ([...segment].length > 1) terms.push(segment);
    for (const rest of segment.split(HAN_RUN)) terms.push(...wordTerms(rest));
  }
  for (const run of normalized.match(HAN_RUN) ?? []) {
    const chars = [...run];
    for (let i = 0; i + 1 < chars.length; i++) terms.push(`${chars[i]}${chars[i + 1]}`);
  }
  return terms.filter((term) => !STOPWORDS.has(term));
}

/** A word, and its parts when it joins several, as `db:generate` does. */
function wordTerms(word: string): string[] {
  const parts = word.split(NOT_WORD).filter((part) => part.length > 1);
  return parts.length > 1 ? [word, ...parts] : parts;
}
