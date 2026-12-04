/**
 * How alike two names are, from 0 to 1: the share of their adjacent character pairs, with one
 * name containing the other counting as close.
 */
export function nameSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (shorter.length >= 2 && longer.includes(shorter)) return 0.8;
  return overlap(new Set(characterPairs(a)), new Set(characterPairs(b)));
}

/** The names among `candidates` most like `name`, best first. */
export function closestNames(
  name: string,
  candidates: Iterable<string>,
  options: { readonly limit: number; readonly min: number },
): string[] {
  return [...candidates]
    .filter((candidate) => candidate !== name)
    .map((candidate) => ({ candidate, similarity: nameSimilarity(name, candidate) }))
    .filter((entry) => entry.similarity >= options.min)
    .sort((x, y) => y.similarity - x.similarity || x.candidate.localeCompare(y.candidate))
    .slice(0, options.limit)
    .map((entry) => entry.candidate);
}

/** The Dice coefficient of two sets: twice what they share over their sizes together. */
export function overlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared++;
  return (2 * shared) / (a.size + b.size);
}

function characterPairs(name: string): string[] {
  const chars = [...name];
  if (chars.length < 2) return chars;
  return chars.slice(1).map((char, i) => `${chars[i]}${char}`);
}
