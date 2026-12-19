// Cairn meeting notes. When a call with at least two people ends, Rondo adds a row to the "Rondo meetings"
// database in Cairn's Studiko workspace: title, date, minutes, first names, kind, a link to the recordings
// page, and as the row's page the meeting's notes (poll results, questions, the pinned message and links
// shared in public chat; see notes.ts). Never private messages, files, captions or audio. Off until an
// admin pastes a Cairn API token on the home page (or the CAIRN_API_KEY secret is set). Rooms owned by
// Nightingale or Curanostics addresses and breakout rooms are never logged (see hosts.ts).

import { openUrl, sealUrl } from "./calendar";
import type { Env } from "./env";
import { isPrivateOwner } from "./hosts";

const KEY = "cairn_key";

export function cleanCairnKey(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const k = v.trim();
  return /^ck_[0-9a-f]{48}$/.test(k) ? k : null;
}

export async function saveCairnKey(env: Env, key: string | null): Promise<void> {
  if (!key) {
    await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(KEY).run();
    return;
  }
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(KEY, await sealUrl(env, key), Date.now())
    .run();
}

export async function loadCairnKey(env: Env): Promise<string | null> {
  if (env.CAIRN_API_KEY) return env.CAIRN_API_KEY;
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(KEY).first<{ value: string }>();
  return row ? cleanCairnKey(await openUrl(env, row.value)) : null;
}

const cairnBase = (env: Env) => (env.CAIRN_URL || "https://cairn.studiko.app").replace(/\/+$/, "");

// Checks a token can read the meetings database before it is saved.
export async function checkCairnKey(env: Env, key: string): Promise<"ok" | "rejected" | "no_database" | "unreachable"> {
  if (!env.CAIRN_MEETINGS_DB) return "no_database";
  try {
    const res = await fetch(`${cairnBase(env)}/v1/databases/${encodeURIComponent(env.CAIRN_MEETINGS_DB)}/rows?limit=1`, { headers: { Authorization: `Bearer ${key}` } });
    if (res.ok) return "ok";
    if (res.status === 401 || res.status === 403) return "rejected";
    if (res.status === 404) return "no_database";
    return "unreachable";
  } catch {
    return "unreachable";
  }
}

export interface MeetingLog {
  code: string;
  title: string;
  kind: string;
  owner: string | null;
  startedAt: number;
  endedAt: number;
  names: string[];
  recorded: boolean;
  breakout?: boolean;
  notes?: string;
}

export const MIN_LOG_MS = 2 * 60_000;

export function shouldLog(m: MeetingLog): boolean {
  return m.names.length >= 2 && m.endedAt - m.startedAt >= MIN_LOG_MS && !isPrivateOwner(m.owner) && !m.breakout;
}

export function cairnRow(m: MeetingLog, publicUrl: string) {
  const kind = m.kind === "calla" ? "Calla" : m.kind === "named" ? "Named" : "Instant";
  const props: Record<string, unknown> = {
    Meeting: m.title.slice(0, 120) || "Meeting",
    When: new Date(m.startedAt).toISOString().slice(0, 10),
    Minutes: Math.max(1, Math.round((m.endedAt - m.startedAt) / 60_000)),
    People: m.names.map((n) => n.split(/\s+/)[0]).slice(0, 12).join(", "),
    Kind: kind,
    Room: m.code,
  };
  if (m.recorded) props.Recording = `${publicUrl}/#recordings`;
  return props;
}

export async function logMeeting(env: Env, m: MeetingLog): Promise<void> {
  if (!env.CAIRN_MEETINGS_DB || !shouldLog(m)) return;
  const key = await loadCairnKey(env);
  if (!key) return;
  try {
    const res = await fetch(`${cairnBase(env)}/v1/databases/${encodeURIComponent(env.CAIRN_MEETINGS_DB)}/rows`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ properties: cairnRow(m, env.PUBLIC_URL), ...(m.notes ? { text: m.notes } : {}) }),
    });
    if (!res.ok) console.error("cairn log failed", res.status);
  } catch (e) {
    console.error("cairn log failed", e instanceof Error ? e.message : String(e));
  }
}
