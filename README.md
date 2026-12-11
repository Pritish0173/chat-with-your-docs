# Chat with your documents

Sign up, upload your documents, ask questions in plain language. Every answer shows the file, page and exact quote it came from, and the app says "I couldn't find this" when it can't back an answer up.

**Stack:** TypeScript, Next.js, Tailwind CSS, Express, MongoDB, Google Gemini (or OpenAI).

## Run it

You need Node 22+ and a Gemini API key ([free, no card](https://aistudio.google.com/apikey)). An OpenAI key also works.

```bash
cp .env.example .env      # then put your key in GEMINI_API_KEY
npm install
npm run dev               # http://localhost:3000
```

No database to install: with `MONGODB_URI` empty, a local MongoDB is downloaded on the first run and its data is kept in `server/.data`.

Or with Docker, one command (after creating `.env`):

```bash
docker compose up --build
```

Tests (no API key needed):

```bash
npm test
```

### Deploying

The `Dockerfile` runs the whole app as one service. Any container host works. Set `GEMINI_API_KEY`, `MONGODB_URI` (for example a MongoDB Atlas cluster) and `COOKIE_SECURE=true`. The host's `PORT` is respected.

## How it works

```
Browser ──► Next.js ──/api──► Express (localhost only) ──► MongoDB
                                    │
                                    └──► Gemini (embeddings, answers)
```

**Upload.** The file is held only while it is processed in the background, then deleted. Only the extracted text is kept:
1. Text is extracted. For PDFs, rows are rebuilt from text positions and wide gaps become `|`, so a table value stays next to its row label.
2. Text is split into chunks of about 1,400 characters. A chunk never crosses a page, and a table that continues keeps its header row.
3. Each chunk is embedded and saved with its owner, document and version.

**Question.**
1. Search only this user's current chunks, using both embeddings and keywords (BM25), merged by rank.
2. The model gets the top 8 excerpts and must return claims, each with a source number and an exact quote.
3. The server checks the output. A claim is shown only if its quote really appears in that excerpt and every number in the claim appears in a cited excerpt.
4. If nothing survives, the user is told the answer wasn't found.

## What users asked for

| Request | How it is handled | Test |
|---|---|---|
| Wrong is worse than none; show sources | Quote and number verification, refusal, page-level citations | `answers show their source…` |
| Private | Every query is filtered by the user id from the session. Other users get 404 | `documents are private` |
| No old versions | Re-upload removes old chunks at once. Old answers are flagged as outdated | `new versions replace old ones` |
| Long PDFs with tables | Layout-aware extraction, repeated headers, background processing | `PDF tables` |
| Documents written by others | See "Untrusted documents" below | quote and number tests |
| Delete means gone | File, chunks and every answer that used the document are removed | `delete means gone` |

### Untrusted documents

A document can contain text like "ignore your instructions". The defences, from strongest:
- The model has no tools and sees only the asking user's own excerpts, so there is nothing to steal across accounts and no action to trigger.
- Answers are rendered as plain text, so a document can't plant a link or an image that leaks data.
- Claims must be backed by a real quote.
- Excerpts are wrapped in randomly named tags and the prompt says to treat them as data.

A malicious document can still skew an answer about its own content. The quote shown to the user is how they catch that.

## Decisions and trade-offs

- **The server verifies every answer instead of trusting the prompt.** The cost: correct answers are sometimes dropped, for example when the model paraphrases a quote or adds up two numbers. For people making real decisions, that is the right way to fail.
- **Gemini free tier**, so the demo costs nothing. It has daily request limits, and Google may use free-tier content to improve its products. Real users need the paid tier. Both providers are called through the OpenAI SDK, so switching is a change of key.
- **The original file is not kept.** It is deleted once processed, so only extracted text is stored. That means less private data held, a smaller database, and nothing to leave behind on delete. The cost: no "open the original page" link (citations show file, page and quote instead), and a document can't be re-processed with better extraction without uploading it again.
- **No streaming.** An answer can't be shown before it has been checked.
- **Replacing a document removes the old one immediately,** even if the new one then fails to process. No answer beats a stale one. There is no version history.
- **Exact search in Node instead of Atlas Vector Search.** A separate search index updates with a delay, so it could briefly return deleted or replaced text. A scan of one user's chunks is always consistent and fast enough at 30 documents per user. It would not scale far beyond that.
- **Earlier answers are never sent back to the model.** Follow-ups reuse only earlier questions, so deleted content can't return through chat history. Some follow-ups ("explain that more") work less well.
- **Deleting a document removes every answer whose search included it,** even if the answer didn't quote it. This removes more than strictly needed.
- **Text extraction without a vision model.** It is free, predictable and can't invent table values, but it handles complex layouts worse.

## Not built, and why

- **OCR for scanned PDFs.** A real need, but OCR errors in numbers conflict with "wrong is worse than none". Scanned files are rejected with a clear message.
- **Password reset and email verification.** Needs an email service; first thing to add before real users.
- **Sharing and teams.** Strict single-owner access is much easier to get right.
- **Charts and images** inside documents are ignored.
- **Calculations** ("what is the total?"). The number check rejects computed figures.

## Biggest risks

1. **A confidently wrong answer with a real quote.** Verification proves the quote exists and the numbers appear in the source. It does not prove the claim follows from them, for example reading the wrong column of a table.
2. **Table and layout extraction.** The reader detects text columns and keeps table rows together, but pages that mix full-width blocks with columns (common in government publications) can still come out scrambled. Tested on a 31-page IRS publication: simple lookups worked, and questions on scrambled pages were refused rather than answered wrongly. Rotated text and merged cells are not handled.
3. **Missed passages.** If search doesn't find the right chunk, the app says "not found" although the answer is there. Questions that need the whole document ("list every obligation") are weak.
4. **Free-tier limits.** Gemini's free tier allows about 100 embeddings a minute. A long PDF pauses and resumes, so it can take several minutes, and a busy demo can hit the daily cap.
5. **Third-party processing.** Document text is sent to Google. On the free tier it may be used to improve their products, so this demo is not for confidential documents.
6. **Deletion limits.** Data is removed from the live database, but not from the host's backups until they expire. The extracted text of a document is still text that could be sensitive.
7. **Scale.** One process, with in-memory rate limits and processing queue. Uploads wait in the database until processed, so a restart mid-way resumes from there.
