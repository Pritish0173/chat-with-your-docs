import { ObjectId } from "mongodb";
import type { Db, Message } from "./db.ts";
import { UserError } from "./errors.ts";
import type { Llm } from "./llm.ts";
import { retrieve, type Hit } from "./retrieve.ts";
import { verifyAnswer } from "./verify.ts";

const NOT_FOUND = "I couldn't find this in your documents.";
const UNVERIFIED = "I couldn't find an answer in your documents that I can back up with an exact quote.";

async function currentVersions(db: Db, userId: ObjectId) {
  const docs = await db.documents.find({ userId, status: "ready" }).toArray();
  return new Map(docs.map((d) => [d._id.toHexString(), d.version]));
}

const isOutdated = (message: Message, current: Map<string, number>) =>
  message.sources.some((s) => current.get(s.documentId) !== s.version);

function present(message: Message, current: Map<string, number>) {
  return {
    id: message._id.toHexString(),
    role: message.role,
    content: message.content,
    status: message.status,
    claims: message.claims,
    outdated: isOutdated(message, current),
  };
}

export async function history(db: Db, userId: ObjectId) {
  const [messages, current] = await Promise.all([
    db.messages.find({ userId }).sort({ _id: 1 }).toArray(),
    currentVersions(db, userId),
  ]);
  return messages.map((m) => present(m, current));
}

export async function ask(db: Db, llm: Llm, userId: ObjectId, question: string) {
  // Only the user's earlier questions are reused for follow-ups. Earlier
  // answers are never fed back, so deleted or replaced content cannot return.
  const earlier = await db.messages.find({ userId, role: "user" }).sort({ _id: -1 }).limit(3).toArray();
  const previousQuestions = earlier.reverse().map((m) => m.content);

  const queries = [question];
  if (previousQuestions.length) queries.push(`${previousQuestions.at(-1)}\n${question}`);
  let hits: Hit[] = [];
  if ((await currentVersions(db, userId)).size) {
    // If the embedding service is out of quota, search by keywords alone rather than fail.
    const embeddings = await llm.embed(queries, "query").catch((error) => {
      if (error instanceof UserError && error.status === 429) return [];
      throw error;
    });
    hits = await retrieve(db, userId, question, embeddings);
  }

  let answer: Pick<Message, "content" | "status" | "claims" | "sources"> = {
    content: NOT_FOUND,
    status: "not_found",
    claims: [],
    sources: [],
  };

  if (hits.length) {
    const raw = await llm.answer({
      question,
      previousQuestions,
      sources: hits.map((h, i) => ({ id: i + 1, name: h.documentName, page: h.page, content: h.content })),
    });
    const { claims, dropped } = verifyAnswer(raw, hits, question);
    const sources = [...new Map(hits.map((h) => [h.documentId, { documentId: h.documentId, version: h.version }])).values()];
    if (claims.length) {
      let content = claims.map((c) => c.text).join(" ");
      if (dropped) content += " (Part of the answer was left out because it could not be verified against your documents.)";
      answer = { content, status: "answered", claims, sources };
    } else if (dropped) {
      answer = { ...answer, content: UNVERIFIED };
    }
  }

  // A document may have been deleted or replaced while the model was thinking.
  const current = await currentVersions(db, userId);
  if (answer.sources.some((s) => current.get(s.documentId) !== s.version)) {
    throw new UserError("Your documents changed while I was answering. Please ask again.", 409);
  }

  const asked: Message = { _id: new ObjectId(), userId, role: "user", content: question, status: null, claims: [], sources: [], createdAt: new Date() };
  const replied: Message = { _id: new ObjectId(), userId, role: "assistant", ...answer, createdAt: new Date() };
  await db.messages.insertMany([asked, replied]);
  return [present(asked, current), present(replied, current)];
}
