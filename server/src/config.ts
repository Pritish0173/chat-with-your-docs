import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

export const config = {
  port: Number(process.env.API_PORT || 4000),
  mongoUri: process.env.MONGODB_URI || "",
  dataDir: fileURLToPath(new URL("../.data", import.meta.url)),
  openaiKey: process.env.OPENAI_API_KEY || "",
  chatModel: process.env.OPENAI_CHAT_MODEL || "gpt-4.1-mini",
  embeddingModel: process.env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small",
  llmProvider: process.env.LLM_PROVIDER || "openai",
  secureCookies: process.env.COOKIE_SECURE === "true",
};

export const EMBEDDING_DIMENSIONS = 768;

export const limits = {
  fileBytes: 15 * 1024 * 1024, // a MongoDB document holds at most 16 MB
  documentsPerUser: 30,
  pagesPerDocument: 500,
  chunksPerDocument: 2000,
  questionChars: 2000,
};
