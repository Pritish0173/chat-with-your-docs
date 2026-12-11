import { Binary, ObjectId } from "mongodb";
import { chunkPages } from "./chunk.ts";
import { limits } from "./config.ts";
import type { Db, Doc } from "./db.ts";
import { UserError } from "./errors.ts";
import { extractPages, mimeFor } from "./extract.ts";
import type { Llm } from "./llm.ts";

export function documentService(db: Db, llm: Llm) {
  // One document at a time, so a big upload cannot exhaust memory.
  let queue: Promise<void> = Promise.resolve();

  async function ingest(id: ObjectId, version: number) {
    const current = { _id: id, version, status: "processing" as const };
    try {
      const doc = await db.documents.findOne(current);
      const file = doc && (await db.files.findOne({ _id: id, version }));
      if (!doc || !file) return;

      const pages = await extractPages(Buffer.from(file.data.buffer), doc.mime);
      const chunks = chunkPages(pages);
      if (chunks.length > limits.chunksPerDocument) throw new UserError("This document has too much text to index.");
      const embeddings = await llm.embed(chunks.map((c) => `${doc.name}\n${c.content}`), "document");

      await db.chunks.deleteMany({ documentId: id, version });
      await db.chunks.insertMany(
        chunks.map((c, i) => ({
          _id: new ObjectId(),
          userId: doc.userId,
          documentId: id,
          version,
          page: c.page,
          content: c.content,
          embedding: embeddings[i]!,
        })),
      );
      const pageCount = pages.at(-1)?.page ?? null;
      const done = await db.documents.updateOne(current, { $set: { status: "ready", pageCount, error: null } });
      // Deleted or replaced while we were working: throw our output away.
      if (!done.matchedCount) await db.chunks.deleteMany({ documentId: id, version });
    } catch (error) {
      console.error(`Ingest failed for document ${id}:`, error instanceof Error ? error.message : error);
      const message = error instanceof UserError ? error.message : "Processing failed. Try uploading the file again.";
      await db.chunks.deleteMany({ documentId: id, version });
      await db.documents.updateOne(current, { $set: { status: "failed", error: message } });
    } finally {
      // Only the extracted text is kept. The version check protects a newer
      // upload that replaced this one while it was being processed.
      await db.files.deleteOne({ _id: id, version });
    }
  }

  function enqueue(id: ObjectId, version: number) {
    queue = queue.then(() => ingest(id, version)).catch((error) => console.error("Ingest queue error:", error));
  }

  /** Removes the file, its chunks and every answer that was built from it. */
  async function purge(doc: Pick<Doc, "_id" | "userId">) {
    const documentId = doc._id.toHexString();
    await db.chunks.deleteMany({ documentId: doc._id });
    await db.files.deleteOne({ _id: doc._id });
    await db.messages.updateMany(
      { userId: doc.userId, "sources.documentId": documentId },
      { $set: { content: "This answer was removed because a document it used was deleted.", status: "removed", claims: [], sources: [] } },
    );
    await db.documents.deleteOne({ _id: doc._id });
  }

  return {
    /**
     * Uploading a file with an existing name, or passing `replaceId`, creates a
     * new version. The old text stops being searchable immediately, even if the
     * new version later fails to process: no answer is better than a stale one.
     */
    async upload(userId: ObjectId, name: string, data: Buffer, replaceId?: ObjectId) {
      const mime = mimeFor(name, data);
      const existing = await db.documents.findOne(replaceId ? { _id: replaceId, userId } : { userId, name });
      if (replaceId && !existing) throw new UserError("Document not found.", 404);
      if (existing?.status === "deleting") throw new UserError("That document is being deleted. Try again.", 409);
      if (!existing && (await db.documents.countDocuments({ userId })) >= limits.documentsPerUser) {
        throw new UserError(`You can keep up to ${limits.documentsPerUser} documents.`);
      }

      const id = existing?._id ?? new ObjectId();
      const version = (existing?.version ?? 0) + 1;
      const fields = { name, mime, size: data.length, version, status: "processing" as const, error: null, pageCount: null, updatedAt: new Date() };
      try {
        await db.documents.updateOne({ _id: id, userId }, { $set: fields }, { upsert: true });
      } catch (error) {
        if ((error as { code?: number }).code === 11000) throw new UserError("You already have a document with that name.", 409);
        throw error;
      }
      await db.chunks.deleteMany({ documentId: id, version: { $lt: version } });
      await db.files.replaceOne({ _id: id }, { userId, version, data: new Binary(data) }, { upsert: true });
      enqueue(id, version);
      return { id: id.toHexString(), version };
    },

    async remove(userId: ObjectId, id: ObjectId) {
      // Marking it first makes it unsearchable even if the cleanup is interrupted.
      const doc = await db.documents.findOneAndUpdate({ _id: id, userId }, { $set: { status: "deleting" } });
      if (!doc) throw new UserError("Document not found.", 404);
      await purge(doc);
    },

    /** Finishes work that was interrupted by a restart. */
    async resume() {
      for (const doc of await db.documents.find({ status: "deleting" }).toArray()) await purge(doc);
      for (const doc of await db.documents.find({ status: "processing" }).toArray()) enqueue(doc._id, doc.version);
    },

    /** Resolves when all queued processing has finished. */
    idle: () => queue,
  };
}
