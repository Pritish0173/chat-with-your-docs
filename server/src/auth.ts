import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { Router, type RequestHandler, type Response } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { config } from "./config.ts";
import type { Db } from "./db.ts";
import { UserError } from "./errors.ts";
import { rateLimit } from "./rate-limit.ts";

const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const COOKIE = "session";
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
// Compared against when the email is unknown, so both cases take the same time.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 11);

const Credentials = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.").max(200)),
  password: z.string().min(8, "Password must be at least 8 characters.").max(72, "Password must be at most 72 characters."),
});

const cookieOptions = { httpOnly: true, sameSite: "lax" as const, secure: config.secureCookies, path: "/" };

async function startSession(db: Db, res: Response, userId: ObjectId) {
  const token = randomBytes(32).toString("base64url");
  await db.sessions.insertOne({ _id: hash(token), userId, expiresAt: new Date(Date.now() + SESSION_MS) });
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_MS });
}

export function requireUser(db: Db): RequestHandler {
  return async (req, res, next) => {
    const token = req.cookies?.[COOKIE];
    const session = token ? await db.sessions.findOne({ _id: hash(token), expiresAt: { $gt: new Date() } }) : null;
    if (!session) return void res.status(401).json({ error: "Please sign in." });
    res.locals.userId = session.userId;
    next();
  };
}

export function authRoutes(db: Db) {
  const router = Router();
  const attempts = rateLimit(10, 60_000);

  router.post("/signup", async (req, res) => {
    const { email, password } = Credentials.parse(req.body);
    attempts(`signup:${email}`);
    const _id = new ObjectId();
    try {
      await db.users.insertOne({ _id, email, passwordHash: await bcrypt.hash(password, 11) });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw new UserError("An account with this email already exists.", 409);
      throw error;
    }
    await startSession(db, res, _id);
    res.status(201).json({ email });
  });

  router.post("/login", async (req, res) => {
    const { email, password } = Credentials.parse(req.body);
    attempts(`login:${email}`);
    const user = await db.users.findOne({ email });
    const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) throw new UserError("Wrong email or password.", 401);
    await startSession(db, res, user._id);
    res.json({ email });
  });

  router.post("/logout", async (req, res) => {
    const token = req.cookies?.[COOKIE];
    if (token) await db.sessions.deleteOne({ _id: hash(token) });
    res.clearCookie(COOKIE, cookieOptions).json({ ok: true });
  });

  router.get("/me", requireUser(db), async (_req, res) => {
    const user = await db.users.findOne({ _id: res.locals.userId });
    res.json({ email: user?.email });
  });

  return router;
}
