"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api } from "../../lib/api";

export default function Login() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await api(`/auth/${mode}`, { method: "POST", body: { email: form.get("email"), password: form.get("password") } });
      router.replace("/");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const input = "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200";

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-xl font-semibold">Chat with your documents</h1>
        <p className="mt-1 text-sm text-slate-500">Your documents are visible only to you. Every answer shows where it came from.</p>
        <p className="mt-2 text-xs text-amber-700">Demo: text is processed by a third-party AI service. Don&apos;t upload confidential documents.</p>
        <form onSubmit={submit} className="mt-6 space-y-4">
          <label className="block text-sm font-medium">
            Email
            <input name="email" type="email" required autoComplete="email" className={input} />
          </label>
          <label className="block text-sm font-medium">
            Password
            <input name="password" type="password" required minLength={8} maxLength={72} autoComplete={mode === "signup" ? "new-password" : "current-password"} className={input} />
          </label>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          <button disabled={busy} className="w-full rounded-lg bg-indigo-600 py-2 font-medium text-white hover:bg-indigo-700 disabled:opacity-50">
            {mode === "signup" ? "Create account" : "Sign in"}
          </button>
        </form>
        <button
          type="button"
          onClick={() => { setMode(mode === "signup" ? "login" : "signup"); setError(""); }}
          className="mt-4 w-full text-sm text-indigo-600 hover:underline"
        >
          {mode === "signup" ? "I already have an account" : "Create a new account"}
        </button>
      </div>
    </main>
  );
}
