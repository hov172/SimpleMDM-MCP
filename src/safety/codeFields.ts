// Code only the cells that hold a person (username, full name, email...) in a finished report file, and leave
// everything else (device names, app names, ordinary words) as it is. Tables in CSV, Markdown and HTML, and
// keys in JSON. Other text is not changed.
// ponytail: a cell is matched by its column header; a name written in free text is not found. CSV is read line by
// line, so a quoted cell that spans lines is not handled.

import { csvCells, isUserColumn } from "./hideUsernames.js";

const CODE_ONLY = /^user-[0-9a-f]{8}$/;
type CodeName = (raw: string) => string;

const codeCell = (cell: string, codeName: CodeName): string => {
  const value = cell.trim();
  return value === "" || CODE_ONLY.test(value) ? cell : cell.replace(value, codeName(value));
};

const csvEscape = (cell: string): string => (/[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);

function codeCsv(text: string, codeName: CodeName): string {
  const parts = text.split(/(\r?\n)/); // keeps each line ending
  const columns = csvCells(parts[0] ?? "").flatMap((h, i) => (isUserColumn(h) ? [i] : []));
  if (columns.length === 0) return text;
  return parts.map((line, n) => {
    if (n === 0 || n % 2 === 1 || line === "") return line;
    const cells = csvCells(line);
    return cells.map((c, i) => csvEscape(columns.includes(i) ? codeCell(c, codeName) : c)).join(",");
  }).join("");
}

function codeMarkdown(text: string, codeName: CodeName): string {
  const lines = text.split("\n");
  const split = (l: string): string[] => l.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|");
  let columns: number[] = [];
  return lines.map((line, n) => {
    if (!line.trimStart().startsWith("|")) { columns = []; return line; }
    const next = lines[n + 1] ?? "";
    if (/^\s*\|?\s*:?-{3,}/.test(next) && !/^\s*\|?\s*:?-{3,}/.test(line)) { // a header row
      columns = split(line).flatMap((h, i) => (isUserColumn(h.trim()) ? [i] : []));
      return line;
    }
    if (columns.length === 0 || /^\s*\|?\s*:?-{3,}/.test(line)) return line;
    return `|${split(line).map((c, i) => (columns.includes(i) ? codeCell(c, codeName) : c)).join("|")}|`;
  }).join("\n");
}

function codeHtml(text: string, codeName: CodeName): string {
  return text.replace(/<table[\s\S]*?<\/table>/g, (table) => {
    let columns: number[] = [];
    return table.replace(/<tr[\s\S]*?<\/tr>/g, (row) => {
      const cells = [...row.matchAll(/<(th|td)([^>]*)>([\s\S]*?)<\/\1>/g)];
      if (cells.some((c) => c[1] === "th")) { columns = cells.flatMap((c, i) => (isUserColumn(c[3].replace(/<[^>]+>/g, "").trim()) ? [i] : [])); return row; }
      let i = -1;
      return row.replace(/<(td)([^>]*)>([\s\S]*?)<\/td>/g, (all, tag, attrs, body) =>
        (columns.includes(++i) && !body.includes("<") ? `<${tag}${attrs}>${codeCell(body, codeName)}</td>` : all));
    });
  });
}

function codeJson(text: string, codeName: CodeName): string {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v === null || typeof v !== "object") return v;
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) =>
      [k, typeof x === "string" && isUserColumn(k) ? codeCell(x, codeName) : walk(x)]));
  };
  try { return JSON.stringify(walk(JSON.parse(text)), null, text.includes("\n") ? 2 : 0); } catch { return text; }
}

export function codeFields(text: string, extension: string, codeName: CodeName): string {
  switch (extension.toLowerCase()) {
    case ".csv": return codeCsv(text, codeName);
    case ".md": return codeMarkdown(text, codeName);
    case ".html": case ".htm": return codeHtml(text, codeName);
    case ".json": return codeJson(text, codeName);
    default: return text;
  }
}
