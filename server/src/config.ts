import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** Forgives common copy-paste slips in a hosting dashboard: spaces, quotes, a leading "MONGODB_URI=". */
export function cleanMongoUri(value: string): string {
  return value
    .trim()
    .replace(/^MONGODB_URI\s*=\s*/i, "")
    .replace(/^["']+|["']+$/g, "")
    .trim();
}

// Both providers speak the OpenAI API; only the address, key and model names differ.
const providers = {
  gemini: {
    keyName: "GEMINI_API_KEY",
    apiKey: process.env.GEMINI_API_KEY || "",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    chatModel: process.env.GEMINI_CHAT_MODEL || "gemini-3.5-flash-lite",
    embeddingModel: process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-2",
  },
  openai: {
    keyName: "OPENAI_API_KEY",
    apiKey: process.env.OPENAI_API_KEY || "",
    baseURL: undefined,
    chatModel: process.env.OPENAI_CHAT_MODEL || "gpt-4.1-mini",
    embeddingModel: process.env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small",
  },
};

// Gemini (free tier) unless only an OpenAI key is set. "fake" is for offline tests.
const llmProvider = process.env.LLM_PROVIDER || (!process.env.GEMINI_API_KEY && process.env.OPENAI_API_KEY ? "openai" : "gemini");

export const config = {
  port: Number(process.env.API_PORT || 4000),
  mongoUri: cleanMongoUri(process.env.MONGODB_URI || ""),
  dataDir: fileURLToPath(new URL("../.data", import.meta.url)),
  llmProvider,
  model: llmProvider === "openai" ? providers.openai : providers.gemini,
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
