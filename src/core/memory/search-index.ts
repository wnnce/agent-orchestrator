import { tokenize } from "./tokenize.ts";

/** The text of a memory that search looks at. */
export interface IndexedFields {
  readonly title: string;
  /** The memory's keyword names, their aliases and the names of their categories. */
  readonly keywords: string;
  readonly body: string;
}

/** How much a term counts in each field: a match in the title says the most about a memory. */
const FIELD_WEIGHTS: Readonly<Record<keyof IndexedFields, number>> = {
  title: 3,
  keywords: 2,
  body: 1,
};

const K1 = 1.2;
const B = 0.75;

interface IndexedDocument {
  /** Each term's frequency, weighted by the fields it occurs in. */
  readonly terms: ReadonlyMap<string, number>;
  readonly length: number;
  readonly bodyTerms: ReadonlySet<string>;
}

/**
 * A BM25 index over documents with weighted fields: the weighted term frequencies of the fields
 * are added up before saturation, a simple form of BM25F.
 */
export class SearchIndex {
  private readonly documents = new Map<string, IndexedDocument>();
  private readonly postings = new Map<string, Set<string>>();
  private totalLength = 0;

  set(key: string, fields: IndexedFields): void {
    this.delete(key);
    const terms = new Map<string, number>();
    let length = 0;
    let bodyTerms = new Set<string>();
    for (const field of Object.keys(FIELD_WEIGHTS) as (keyof IndexedFields)[]) {
      const weight = FIELD_WEIGHTS[field];
      const fieldTerms = tokenize(fields[field]);
      if (field === "body") bodyTerms = new Set(fieldTerms);
      for (const term of fieldTerms) terms.set(term, (terms.get(term) ?? 0) + weight);
      length += fieldTerms.length * weight;
    }
    this.documents.set(key, { terms, length, bodyTerms });
    this.totalLength += length;
    for (const term of terms.keys()) {
      const keys = this.postings.get(term) ?? new Set<string>();
      keys.add(key);
      this.postings.set(term, keys);
    }
  }

  delete(key: string): void {
    const document = this.documents.get(key);
    if (!document) return;
    this.documents.delete(key);
    this.totalLength -= document.length;
    for (const term of document.terms.keys()) {
      const keys = this.postings.get(term);
      keys?.delete(key);
      if (keys?.size === 0) this.postings.delete(term);
    }
  }

  /** The BM25 score of every document that has at least one of `terms`. */
  score(terms: Iterable<string>): Map<string, number> {
    const scores = new Map<string, number>();
    const count = this.documents.size;
    if (count === 0) return scores;
    const averageLength = this.totalLength / count || 1;
    for (const term of new Set(terms)) {
      const keys = this.postings.get(term);
      if (!keys) continue;
      const idf = Math.log(1 + (count - keys.size + 0.5) / (keys.size + 0.5));
      for (const key of keys) {
        const document = this.documents.get(key)!;
        const frequency = document.terms.get(term)!;
        const norm = K1 * (1 - B + (B * document.length) / averageLength);
        scores.set(key, (scores.get(key) ?? 0) + (idf * frequency * (K1 + 1)) / (frequency + norm));
      }
    }
    return scores;
  }

  /** All the terms of a document, for comparing documents with each other. */
  termsOf(key: string): ReadonlySet<string> {
    return new Set(this.documents.get(key)?.terms.keys());
  }

  /** Whether one of `terms` occurs in the document's body. */
  bodyMatches(key: string, terms: Iterable<string>): boolean {
    const bodyTerms = this.documents.get(key)?.bodyTerms;
    if (!bodyTerms) return false;
    for (const term of terms) if (bodyTerms.has(term)) return true;
    return false;
  }
}
