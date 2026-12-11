import type { Page } from "./extract.ts";

export interface Chunk {
  page: number | null;
  content: string;
}

const TARGET = 1400;
const OVERLAP = 200;

const isRow = (line: string) => line.includes(" | ");
const columns = (line: string) => line.split(" | ").length;

function splitLong(line: string): string[] {
  const parts: string[] = [];
  while (line.length > TARGET) {
    const space = line.lastIndexOf(" ", TARGET);
    const cut = space > TARGET / 2 ? space : TARGET;
    parts.push(line.slice(0, cut));
    line = line.slice(cut).trim();
  }
  if (line) parts.push(line);
  return parts;
}

/**
 * Splits pages into chunks. A chunk never crosses a page, so every citation has
 * one exact page. When a chunk starts in the middle of a table (including a
 * table continued from the previous page), the header row is repeated so the
 * numbers keep their column names.
 */
export function chunkPages(pages: Page[]): Chunk[] {
  const chunks: Chunk[] = [];
  let header: string | null = null;

  for (const { page, lines } of pages) {
    let current: string[] = [];
    let length = 0;
    let fresh = false; // true once `current` holds a line not yet emitted

    const flush = () => {
      if (fresh) chunks.push({ page, content: current.join("\n") });
      fresh = false;
    };

    for (const line of lines.flatMap(splitLong)) {
      if (!isRow(line)) header = null;
      else if (!header || columns(line) > columns(header) + 1) header = line;

      if (fresh && length + line.length > TARGET) {
        flush();
        const tail: string[] = [];
        let size = 0;
        for (let i = current.length - 1; i >= 0 && size + current[i]!.length <= OVERLAP; i--) {
          tail.unshift(current[i]!);
          size += current[i]!.length;
        }
        current = tail;
        length = size;
      }
      if (!fresh && isRow(line) && header && header !== line && !current.includes(header)) {
        current.unshift(header);
        length += header.length;
      }
      current.push(line);
      length += line.length;
      fresh = true;
    }
    flush();
  }
  return chunks;
}
