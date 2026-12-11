# AI setup

Built with Claude Code. Standing project rules are in [CLAUDE.md](../CLAUDE.md).

## Main prompts
1. The assignment brief and the recruiter's email, with: "Tell me all i need to do".
2. "Didn't it say that tech stack can be anything. Just consider my resume" (with my resume attached).
3. "Can i have some option or alternative with no payment?" followed by "Yes, switch to Gemini", which moved the app to Gemini's free tier.
4. "I'd rather not store them", which made the app delete each uploaded file once it is processed.
5. "Yes, run IRS guide", which tested the app on a real 31-page government PDF and found the problems described below.

## Where the AI was wrong, and how it was caught

**It picked the stack without looking at my background.** Claude proposed Postgres with pgvector and started installing it. The brief only fixes TypeScript, Next.js, Tailwind and Express. I stopped it and pointed it at my resume, and it switched to MongoDB, which I can explain and maintain.

**It used a library option that no longer exists.** In PDF extraction it passed `isEvalSupported: false` to pdf.js, an option from an older version. `tsc --noEmit` failed with "does not exist in type 'DocumentInitParameters'", and the option was removed.

**It assumed the free tier could take a whole document at once.** All tests passed with the offline stand-in, and small files worked with real Gemini. A 120-page PDF then failed with `429 ... limit: 100 ... Embed content requests per minute`. Processing now waits for the time the API asks and carries on.

**It assumed PDF text could be read line by line.** The first extractor worked on every PDF Claude generated for tests, with tables kept intact. I then ran IRS Publication 501, which has three text columns per page. The extractor read straight across the columns, so sentences from different columns were mixed together and the citations showed the garbled text. Real answers suffered: "does a blind person get a higher standard deduction?" was refused even though the page says so. I caught it by reading the extracted text of one page and the quotes the app showed, not just the answers. I fixed it by detecting column gutters (only on pages of long prose lines, so tables are not split) and added a test that fails without the fix. Pages that mix full-width blocks with columns still come out partly scrambled; this is listed as a risk in the README.

**It treated "all tests pass" as proof the app works.** The tests use an offline stand-in for the model, so they could not show how real answers behave. Running the real model on the IRS guide showed two more bugs the tests missed. The verifier rejected a correct answer because the model wrote "$23,625" for a table cell that says "23,625" (fixed, with a test). And Gemini's free tier turned out to allow only 1,000 embeddings per day, which my testing used up, so I moved to a newer embedding model and made questions fall back to keyword search if the limit is hit.

**Results still vary.** On the IRS guide the same question was sometimes answered and sometimes refused between runs, because the model's quotes occasionally fail the exact-match check. The app refuses rather than guesses, but I have not reduced these false refusals.
