// JSONL write-audit log. One line per write-tool invocation (plan, dry_run,
// execute, blocked). Daily files (audit-YYYYMMDD.jsonl) keep retention a
// simple delete-old-files operation. Logging must never block or fail a tool
// call — writeAuditEntry degrades to a stderr warning on any error and returns false;
// the gate refuses high/critical writes it cannot record.

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export type AuditPhase = "plan" | "dry_run" | "execute" | "blocked";
export type AuditOutcome = "success" | "error" | "blocked";

export interface AuditEntry {
  ts: string;
  event_id: string;
  tool: string;
  tier: string;
  phase: AuditPhase;
  args: Record<string, unknown>;
  args_hash: string;
  token_id?: string;
  /** Account name of the remote caller; absent for local (stdio) calls. */
  caller?: string;
  outcome: AuditOutcome;
  http_status?: number;
  error?: string;
  duration_ms?: number;
}

const SENSITIVE_KEY_FRAGMENTS = ["password", "passcode", "secret", "token", "key", "cookie", "auth"];
// "pin" only as a whole word (pin, wipe_pin), so keys like "mapping" or "shipping" are not hidden.
const isSensitiveKey = (k: string): boolean => {
  const lk = k.toLowerCase();
  return /(^|[^a-z])pin([^a-z]|$)/.test(lk) || SENSITIVE_KEY_FRAGMENTS.some((f) => lk.includes(f));
};

// Redacts at every depth: secrets inside nested bodies (profile payloads and other nested bodies) must not reach the audit file.
function redactValue(v: unknown, depth: number): unknown {
  if (depth > 6 || v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => redactValue(x, depth + 1));
  return redactArgs(v as Record<string, unknown>, depth + 1);
}

export function redactArgs(args: Record<string, unknown>, depth = 0): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) out[k] = isSensitiveKey(k) ? "[REDACTED]" : redactValue(v, depth);
  return out;
}

export function writeAuditEntry(dir: string, entry: AuditEntry): boolean {
  try {
    mkdirSync(dir, { recursive: true });
    const day = entry.ts.slice(0, 10).replace(/-/g, "");
    appendFileSync(join(dir, `audit-${day}.jsonl`), JSON.stringify(entry) + "\n");
    return true;
  } catch (err) {
    console.error(`[write-audit] failed to write audit entry: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

export function readAuditEntries(
  dir: string,
  filters: { since?: string; tool?: string; tier?: string; phase?: string; outcome?: string; limit?: number } = {},
): AuditEntry[] {
  if (!existsSync(dir)) return [];
  const entries: AuditEntry[] = [];
  for (const f of readdirSync(dir)) {
    if (!/^audit-\d{8}\.jsonl$/.test(f)) continue;
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (!line.trim()) continue;
      try { entries.push(JSON.parse(line) as AuditEntry); } catch { /* skip corrupt line */ }
    }
  }
  const since = filters.since ? Date.parse(filters.since) : null;
  const filtered = entries.filter((e) =>
    (since === null || Date.parse(e.ts) >= since) &&
    (!filters.tool || e.tool === filters.tool) &&
    (!filters.tier || e.tier === filters.tier) &&
    (!filters.phase || e.phase === filters.phase) &&
    (!filters.outcome || e.outcome === filters.outcome)
  );
  filtered.sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));
  return filtered.slice(0, filters.limit ?? 100);
}
