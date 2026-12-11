"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, type ChatMessage, type Citation } from "../lib/api";

function Source({ citation, number }: { citation: Citation; number: number }) {
  const where = citation.page ? `, page ${citation.page}` : "";
  const href = `/api/documents/${citation.documentId}/file${citation.page ? `#page=${citation.page}` : ""}`;
  return (
    <li className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
      <a href={href} target="_blank" rel="noreferrer" className="font-medium text-indigo-700 hover:underline">
        [{number}] {citation.documentName}
        {where}
      </a>
      <blockquote className="mt-1 whitespace-pre-wrap border-l-2 border-slate-300 pl-2 text-slate-600">{citation.quote}</blockquote>
    </li>
  );
}

// Answers are rendered as plain text, never as HTML or Markdown, so text from a
// document cannot turn into a link or an image request.
function Answer({ message }: { message: ChatMessage }) {
  const sources: Citation[] = [];
  const numberOf = (c: Citation) => {
    const index = sources.findIndex((s) => s.documentId === c.documentId && s.page === c.page && s.quote === c.quote);
    return index >= 0 ? index + 1 : sources.push(c);
  };
  const claims = message.claims.map((claim) => ({ text: claim.text, refs: [...new Set(claim.citations.map(numberOf))] }));

  if (message.status !== "answered") {
    return <p className="italic text-slate-500">{message.content}</p>;
  }
  return (
    <>
      {message.outdated && (
        <p className="mb-2 rounded bg-amber-100 px-2 py-1 text-sm text-amber-800">
          A document changed after this answer. Ask again for an up-to-date one.
        </p>
      )}
      <div className={message.outdated ? "opacity-50" : ""}>
        <div className="space-y-1">
          {claims.map((claim, i) => (
            <p key={i}>
              {claim.text} <span className="text-xs font-medium text-indigo-600">{claim.refs.map((n) => `[${n}]`).join("")}</span>
            </p>
          ))}
        </div>
        {message.content.endsWith("verified against your documents.)") && (
          <p className="mt-2 text-sm text-amber-700">Part of the answer was left out because it could not be verified.</p>
        )}
        <ul className="mt-3 space-y-2">
          {sources.map((citation, i) => (
            <Source key={i} citation={citation} number={i + 1} />
          ))}
        </ul>
      </div>
    </>
  );
}

export function Chat({ messages, ready, onChange }: { messages: ChatMessage[]; ready: boolean; onChange: () => Promise<void> }) {
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length, pending]);

  async function send(event: FormEvent) {
    event.preventDefault();
    const text = question.trim();
    if (!text || pending) return;
    setPending(text);
    setQuestion("");
    setError("");
    try {
      await api("/chat", { method: "POST", body: { question: text } });
      await onChange();
    } catch (e) {
      setError((e as Error).message);
      setQuestion(text);
    } finally {
      setPending("");
    }
  }

  async function clear() {
    if (!confirm("Clear the whole conversation?")) return;
    await api("/messages", { method: "DELETE" });
    await onChange();
  }

  const bubble = "ml-auto w-fit max-w-[80%] whitespace-pre-wrap rounded-2xl bg-indigo-600 px-4 py-2 text-white";

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-3xl space-y-4">
          {messages.length === 0 && !pending && (
            <p className="mt-16 text-center text-slate-500">
              {ready ? "Ask a question about your documents." : "Upload a document to get started."}
            </p>
          )}
          {messages.map((m) =>
            m.role === "user" ? (
              <div key={m.id} className={bubble}>{m.content}</div>
            ) : (
              <div key={m.id} className="rounded-2xl border border-slate-200 bg-white p-4">
                <Answer message={m} />
              </div>
            ),
          )}
          {pending && (
            <>
              <div className={bubble}>{pending}</div>
              <p className="animate-pulse text-sm text-slate-500">Searching your documents and checking the sources…</p>
            </>
          )}
          <div ref={bottom} />
        </div>
      </div>
      <form onSubmit={send} className="border-t border-slate-200 bg-white p-4">
        <div className="mx-auto max-w-3xl">
          {error && <p role="alert" className="mb-2 text-sm text-red-600">{error}</p>}
          <div className="flex gap-2">
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={2000}
              disabled={!ready}
              placeholder={ready ? "Ask a question…" : "Waiting for a document to be ready…"}
              aria-label="Question"
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100"
            />
            <button disabled={!ready || !!pending || !question.trim()} className="rounded-lg bg-indigo-600 px-4 font-medium text-white hover:bg-indigo-700 disabled:opacity-50">
              Ask
            </button>
          </div>
          <div className="mt-2 flex justify-between text-xs text-slate-500">
            <span>Check the quoted source before making a decision.</span>
            {messages.length > 0 && <button type="button" onClick={() => void clear()} className="hover:underline">Clear chat</button>}
          </div>
        </div>
      </form>
    </section>
  );
}
