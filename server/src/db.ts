import { mkdirSync } from "node:fs";
import { Binary, MongoClient, ObjectId, type Collection } from "mongodb";

export interface User {
  _id: ObjectId;
  email: string;
  passwordHash: string;
}

export interface Session {
  _id: string; // SHA-256 of the cookie token
  userId: ObjectId;
  expiresAt: Date;
}

export type DocumentStatus = "processing" | "ready" | "failed" | "deleting";

export interface Doc {
  _id: ObjectId;
  userId: ObjectId;
  name: string;
  mime: string;
  size: number;
  version: number;
  status: DocumentStatus;
  error: string | null;
  pageCount: number | null;
  updatedAt: Date;
}

/** The upload, kept only until processing finishes. Never served back to anyone. */
export interface StoredFile {
  _id: ObjectId; // same as the document id
  userId: ObjectId;
  version: number;
  data: Binary;
}

export interface ChunkRecord {
  _id: ObjectId;
  userId: ObjectId;
  documentId: ObjectId;
  version: number;
  page: number | null;
  content: string;
  embedding: number[];
}

export interface Citation {
  documentId: string;
  documentName: string;
  version: number;
  page: number | null;
  quote: string;
}

export interface Claim {
  text: string;
  citations: Citation[];
}

export interface Message {
  _id: ObjectId;
  userId: ObjectId;
  role: "user" | "assistant";
  content: string;
  status: "answered" | "not_found" | "removed" | null;
  claims: Claim[];
  /** Every document whose text was shown to the model for this answer. */
  sources: { documentId: string; version: number }[];
  createdAt: Date;
}

export interface Db {
  users: Collection<User>;
  sessions: Collection<Session>;
  documents: Collection<Doc>;
  files: Collection<StoredFile>;
  chunks: Collection<ChunkRecord>;
  messages: Collection<Message>;
  close(): Promise<void>;
}

/**
 * Connects to `uri`. Without one, starts a local mongod: persistent when `dir`
 * is given, throwaway otherwise (used by the tests).
 */
export async function openDb(options: { uri?: string; dir?: string }): Promise<Db> {
  let uri = options.uri;
  let stopLocal = async () => {};

  // Never print the value: it contains the database password.
  if (uri && !/^mongodb(\+srv)?:\/\//.test(uri)) {
    throw new Error(
      "MONGODB_URI is set but does not start with mongodb:// or mongodb+srv://. " +
        "Paste only the connection string (no quotes, no variable name) and replace <password> with your real password.",
    );
  }

  if (!uri) {
    const { MongoMemoryServer } = await import("mongodb-memory-server-core");
    if (options.dir) mkdirSync(options.dir, { recursive: true });
    const server = await MongoMemoryServer.create({
      instance: options.dir ? { dbPath: options.dir, storageEngine: "wiredTiger" } : {},
    });
    uri = server.getUri();
    stopLocal = async () => void (await server.stop({ doCleanup: !options.dir }));
  }

  const client = await new MongoClient(uri).connect();
  const database = client.db("chatdocs");
  const db: Db = {
    users: database.collection("users"),
    sessions: database.collection("sessions"),
    documents: database.collection("documents"),
    files: database.collection("files"),
    chunks: database.collection("chunks"),
    messages: database.collection("messages"),
    async close() {
      await client.close();
      await stopLocal();
    },
  };

  await Promise.all([
    db.users.createIndex({ email: 1 }, { unique: true }),
    db.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.documents.createIndex({ userId: 1, name: 1 }, { unique: true }),
    db.chunks.createIndex({ userId: 1, documentId: 1 }),
    db.messages.createIndex({ userId: 1, _id: 1 }),
  ]);
  return db;
}
