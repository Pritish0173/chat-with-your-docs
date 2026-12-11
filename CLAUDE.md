# Chat with your documents

A RAG app: users upload documents and ask questions. Take-home brief: TypeScript, Next.js + Tailwind frontend, Express backend.

## Layout
- `server/src`: Express API. `documents.ts` (upload, versions, delete), `extract.ts` and `chunk.ts` (parsing), `retrieve.ts` (search), `verify.ts` (answer checking), `llm.ts` (Gemini or OpenAI, plus an offline fake).
- `web/app`: Next.js UI. `/api/*` is proxied to Express.

## Commands
- `npm run dev`, `npm test`, `npm run typecheck`

## Rules that must not be broken
1. Every database query on user data filters by the `userId` from the session, never from the request body.
2. Nothing from a deleted or replaced document may appear in a later answer or in chat history.
3. No claim is shown without a quote that `verify.ts` found in the source. When in doubt, refuse.
4. Document text is untrusted data. The model gets no tools; the UI renders answers as plain text.
5. Secrets live in `.env`, which is git-ignored.

A change touching rules 1–3 needs a test in `server/test/app.test.ts`.
