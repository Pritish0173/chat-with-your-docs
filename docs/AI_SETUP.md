# AI setup

Built with Claude Code. Standing project rules are in [CLAUDE.md](../CLAUDE.md).

## Main prompts
1. The assignment brief and the recruiter's email, with: "Tell me all i need to do".
2. "Didn't it say that tech stack can be anything. Just consider my resume" (with my resume attached).

## Where the AI was wrong, and how it was caught

**It picked the stack without looking at my background.** Claude proposed Postgres with pgvector and started installing it. The brief only fixes TypeScript, Next.js, Tailwind and Express. I stopped it and pointed it at my resume, and it switched to MongoDB, which I can explain and maintain.

**It used a library option that no longer exists.** In PDF extraction it passed `isEvalSupported: false` to pdf.js, an option from an older version. `tsc --noEmit` failed with "does not exist in type 'DocumentInitParameters'", and the option was removed.

**It assumed the free tier could take a whole document at once.** All tests passed with the offline stand-in, and small files worked with real Gemini. A 120-page PDF then failed with `429 ... limit: 100 ... Embed content requests per minute`. Processing now waits for the time the API asks and carries on.
