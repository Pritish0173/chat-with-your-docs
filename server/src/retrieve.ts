import type { ObjectId } from "mongodb";
import type { Db } from "./db.ts";

export interface Hit {
  documentId: string;
  documentName: string;
  version: number;
  page: number | null;
  content: string;
}

const TOP_K = 8;
const tokens = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return dot / (Math.sqrt(na * nb) || 1);
}

/** BM25 keyword scores. Catches exact terms (codes, names, clause numbers) that embeddings blur. */
function keywordScores(query: string, texts: string[]): number[] {
  const docs = texts.map(tokens);
  const average = docs.reduce((sum, d) => sum + d.length, 0) / (docs.length || 1);
  const terms = [...new Set(tokens(query))].filter((t) => t.length > 1);
  const counts = docs.map((d) => {
    const map = new Map<string, number>();
    for (const token of d) map.set(token, (map.get(token) ?? 0) + 1);
    return map;
  });
  const idf = new Map(
    terms.map((t) => {
      const n = counts.filter((c) => c.has(t)).length;
      return [t, Math.log(1 + (docs.length - n + 0.5) / (n + 0.5))];
    }),
  );
  return docs.map((d, i) =>
    terms.reduce((score, t) => {
      const f = counts[i]!.get(t) ?? 0;
      return score + (idf.get(t)! * f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (d.length / average)));
    }, 0),
  );
}

/**
 * Hybrid search over one user's current chunks, merged with reciprocal rank
 * fusion. It is an exact in-process scan on purpose: there is no separate search
 * index that could lag behind and still return deleted or replaced text.
 */
export async function retrieve(db: Db, userId: ObjectId, query: string, embeddings: number[][]): Promise<Hit[]> {
  const ready = await db.documents.find({ userId, status: "ready" }).toArray();
  if (!ready.length) return [];
  const byId = new Map(ready.map((d) => [d._id.toHexString(), d]));

  const chunks = await db.chunks
    .find({ userId, $or: ready.map((d) => ({ documentId: d._id, version: d.version })) })
    .toArray();

  const rankings = embeddings.map((e) => chunks.map((c) => cosine(e, c.embedding)));
  rankings.push(keywordScores(query, chunks.map((c) => c.content)));

  const fused = new Array<number>(chunks.length).fill(0);
  for (const scores of rankings) {
    scores
      .map((score, index) => ({ score, index }))
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 20)
      .forEach(({ index }, rank) => (fused[index]! += 1 / (60 + rank)));
  }

  return fused
    .map((score, index) => ({ score, chunk: chunks[index]! }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_K)
    .map(({ chunk }) => ({
      documentId: chunk.documentId.toHexString(),
      documentName: byId.get(chunk.documentId.toHexString())!.name,
      version: chunk.version,
      page: chunk.page,
      content: chunk.content,
    }));
}
