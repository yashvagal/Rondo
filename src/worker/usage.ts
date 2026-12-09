// Usage cap. Cloudflare Realtime gives 1,000 GB of egress a month free (SFU and TURN combined) and then
// bills $0.05/GB instead of stopping, so Rondo stops itself first:
//   warn      report to Postie ops_reports and show a banner to hosts
//   stop_new  no new people can join a call (calls in progress continue)
//   halt      every call ends and media is refused
// Usage is the larger of (a) what every participant's browser reports receiving, plus adapter audio the
// rooms meter exactly, times a safety margin, and (b) Cloudflare's own GraphQL numbers when an analytics
// token is set. Months are calendar months in UTC; thresholds sit well under 1,000 GB to cover a billing
// cycle that doesn't start on the 1st.

import { type Env, num } from "./env";

export type CapState = "ok" | "warn" | "stop_new" | "halt";
const GB = 1e9;
export const EST_MARGIN = 1.2;

export function thresholds(env: Pick<Env, "CAP_WARN_GB" | "CAP_STOP_NEW_GB" | "CAP_HALT_GB">) {
  const warn = num(env.CAP_WARN_GB, 500);
  const stopNew = Math.max(warn, num(env.CAP_STOP_NEW_GB, 750));
  const halt = Math.min(950, Math.max(stopNew, num(env.CAP_HALT_GB, 900)));
  return { warn, stopNew, halt };
}

export function capStateFor(bytes: number, t: { warn: number; stopNew: number; halt: number }): CapState {
  const gb = bytes / GB;
  if (gb >= t.halt) return "halt";
  if (gb >= t.stopNew) return "stop_new";
  if (gb >= t.warn) return "warn";
  return "ok";
}

export const monthOf = (d = new Date()) => d.toISOString().slice(0, 7);
export const dayOf = (d = new Date()) => d.toISOString().slice(0, 10);

// Browsers report bytes received since their last report. One report can't be more than a 30 Mbps
// stream for its interval, so a buggy or hostile client can't push the counter to a halt by itself.
export function clampReport(bytes: unknown, seconds: number): number {
  const n = typeof bytes === "number" && Number.isFinite(bytes) ? Math.floor(bytes) : 0;
  const max = Math.ceil((30e6 / 8) * Math.max(1, Math.min(seconds, 120)));
  return Math.max(0, Math.min(n, max));
}

export async function addEstimate(db: D1Database, bytes: number, day = dayOf()) {
  if (bytes <= 0) return;
  await db
    .prepare(
      "INSERT INTO usage_daily (day, est_bytes, actual_bytes, updated_at) VALUES (?, ?, 0, ?) ON CONFLICT(day) DO UPDATE SET est_bytes = est_bytes + excluded.est_bytes, updated_at = excluded.updated_at",
    )
    .bind(day, bytes, Date.now())
    .run();
}

let capCache: { at: number; state: CapState } | null = null;

export async function currentCap(env: Env): Promise<CapState> {
  if (capCache && Date.now() - capCache.at < 60_000) return capCache.state;
  const row = await env.DB.prepare("SELECT state, month FROM cap_state WHERE id = 1").first<{ state: CapState; month: string }>();
  const state: CapState = row && row.month === monthOf() ? row.state : "ok";
  capCache = { at: Date.now(), state };
  return state;
}

export function forgetCapCache() {
  capCache = null;
}

async function actualFromCloudflare(env: Env, month: string): Promise<number | null> {
  if (!env.CF_ANALYTICS_TOKEN || !env.CF_ACCOUNT_ID) return null;
  const from = `${month}-01`;
  const to = `${month}-31`;
  const query = `query($a:String!,$f:Date!,$t:Date!){viewer{accounts(filter:{accountTag:$a}){
    sfu:callsUsageAdaptiveGroups(filter:{date_geq:$f,date_leq:$t},limit:1){sum{egressBytes}}
    turn:callsTurnUsageAdaptiveGroups(filter:{date_geq:$f,date_leq:$t},limit:1){sum{egressBytes}}}}}`;
  const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables: { a: env.CF_ACCOUNT_ID, f: from, t: to } }),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as {
    data?: { viewer?: { accounts?: { sfu?: { sum?: { egressBytes?: number } }[]; turn?: { sum?: { egressBytes?: number } }[] }[] } };
  };
  const acct = body.data?.viewer?.accounts?.[0];
  if (!acct) return null;
  return (acct.sfu?.[0]?.sum?.egressBytes ?? 0) + (acct.turn?.[0]?.sum?.egressBytes ?? 0);
}

export interface UsageSnapshot {
  month: string;
  estBytes: number;
  actualBytes: number | null;
  usedBytes: number;
  state: CapState;
  thresholds: { warn: number; stopNew: number; halt: number };
}

export async function computeUsage(env: Env): Promise<UsageSnapshot> {
  const month = monthOf();
  const est = await env.DB.prepare("SELECT COALESCE(SUM(est_bytes), 0) AS b FROM usage_daily WHERE day LIKE ?").bind(`${month}-%`).first<{ b: number }>();
  const estBytes = Math.round((est?.b ?? 0) * EST_MARGIN);
  let actualBytes: number | null = null;
  try {
    actualBytes = await actualFromCloudflare(env, month);
  } catch {
    actualBytes = null;
  }
  const usedBytes = Math.max(estBytes, actualBytes ?? 0);
  const t = thresholds(env);
  return { month, estBytes, actualBytes, usedBytes, state: capStateFor(usedBytes, t), thresholds: t };
}

const fmtGb = (b: number) => `${(b / GB).toFixed(1)} GB`;

export function reportText(u: UsageSnapshot, rooms: number): string {
  const lines = [
    `rondo usage ${u.month}: ${u.state.toUpperCase()}`,
    `used ${fmtGb(u.usedBytes)} of 1000 GB free (estimate ${fmtGb(u.estBytes)} incl. 20% margin; cloudflare ${u.actualBytes === null ? "not checked (no analytics token)" : fmtGb(u.actualBytes)})`,
    `limits: warn ${u.thresholds.warn} GB, stop new joins ${u.thresholds.stopNew} GB, end all calls ${u.thresholds.halt} GB`,
    `active rooms: ${rooms}`,
  ];
  if (u.state !== "ok") lines.push("ACTION: Yash, Rondo is near the Realtime free tier. Past 1000 GB Cloudflare bills $0.05/GB; Rondo stops itself before that.");
  return lines.join("\n");
}

export async function reportToPostie(env: Env, kind: string, text: string) {
  if (!env.POSTIE_DB) return;
  await env.POSTIE_DB.prepare("INSERT INTO ops_reports (id, relay_id, host, kind, text, at) VALUES (?, NULL, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), "rondo", kind, text.slice(0, 60_000), Date.now())
    .run();
}

// Runs from the cron trigger every 15 minutes.
export async function checkUsage(env: Env): Promise<UsageSnapshot> {
  const u = await computeUsage(env);
  const prev = await env.DB.prepare("SELECT state, month, reported_at, reported_state FROM cap_state WHERE id = 1").first<{
    state: CapState;
    month: string;
    reported_at: number | null;
    reported_state: string | null;
  }>();
  const now = Date.now();
  const active = await env.DB.prepare("SELECT code FROM rooms WHERE active = 1").all<{ code: string }>();
  const changed = !prev || prev.month !== u.month || prev.reported_state !== u.state;
  const due = !prev?.reported_at || now - prev.reported_at > 6 * 3600_000;
  let reportedAt = prev?.reported_at ?? null;
  let reportedState = prev?.reported_state ?? null;
  if (changed || due) {
    await reportToPostie(env, "rondo-usage", reportText(u, active.results.length));
    reportedAt = now;
    reportedState = u.state;
  }
  await env.DB.prepare(
    "INSERT INTO cap_state (id, state, month, est_bytes, actual_bytes, updated_at, reported_at, reported_state) VALUES (1, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state, month = excluded.month, est_bytes = excluded.est_bytes, actual_bytes = excluded.actual_bytes, updated_at = excluded.updated_at, reported_at = excluded.reported_at, reported_state = excluded.reported_state",
  )
    .bind(u.state, u.month, u.estBytes, u.actualBytes, now, reportedAt, reportedState)
    .run();
  forgetCapCache();
  if (u.state === "halt") {
    for (const r of active.results) {
      await env.ROOM.get(env.ROOM.idFromName(r.code)).fetch("https://room/halt", { method: "POST" });
    }
  }
  return u;
}
