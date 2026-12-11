export interface DocumentInfo {
  id: string;
  name: string;
  size: number;
  version: number;
  status: "processing" | "ready" | "failed";
  error: string | null;
  pageCount: number | null;
}

export interface Citation {
  documentId: string;
  documentName: string;
  version: number;
  page: number | null;
  quote: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: "answered" | "not_found" | "removed" | null;
  claims: { text: string; citations: Citation[] }[];
  outdated: boolean;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const { method = "GET", body } = options;
  const isForm = body instanceof FormData;
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      "x-requested-with": "chatdocs",
      ...(body && !isForm ? { "content-type": "application/json" } : {}),
    },
    body: isForm ? body : body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(data?.error ?? "The server could not be reached. Try again.", response.status);
  return data as T;
}
