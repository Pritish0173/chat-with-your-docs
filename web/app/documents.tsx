"use client";

import { useRef, useState } from "react";
import { api, type DocumentInfo } from "../lib/api";

const ACCEPT = ".pdf,.docx,.txt,.md,.csv";

export function Documents({ documents, onChange }: { documents: DocumentInfo[]; onChange: () => Promise<void> }) {
  const picker = useRef<HTMLInputElement>(null);
  const replaceId = useRef<string | null>(null);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);

  function choose(id: string | null) {
    replaceId.current = id;
    picker.current?.click();
  }

  async function upload(files: File[]) {
    setUploading(true);
    setError("");
    try {
      for (const file of files) {
        const form = new FormData();
        if (replaceId.current) form.set("replaceId", replaceId.current);
        form.set("file", file);
        await api("/documents", { method: "POST", body: form });
        await onChange();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
      await onChange();
    }
  }

  async function remove(doc: DocumentInfo) {
    if (!confirm(`Delete "${doc.name}"? The file, its text and any answers that used it will be removed. This cannot be undone.`)) return;
    setError("");
    try {
      await api(`/documents/${doc.id}`, { method: "DELETE" });
    } catch (e) {
      setError((e as Error).message);
    }
    await onChange();
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="p-4">
        <button onClick={() => choose(null)} disabled={uploading} className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50">
          {uploading ? "Uploading…" : "Upload documents"}
        </button>
        <p className="mt-2 text-xs text-slate-500">PDF, DOCX, TXT, MD or CSV, up to 15 MB. Uploading the same file name replaces the old version.</p>
        {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
        <input
          ref={picker}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) void upload(replaceId.current ? files.slice(0, 1) : files);
          }}
        />
      </div>
      <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 pb-4">
        {documents.length === 0 && <li className="text-sm text-slate-500">No documents yet.</li>}
        {documents.map((doc) => (
          <li key={doc.id} className="rounded-lg border border-slate-200 bg-white p-3">
            <a href={`/api/documents/${doc.id}/file`} target="_blank" rel="noreferrer" className="block truncate text-sm font-medium hover:underline" title={doc.name}>
              {doc.name}
            </a>
            <p className="mt-1 text-xs text-slate-500">
              Version {doc.version}
              {doc.pageCount ? ` · ${doc.pageCount} pages` : ""} ·{" "}
              {doc.status === "ready" && <span className="text-emerald-600">Ready</span>}
              {doc.status === "processing" && <span className="animate-pulse text-amber-600">Processing…</span>}
              {doc.status === "failed" && <span className="text-red-600">Failed</span>}
            </p>
            {doc.error && <p className="mt-1 text-xs text-red-600">{doc.error}</p>}
            <div className="mt-2 flex gap-3 text-xs">
              <button onClick={() => choose(doc.id)} disabled={uploading} className="text-indigo-600 hover:underline">Upload new version</button>
              <button onClick={() => void remove(doc)} className="text-red-600 hover:underline">Delete</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
