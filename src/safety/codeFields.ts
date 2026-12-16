// Code only the cells that hold a person (username, full name, email...) in a finished report file, and leave
// everything else (device names, app names, ordinary words) as it is. Tables in CSV, TSV, Markdown and HTML, and
// keys in JSON. Any other text (and JSON that does not parse) goes through `sweep`, which codes the names already
// learned, so a file type this does not understand is never passed through as it is.
// ponytail: a cell is matched by its column header; a name written in free text is found only if it was learned.

import { isUserColumn } from "./hideUsernames.js";

const CODE_ONLY = /^user-[0-9a-f]{8}$/;
type CodeName = (raw: string) => string;
/** Codes the real names already learned, wherever they appear in a text. */
export type Sweep = (text: string) => string;

const codeCell = (cell: string, codeName: CodeName): string => {
  const value = cell.trim();
  return value === "" || CODE_ONLY.test(value) ? cell : cell.replace(value, codeName(value));
};

const csvEscape = (cell: string, delimiter = ","): string => (cell.includes(delimiter) || /["\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);

/** The value of one raw CSV cell: quotes removed and doubled quotes folded. */
export const csvValue = (raw: string): string => (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1).replace(/""/g, '"') : raw);

/** Splits CSV text into records of raw cells (quotes kept) plus each record's line ending. A quoted cell may span lines. */
export function csvRecords(text: string, delimiter = ","): Array<{ cells: string[]; eol: string }> {
  const records: Array<{ cells: string[]; eol: string }> = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      cell += c;
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    } else if (c === '"') { quoted = true; cell += c; }
    else if (c === delimiter) { cells.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      const eol = c === "\r" && text[i + 1] === "\n" ? (i++, "\r\n") : c;
      cells.push(cell); records.push({ cells, eol }); cells = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || cells.length > 0) { cells.push(cell); records.push({ cells, eol: "" }); }
  return records;
}

function codeCsv(text: string, codeName: CodeName, delimiter = ","): string {
  const records = csvRecords(text, delimiter);
  const columns = (records[0]?.cells ?? []).flatMap((h, i) => (isUserColumn(csvValue(h)) ? [i] : []));
  if (columns.length === 0) return text;
  return records.map((record, n) => {
    const cells = n === 0 ? record.cells : record.cells.map((raw, i) => {
      if (!columns.includes(i)) return raw;
      const value = csvValue(raw);
      const coded = codeCell(value, codeName);
      return coded === value ? raw : csvEscape(coded, delimiter);
    });
    return cells.join(delimiter) + record.eol;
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

function codeJson(text: string, codeName: CodeName, sweep?: Sweep): string {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v === null || typeof v !== "object") return v;
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => {
      if (!isUserColumn(k)) return [k, walk(x)];
      if (typeof x === "string") return [k, codeCell(x, codeName)];
      return [k, Array.isArray(x) ? x.map((e) => (typeof e === "string" ? codeCell(e, codeName) : walk(e))) : walk(x)];
    }));
  };
  // Not one JSON document (for example one object per line): code each line that parses, sweep the rest.
  const lines = (): string => text.split("\n").map((line) => {
    if (line.trim() === "") return line;
    try { return JSON.stringify(walk(JSON.parse(line))); } catch { return sweep ? sweep(line) : line; }
  }).join("\n");
  try { return JSON.stringify(walk(JSON.parse(text)), null, text.includes("\n") ? 2 : 0); } catch { return lines(); }
}

export function codeFields(text: string, extension: string, codeName: CodeName, sweep?: Sweep): string {
  switch (extension.toLowerCase()) {
    case ".csv": return codeCsv(text, codeName);
    case ".tsv": return codeCsv(text, codeName, "\t");
    case ".md": return codeMarkdown(text, codeName);
    case ".html": case ".htm": return codeHtml(text, codeName);
    case ".json": return codeJson(text, codeName, sweep);
    default: return sweep ? sweep(text) : text;
  }
}
