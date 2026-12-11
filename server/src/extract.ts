import mammoth from "mammoth";
import { getDocumentProxy } from "unpdf";
import { limits } from "./config.ts";
import { UserError } from "./errors.ts";

export interface Page {
  /** 1-based page number, or null for formats without pages. */
  page: number | null;
  lines: string[];
}

export const SUPPORTED: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
};

export function mimeFor(name: string, data: Buffer): string {
  const extension = name.toLowerCase().split(".").pop() ?? "";
  const mime = SUPPORTED[extension];
  if (!mime) throw new UserError("Unsupported file type. Upload a PDF, DOCX, TXT, MD or CSV file.");
  if (extension === "pdf" && !data.subarray(0, 1024).includes("%PDF-")) throw new UserError("This file is not a valid PDF.");
  if (extension === "docx" && data.subarray(0, 2).toString() !== "PK") throw new UserError("This file is not a valid DOCX.");
  return mime;
}

export interface TextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

// PDFs have no notion of a table, only positioned text. Rebuild rows from the
// y coordinate and mark wide horizontal gaps as cell boundaries, so a value
// stays on the same line as its row label and column order is preserved.
export function layoutLines(items: TextItem[]): string[] {
  const rows: { y: number; items: TextItem[] }[] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.at(-1);
    if (row && Math.abs(row.y - item.y) <= Math.max(2, item.height * 0.5)) row.items.push(item);
    else rows.push({ y: item.y, items: [item] });
  }
  return rows.map((row) => {
    let line = "";
    let end = 0;
    for (const item of row.items.sort((a, b) => a.x - b.x)) {
      if (line) {
        const gap = item.x - end;
        const size = item.height || 10;
        if (gap > size * 1.2) line += " | ";
        else if (gap > size * 0.15 && !line.endsWith(" ") && !item.str.startsWith(" ")) line += " ";
      }
      line += item.str;
      end = item.x + item.width;
    }
    return line.replace(/\s+/g, " ").trim();
  });
}

async function extractPdf(data: Buffer): Promise<Page[]> {
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    pdf = await getDocumentProxy(new Uint8Array(data));
  } catch (error) {
    if (error instanceof Error && error.name === "PasswordException") throw new UserError("This PDF is password protected.");
    throw new UserError("This PDF could not be read. It may be corrupted.");
  }
  if (pdf.numPages > limits.pagesPerDocument) throw new UserError(`PDFs are limited to ${limits.pagesPerDocument} pages.`);

  const pages: Page[] = [];
  for (let number = 1; number <= pdf.numPages; number++) {
    const content = await (await pdf.getPage(number)).getTextContent();
    const items: TextItem[] = [];
    for (const item of content.items) {
      if (!("str" in item) || !item.str.trim()) continue;
      items.push({ str: item.str, x: item.transform[4], y: item.transform[5], width: item.width, height: item.height });
    }
    const lines = layoutLines(items).filter(Boolean);
    if (lines.length) pages.push({ page: number, lines });
  }
  if (!pages.length) throw new UserError("No text found. This looks like a scanned PDF, and OCR is not supported yet.");
  return pages;
}

function htmlToLines(html: string): string[] {
  const text = html
    .replace(/<\/p>\s*<\/(td|th)>/g, "</$1>")
    .replace(/<(td|th)([^>]*)>\s*<p>/g, "<$1$2>")
    .replace(/<\/(td|th)>\s*<(td|th)[^>]*>/g, " | ")
    .replace(/<\/(p|h[1-6]|li|tr)>|<br\s*\/?>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
  return text.split("\n").map((line) => line.trim()).filter(Boolean);
}

export async function extractPages(data: Buffer, mime: string): Promise<Page[]> {
  if (mime === SUPPORTED.pdf) return extractPdf(data);
  let lines: string[];
  if (mime === SUPPORTED.docx) {
    // Images are dropped: only text is searchable.
    const result = await mammoth.convertToHtml({ buffer: data }, { convertImage: mammoth.images.imgElement(async () => ({ src: "" })) });
    lines = htmlToLines(result.value);
  } else {
    lines = data.toString("utf8").replace(/\0/g, "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (mime === SUPPORTED.csv) lines = lines.map((line) => line.split(",").join(" | "));
  }
  if (!lines.length) throw new UserError("No text found in this file.");
  return [{ page: null, lines }];
}
