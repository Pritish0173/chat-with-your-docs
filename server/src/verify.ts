import type { Claim } from "./db.ts";
import type { RawAnswer } from "./llm.ts";
import type { Hit } from "./retrieve.ts";

const normalize = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―]/g, "-")
    .replace(/\|/g, " ")
    // A model often writes "$23,625" for a table cell that says "23,625".
    .replace(/[$€£]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Numbers in a text with thousands separators removed, so "1,200" equals "1200". */
const numbers = (text: string) => (text.replace(/(\d),(?=\d)/g, "$1").match(/\d+(\.\d+)?/g) ?? []).map(Number);

/**
 * The model's output is not trusted. A claim survives only if
 * 1. at least one of its quotes really appears in the excerpt it points to, and
 * 2. every number in the claim appears in an excerpt it cites (or in the question).
 */
export function verifyAnswer(raw: RawAnswer, hits: Hit[], question: string): { claims: Claim[]; dropped: number } {
  if (!raw.answerable) return { claims: [], dropped: 0 };
  const claims: Claim[] = [];

  for (const claim of raw.claims) {
    const cited: Hit[] = [];
    const citations: Claim["citations"] = [];
    for (const { source, quote } of claim.citations) {
      const hit = hits[source - 1];
      const needle = normalize(quote);
      if (!hit || needle.length < 3 || !normalize(hit.content).includes(needle)) continue;
      cited.push(hit);
      citations.push({
        documentId: hit.documentId,
        documentName: hit.documentName,
        version: hit.version,
        page: hit.page,
        quote: quote.trim(),
      });
    }
    if (!citations.length) continue;

    const supported = new Set(numbers([question, ...cited.map((h) => `${h.documentName}\n${h.content}`)].join("\n")));
    if (!numbers(claim.text).every((n) => supported.has(n))) continue;

    claims.push({ text: claim.text.trim(), citations });
  }
  return { claims, dropped: raw.claims.length - claims.length };
}
