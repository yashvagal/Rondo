// Cairn meeting notes. When a call with at least two people ends, Rondo adds a row to a "Rondo meetings"
// database in Cairn: title, date, minutes, first names, kind, a link to the recordings page, and as the row's
// page the meeting's notes (poll results, questions, the pinned message and links shared in public chat; see
// notes.ts). Never private messages, files, captions or audio. Breakout rooms are never logged.
//
// Two companies, kept apart: rooms owned by Nightingale or Curanostics addresses go only to the Nightingale
// workspace, every other room only to the Studiko workspace. Each has its own token (pasted by an admin on the
// home page, sealed in D1) and its own database. A token that can reach the other company's database is
// refused, so one workspace's token can never write into the other.

import { openUrl, sealUrl } from "./calendar";
import type { Env } from "./env";
import { isPrivateOwner } from "./hosts";

export type CairnOrg = "studiko" | "nightingale";
export const CAIRN_ORGS: CairnOrg[] = ["studiko", "nightingale"];

export function cleanCairnOrg(v: unknown): CairnOrg {
  return v === "nightingale" ? "nightingale" : "studiko";
}

export function cairnOrgFor(owner: string | null | undefined): CairnOrg {
  return isPrivateOwner(owner) ? "nightingale" : "studiko";
}

const keyName = (org: CairnOrg) => (org === "nightingale" ? "cairn_key:nightingale" : "cairn_key");

export function cairnDb(env: Env, org: CairnOrg): string | undefined {
  return org === "nightingale" ? env.CAIRN_MEETINGS_DB_NIGHTINGALE : env.CAIRN_MEETINGS_DB;
}

export function cleanCairnKey(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const k = v.trim();
  return /^ck_[0-9a-f]{48}$/.test(k) ? k : null;
}

export async function saveCairnKey(env: Env, org: CairnOrg, key: string | null): Promise<void> {
  if (!key) {
    await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(keyName(org)).run();
    return;
  }
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(keyName(org), await sealUrl(env, key), Date.now())
    .run();
}

export async function loadCairnKey(env: Env, org: CairnOrg): Promise<string | null> {
  if (org === "studiko" && env.CAIRN_API_KEY) return env.CAIRN_API_KEY;
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(keyName(org)).first<{ value: string }>();
  return row ? cleanCairnKey(await openUrl(env, row.value)) : null;
}

const cairnBase = (env: Env) => (env.CAIRN_URL || "https://cairn.studiko.app").replace(/\/+$/, "");

async function canRead(env: Env, db: string, key: string): Promise<number> {
  const res = await fetch(`${cairnBase(env)}/v1/databases/${encodeURIComponent(db)}/rows?limit=1`, { headers: { Authorization: `Bearer ${key}` } });
  return res.status;
}

// Before saving: the token must read its own company's database and must not reach the other one.
export async function checkCairnKey(env: Env, org: CairnOrg, key: string): Promise<"ok" | "rejected" | "no_database" | "too_wide" | "unreachable"> {
  const db = cairnDb(env, org);
  if (!db) return "no_database";
  const other = cairnDb(env, org === "studiko" ? "nightingale" : "studiko");
  try {
    const own = await canRead(env, db, key);
    if (own === 401 || own === 403) return "rejected";
    if (own === 404) return "no_database";
    if (own < 200 || own >= 300) return "unreachable";
    if (other) {
      const cross = await canRead(env, other, key);
      if (cross >= 200 && cross < 300) return "too_wide";
    }
    return "ok";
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
  return m.names.length >= 2 && m.endedAt - m.startedAt >= MIN_LOG_MS && !m.breakout;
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
  const org = cairnOrgFor(m.owner);
  const db = cairnDb(env, org);
  if (!db || !shouldLog(m)) return;
  const key = await loadCairnKey(env, org);
  if (!key) return;
  try {
    const res = await fetch(`${cairnBase(env)}/v1/databases/${encodeURIComponent(db)}/rows`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ properties: cairnRow(m, env.PUBLIC_URL), ...(m.notes ? { text: m.notes } : {}) }),
    });
    if (!res.ok) console.error("cairn log failed", res.status);
  } catch (e) {
    console.error("cairn log failed", e instanceof Error ? e.message : String(e));
  }
}
