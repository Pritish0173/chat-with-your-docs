"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type ChatMessage, type DocumentInfo } from "../lib/api";
import { Chat } from "./chat";
import { Documents } from "./documents";

export default function Home() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [documents, setDocuments] = useState<DocumentInfo[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      const [me, docs, history] = await Promise.all([
        api<{ email: string }>("/auth/me"),
        api<DocumentInfo[]>("/documents"),
        api<ChatMessage[]>("/messages"),
      ]);
      setEmail(me.email);
      setDocuments(docs);
      setMessages(history);
      setError("");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) router.replace("/login");
      else setError((e as Error).message);
    }
  }, [router]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Poll only while something is being processed.
  const processing = documents.some((d) => d.status === "processing");
  useEffect(() => {
    if (!processing) return;
    const timer = setInterval(() => void refresh(), 2000);
    return () => clearInterval(timer);
  }, [processing, refresh]);

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  async function deleteAccount() {
    if (!confirm("Delete your account, all documents and all chats? This cannot be undone.")) return;
    await api("/account", { method: "DELETE" });
    router.replace("/login");
  }

  if (!email) return <p className="p-8 text-slate-500">{error || "Loading…"}</p>;

  return (
    <main className="flex h-dvh flex-col">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
        <h1 className="font-semibold">Chat with your documents</h1>
        <div className="flex gap-4 text-sm text-slate-500">
          <span className="hidden sm:inline">{email}</span>
          <button onClick={() => void logout()} className="hover:underline">Sign out</button>
          <button onClick={() => void deleteAccount()} className="text-red-600 hover:underline">Delete account</button>
        </div>
      </header>
      {error && <p role="alert" className="bg-red-50 px-4 py-2 text-sm text-red-700">{error}</p>}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside className="flex max-h-[40vh] flex-col border-b border-slate-200 bg-slate-100 md:max-h-none md:w-80 md:border-b-0 md:border-r">
          <Documents documents={documents} onChange={refresh} />
        </aside>
        <Chat messages={messages} ready={documents.some((d) => d.status === "ready")} onChange={refresh} />
      </div>
    </main>
  );
}
