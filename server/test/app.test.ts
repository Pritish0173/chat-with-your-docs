// End-to-end tests of the six things early users asked for. They run the real
// API against a throwaway MongoDB, with an offline stand-in for the model.
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import OpenAI from "openai";
import PDFDocument from "pdfkit";
import { createApp } from "../src/app.ts";
import { cleanMongoUri } from "../src/config.ts";
import { extractPages, SUPPORTED } from "../src/extract.ts";
import { openDb, type Db } from "../src/db.ts";
import { UserError } from "../src/errors.ts";
import { fakeLlm, withRateLimitRetry, type Llm, type RawAnswer } from "../src/llm.ts";

let db: Db;
let base: string;
let server: ReturnType<ReturnType<typeof createApp>["app"]["listen"]>;
let documents: ReturnType<typeof createApp>["documents"];
/** Lets a test make the "model" misbehave. */
let override: RawAnswer | null = null;
/** Makes question embedding fail like an exhausted free-tier quota. */
let embeddingsLimited = false;

before(async () => {
  db = await openDb({});
  const fake = fakeLlm();
  const llm: Llm = {
    embed: async (texts, kind) => {
      if (embeddingsLimited && kind === "query") throw new UserError("The AI service's usage limit was reached.", 429);
      return fake.embed(texts, kind);
    },
    answer: async (r) => override ?? fake.answer(r),
  };
  const created = createApp(db, llm);
  documents = created.documents;
  server = created.app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

after(async () => {
  server?.close();
  await db?.close();
});

async function signUp(email: string) {
  let cookie = "";
  const call = async (path: string, method = "GET", body?: unknown) => {
    const isForm = body instanceof FormData;
    const response = await fetch(base + path, {
      method,
      headers: {
        cookie,
        "x-requested-with": "chatdocs",
        ...(body && !isForm ? { "content-type": "application/json" } : {}),
      },
      body: isForm ? body : body ? JSON.stringify(body) : undefined,
    });
    cookie = response.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    const text = await response.text();
    let data: any = text;
    try {
      data = JSON.parse(text);
    } catch {}
    return { status: response.status, data };
  };
  assert.equal((await call("/auth/signup", "POST", { email, password: "test-password-123" })).status, 201);

  const upload = async (name: string, content: string | Buffer) => {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(Buffer.from(content))]), name);
    const response = await call("/documents", "POST", form);
    await documents.idle();
    return response;
  };
  const ask = async (question: string) => {
    const response = await call("/chat", "POST", { question });
    assert.equal(response.status, 200, JSON.stringify(response.data));
    return response.data[1];
  };
  return { call, upload, ask };
}

function tablePdf(rows: string[][]): Promise<Buffer> {
  return new Promise((resolve) => {
    const pdf = new PDFDocument();
    const parts: Buffer[] = [];
    pdf.on("data", (part) => parts.push(part));
    pdf.on("end", () => resolve(Buffer.concat(parts)));
    pdf.text("Price list", 50, 50);
    pdf.addPage();
    rows.forEach((row, y) => row.forEach((cell, x) => pdf.text(cell, 50 + x * 150, 80 + y * 20, { lineBreak: false })));
    pdf.end();
  });
}

describe("answers show their source and refuse when unsupported", () => {
  it("cites the document and quote", async () => {
    const user = await signUp("cite@example.com");
    await user.upload("policy.txt", "The notice period for termination is 30 days.");
    const answer = await user.ask("What is the notice period for termination?");
    assert.equal(answer.status, "answered");
    assert.equal(answer.claims[0].citations[0].documentName, "policy.txt");
    assert.match(answer.claims[0].citations[0].quote, /30 days/);
  });

  it("says it could not find an answer", async () => {
    const user = await signUp("unknown@example.com");
    await user.upload("policy.txt", "The notice period for termination is 30 days.");
    const answer = await user.ask("Who won the football match?");
    assert.equal(answer.status, "not_found");
    assert.equal(answer.claims.length, 0);
  });

  it("drops a claim whose quote is invented", async () => {
    const user = await signUp("invented@example.com");
    await user.upload("policy.txt", "The notice period for termination is 30 days.");
    override = { answerable: true, claims: [{ text: "You can leave any time.", citations: [{ source: 1, quote: "employees may leave at any time" }] }] };
    const answer = await user.ask("What is the notice period?");
    override = null;
    assert.equal(answer.status, "not_found");
    assert.doesNotMatch(answer.content, /leave any time/);
  });

  it("accepts a quote that adds a currency symbol to a table cell", async () => {
    const user = await signUp("currency@example.com");
    await user.upload("rates.txt", "Head of household | 23,625");
    override = { answerable: true, claims: [{ text: "The amount for head of household is $23,625.", citations: [{ source: 1, quote: "Head of household | $23,625" }] }] };
    const answer = await user.ask("What is the head of household amount?");
    override = null;
    assert.equal(answer.status, "answered");
  });

  it("drops a claim with a number the source does not contain", async () => {
    const user = await signUp("number@example.com");
    await user.upload("policy.txt", "The notice period for termination is 30 days.");
    override = { answerable: true, claims: [{ text: "The notice period is 90 days.", citations: [{ source: 1, quote: "notice period for termination" }] }] };
    const answer = await user.ask("What is the notice period?");
    override = null;
    assert.equal(answer.status, "not_found");
  });
});

describe("documents are private", () => {
  it("hides one user's documents, files and answers from another", async () => {
    const alice = await signUp("alice@example.com");
    const mallory = await signUp("mallory@example.com");
    const { data } = await alice.upload("secret.txt", "The vault access code is 7421.");

    assert.deepEqual((await mallory.call("/documents")).data, []);
    assert.equal((await mallory.call(`/documents/${data.id}`, "DELETE")).status, 404);
    assert.equal((await mallory.ask("What is the vault access code?")).status, "not_found");

    const form = new FormData();
    form.set("replaceId", data.id);
    form.set("file", new Blob(["overwritten"]), "secret.txt");
    assert.equal((await mallory.call("/documents", "POST", form)).status, 404);

    assert.match((await alice.ask("What is the vault access code?")).content, /7421/);
    assert.deepEqual((await mallory.call("/messages")).data.filter((m: any) => m.content.includes("7421")), []);
  });

  it("rejects requests without a session", async () => {
    assert.equal((await fetch(`${base}/documents`)).status, 401);
  });
});

describe("new versions replace old ones", () => {
  it("answers only from the latest upload and flags old answers", async () => {
    const user = await signUp("version@example.com");
    await user.upload("handbook.txt", "The annual leave allowance is 20 days.");
    assert.match((await user.ask("What is the annual leave allowance?")).content, /20 days/);

    await user.upload("handbook.txt", "The annual leave allowance is 25 days.");
    const answer = await user.ask("What is the annual leave allowance?");
    assert.match(answer.content, /25 days/);
    assert.doesNotMatch(JSON.stringify(answer), /20 days/);

    assert.equal((await user.call("/documents")).data.length, 1);
    const messages = (await user.call("/messages")).data;
    assert.equal(messages[1].outdated, true);
    assert.equal(await db.chunks.countDocuments({ content: /allowance is 20 days/ }), 0);
  });
});

describe("PDF tables", () => {
  it("keeps a row's cells together and cites the page", async () => {
    const user = await signUp("table@example.com");
    const pdf = await tablePdf([
      ["Plan", "Monthly price", "Seats"],
      ["Starter plan", "19", "3"],
      ["Business tier plan", "99", "25"],
    ]);
    await user.upload("prices.pdf", pdf);
    const answer = await user.ask("Business tier plan cost?");
    assert.equal(answer.status, "answered");
    assert.match(answer.claims[0].citations[0].quote, /Business tier plan \| 99 \| 25/);
    assert.equal(answer.claims[0].citations[0].page, 2);
  });

  it("explains why a broken PDF failed", async () => {
    const user = await signUp("broken@example.com");
    await user.upload("broken.pdf", "%PDF-1.4 this is not really a pdf");
    const [doc] = (await user.call("/documents")).data;
    assert.equal(doc.status, "failed");
    assert.ok(doc.error);
  });
});

describe("multi-column PDF pages", () => {
  function columnPdf(): Promise<Buffer> {
    return new Promise((resolve) => {
      const pdf = new PDFDocument({ margin: 50 });
      const parts: Buffer[] = [];
      pdf.on("data", (part) => parts.push(part));
      pdf.on("end", () => resolve(Buffer.concat(parts)));
      const first = Array.from({ length: 14 }, (_, i) => `Alpha rule ${i + 1} says every report must be filed by the first office.`).join(" ");
      const second = Array.from({ length: 14 }, (_, i) => `Beta rule ${i + 1} says every payment must be approved by the second office.`).join(" ");
      pdf.fontSize(10).text(first, 50, 60, { width: 220, align: "left" });
      pdf.text(second, 320, 60, { width: 220, align: "left" });
      pdf.end();
    });
  }

  it("reads one column after the other, not across", async () => {
    const [page] = await extractPages(await columnPdf(), SUPPORTED.pdf!);
    const lines = page!.lines;
    const lastAlpha = lines.map((l) => l.includes("Alpha")).lastIndexOf(true);
    const firstBeta = lines.findIndex((l) => l.includes("Beta"));
    assert.ok(firstBeta > lastAlpha, "the whole left column should come before the right column");
    assert.ok(lines.every((l) => !(l.includes("Alpha") && l.includes("Beta"))), "no line mixes the two columns");
  });

  it("does not split a table into columns", async () => {
    const pages = await extractPages(
      await tablePdf([
        ["Plan", "Monthly price", "Seats"],
        ["Starter plan", "19", "3"],
        ["Business plan", "99", "25"],
      ]),
      SUPPORTED.pdf!,
    );
    const lines = pages.flatMap((p) => p.lines);
    assert.ok(lines.includes("Business plan | 99 | 25"), `rows should stay together, got: ${JSON.stringify(lines)}`);
  });
});

describe("MONGODB_URI from a hosting dashboard", () => {
  const uri = "mongodb+srv://user:pass@cluster0.example.mongodb.net/?retryWrites=true";
  it("forgives spaces, quotes and a pasted variable name", () => {
    assert.equal(cleanMongoUri(`  ${uri}  `), uri);
    assert.equal(cleanMongoUri(`"${uri}"`), uri);
    assert.equal(cleanMongoUri(`'${uri}'`), uri);
    assert.equal(cleanMongoUri(`MONGODB_URI=${uri}`), uri);
    assert.equal(cleanMongoUri(""), "");
  });

  it("refuses a value that is not a connection string, without printing it", async () => {
    await assert.rejects(
      openDb({ uri: "cluster0.example.mongodb.net secret-password" }),
      (error: Error) => /does not start with mongodb/.test(error.message) && !error.message.includes("secret-password"),
    );
  });
});

describe("AI service rate limits", () => {
  const limited = () => new OpenAI.APIError(429, undefined, "Please retry in 12.5s.", undefined);

  it("waits as long as asked, then succeeds", async () => {
    const waits: number[] = [];
    let calls = 0;
    const result = await withRateLimitRetry(
      async () => {
        if (++calls < 3) throw limited();
        return "ok";
      },
      5,
      async (ms) => void waits.push(ms),
    );
    assert.equal(result, "ok");
    assert.deepEqual(waits, [13500, 13500]);
  });

  it("gives up with a message the user can act on", async () => {
    await assert.rejects(
      withRateLimitRetry(async () => Promise.reject(limited()), 0),
      /usage limit was reached/,
    );
  });
});

describe("uploaded files are not kept", () => {
  it("deletes the file once it has been processed", async () => {
    const user = await signUp("nofile@example.com");
    await user.upload("notes.txt", "The warehouse opens at 7 am.");
    assert.equal(await db.files.countDocuments(), 0);
    assert.equal((await user.ask("What time does the warehouse opens?")).status, "answered");
  });

  it("deletes the file when processing fails", async () => {
    const user = await signUp("nofilefail@example.com");
    await user.upload("broken.pdf", "%PDF-1.4 this is not really a pdf");
    assert.equal(await db.files.countDocuments(), 0);
  });

  it("has no route that serves the original file", async () => {
    const user = await signUp("nofileroute@example.com");
    const { data } = await user.upload("notes.txt", "The warehouse opens at 7 am.");
    assert.equal((await user.call(`/documents/${data.id}/file`)).status, 404);
  });
});

describe("embedding quota exhausted", () => {
  it("still answers from keyword search", async () => {
    const user = await signUp("quota@example.com");
    await user.upload("policy.txt", "The notice period for termination is 30 days.");
    embeddingsLimited = true;
    try {
      const answer = await user.ask("What is the notice period for termination?");
      assert.equal(answer.status, "answered");
      assert.match(answer.content, /30 days/);
    } finally {
      embeddingsLimited = false;
    }
  });
});

describe("delete means gone", () => {
  it("removes the file, the text and answers that used it", async () => {
    const user = await signUp("delete@example.com");
    const { data } = await user.upload("contract.txt", "The cancellation fee is 450 dollars.");
    await user.ask("What is the cancellation fee?");

    assert.equal((await user.call(`/documents/${data.id}`, "DELETE")).status, 200);

    assert.doesNotMatch(JSON.stringify((await user.call("/messages")).data), /450/);
    assert.equal(await db.chunks.countDocuments({ content: /450 dollars/ }), 0);
    assert.equal((await user.ask("What is the cancellation fee?")).status, "not_found");
  });
});
