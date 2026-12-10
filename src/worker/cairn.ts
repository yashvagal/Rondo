// Cairn meeting log. When a call with at least two people ends, Rondo adds a row to the "Rondo meetings"
// database in Cairn's Studiko workspace: title, date, minutes, first names, kind, and a link to the
// recordings page. Links and names only, never chat, captions or audio. Off until CAIRN_API_KEY is set.
// Rooms owned by Nightingale or Curanostics addresses are never logged (see hosts.ts).

import type { Env } from "./env";
import { isPrivateOwner } from "./hosts";

export interface MeetingLog {
  code: string;
  title: string;
  kind: string;
  owner: string | null;
  startedAt: number;
  endedAt: number;
  names: string[];
  recorded: boolean;
}

export const MIN_LOG_MS = 2 * 60_000;

export function shouldLog(m: MeetingLog): boolean {
  return m.names.length >= 2 && m.endedAt - m.startedAt >= MIN_LOG_MS && !isPrivateOwner(m.owner);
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
  if (!env.CAIRN_API_KEY || !env.CAIRN_MEETINGS_DB || !shouldLog(m)) return;
  const base = (env.CAIRN_URL || "https://cairn.studiko.app").replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}/v1/databases/${encodeURIComponent(env.CAIRN_MEETINGS_DB)}/rows`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.CAIRN_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ properties: cairnRow(m, env.PUBLIC_URL) }),
    });
    if (!res.ok) console.error("cairn log failed", res.status);
  } catch (e) {
    console.error("cairn log failed", e instanceof Error ? e.message : String(e));
  }
}
