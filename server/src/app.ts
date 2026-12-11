import cookieParser from "cookie-parser";
import express, { type ErrorRequestHandler } from "express";
import { ObjectId } from "mongodb";
import multer from "multer";
import { z } from "zod";
import { authRoutes, requireUser } from "./auth.ts";
import { ask, history } from "./chat.ts";
import { limits } from "./config.ts";
import type { Db } from "./db.ts";
import { documentService } from "./documents.ts";
import { UserError } from "./errors.ts";
import type { Llm } from "./llm.ts";
import { rateLimit } from "./rate-limit.ts";

function toId(value: unknown): ObjectId {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value)) throw new UserError("Document not found.", 404);
  return new ObjectId(value);
}

export function createApp(db: Db, llm: Llm) {
  const app = express();
  const documents = documentService(db, llm);
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: limits.fileBytes, files: 1 } });
  const questions = rateLimit(20, 60_000);
  const uploads = rateLimit(20, 60_000);

  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    next();
  });
  app.get("/api/health", (_req, res) => void res.json({ ok: true }));

  // CSRF guard: other sites cannot set a custom header without a CORS
  // preflight, and this API allows no cross-origin requests.
  app.use((req, _res, next) => {
    if (req.method !== "GET" && req.get("x-requested-with") !== "chatdocs") throw new UserError("Request blocked.", 403);
    next();
  });
  app.use(express.json({ limit: "20kb" }));
  app.use(cookieParser());
  app.use("/api/auth", authRoutes(db));

  const api = express.Router();
  api.use(requireUser(db));
  // Every query below is scoped by res.locals.userId, which comes only from the session.

  api.get("/documents", async (_req, res) => {
    const list = await db.documents
      .find({ userId: res.locals.userId, status: { $ne: "deleting" } })
      .sort({ updatedAt: -1 })
      .toArray();
    res.json(
      list.map((d) => ({
        id: d._id.toHexString(),
        name: d.name,
        size: d.size,
        version: d.version,
        status: d.status,
        error: d.error,
        pageCount: d.pageCount,
      })),
    );
  });

  api.post("/documents", upload.single("file"), async (req, res) => {
    uploads(res.locals.userId.toHexString());
    if (!req.file) throw new UserError("Choose a file to upload.");
    // multer decodes file names as latin1; browsers send UTF-8.
    const name = Buffer.from(req.file.originalname, "latin1").toString("utf8").slice(-200);
    const replaceId = req.body?.replaceId ? toId(req.body.replaceId) : undefined;
    res.status(202).json(await documents.upload(res.locals.userId, name, req.file.buffer, replaceId));
  });

  api.get("/documents/:id/file", async (req, res) => {
    const doc = await db.documents.findOne({ _id: toId(req.params.id), userId: res.locals.userId, status: { $ne: "deleting" } });
    const file = doc && (await db.files.findOne({ _id: doc._id, userId: res.locals.userId }));
    if (!doc || !file) throw new UserError("Document not found.", 404);
    // Only PDFs are shown in the browser; everything else downloads.
    if (doc.mime !== "application/pdf") res.attachment(doc.name);
    res.type(doc.mime).send(Buffer.from(file.data.buffer));
  });

  api.delete("/documents/:id", async (req, res) => {
    await documents.remove(res.locals.userId, toId(req.params.id));
    res.json({ ok: true });
  });

  api.get("/messages", async (_req, res) => void res.json(await history(db, res.locals.userId)));

  api.delete("/messages", async (_req, res) => {
    await db.messages.deleteMany({ userId: res.locals.userId });
    res.json({ ok: true });
  });

  api.post("/chat", async (req, res) => {
    const { question } = z
      .object({ question: z.string().trim().min(1, "Type a question.").max(limits.questionChars, "That question is too long.") })
      .parse(req.body);
    questions(res.locals.userId.toHexString());
    res.json(await ask(db, llm, res.locals.userId, question));
  });

  api.delete("/account", async (_req, res) => {
    const userId: ObjectId = res.locals.userId;
    await db.sessions.deleteMany({ userId });
    for (const collection of [db.chunks, db.files, db.documents, db.messages]) await collection.deleteMany({ userId });
    await db.users.deleteOne({ _id: userId });
    res.clearCookie("session").json({ ok: true });
  });

  app.use("/api", api);

  const onError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof UserError) return void res.status(error.status).json({ error: error.message });
    if (error instanceof z.ZodError) return void res.status(400).json({ error: error.issues[0]?.message ?? "Invalid request." });
    if (error instanceof multer.MulterError) {
      const message = error.code === "LIMIT_FILE_SIZE" ? `Files are limited to ${limits.fileBytes / 1024 / 1024} MB.` : "Upload failed.";
      return void res.status(400).json({ error: message });
    }
    if (error?.type === "entity.parse.failed") return void res.status(400).json({ error: "Invalid request." });
    console.error(error instanceof Error ? error.stack : error);
    res.status(500).json({ error: "Something went wrong. Please try again." });
  };
  app.use(onError);

  return { app, documents };
}
