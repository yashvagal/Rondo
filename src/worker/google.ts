// Google Calendar through Google's own sign-in. For Workspace accounts whose admin has turned off
// the secret iCal address (Curanostics keeps outside sharing at free/busy only, and that setting is
// company-wide). The admin pastes an OAuth client (made in a Curanostics Cloud project, audience Internal)
// into Rondo once; each host then presses "Connect Google Calendar" and allows access to their own calendar.
// Each company has its own client (an Internal client only signs in that company's accounts): Curanostics
// uses the original settings key, Nightingale its own. Since Dec 19 Rondo asks to see and edit events, so it
// can swap Google Meet for a Rondo link on invites the host organizes (gswap.ts); older read-only
// connections keep working for reading. The refresh token is stored encrypted in calendar_feeds like an
// iCal address, events are read live and never stored, and Disconnect revokes the token at Google.

import { type CalEvent, findJoinUrl, openUrl, sealUrl } from "./calendar";
import type { Env } from "./env";
import { hmac } from "./tokens";

export const GOOGLE_SCOPE = "https://www.googleapis.com/auth/calendar.events.readonly";
export const GOOGLE_EDIT_SCOPE = "https://www.googleapis.com/auth/calendar.events";
const CLIENT_KEY = "google_oauth_client";
export const GOOGLE_ORGS = ["curanostics.health", "nightingalesolution.com"] as const;
export type GoogleOrg = (typeof GOOGLE_ORGS)[number];
export const DEFAULT_ORG: GoogleOrg = "curanostics.health";
export const cleanOrg = (v: unknown): GoogleOrg => (GOOGLE_ORGS as readonly string[]).includes(v as string) ? (v as GoogleOrg) : DEFAULT_ORG;
const clientKey = (org: GoogleOrg) => (org === DEFAULT_ORG ? CLIENT_KEY : `${CLIENT_KEY}:${org}`);
export const GOOGLE_PREFIX = "google:";
const STATE_TTL_S = 15 * 60;

export interface GoogleClient {
  id: string;
  secret: string;
}

export const redirectUri = (env: Pick<Env, "PUBLIC_URL">) => `${env.PUBLIC_URL}/api/host/google/callback`;

export function cleanClient(id: unknown, secret: unknown): GoogleClient | null {
  if (typeof id !== "string" || typeof secret !== "string") return null;
  const i = id.trim();
  const s = secret.trim();
  if (!/^[0-9]{6,20}-[a-z0-9]{10,64}\.apps\.googleusercontent\.com$/.test(i)) return null;
  if (!/^[A-Za-z0-9_-]{16,100}$/.test(s)) return null;
  return { id: i, secret: s };
}

export async function saveClient(env: Env, c: GoogleClient, org: GoogleOrg = DEFAULT_ORG): Promise<void> {
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(clientKey(org), await sealUrl(env, JSON.stringify(c)), Date.now())
    .run();
}

export async function loadClient(env: Env, org: GoogleOrg = DEFAULT_ORG): Promise<GoogleClient | null> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(clientKey(org)).first<{ value: string }>();
  const raw = row ? await openUrl(env, row.value) : null;
  if (!raw) return null;
  try {
    const c = JSON.parse(raw) as GoogleClient;
    return cleanClient(c.id, c.secret);
  } catch {
    return null;
  }
}

// ---------- the sign-in round trip ----------

const b64url = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s: string) => atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));

// The state names the Rondo host who started, and a nonce that must match the cookie set on the same
// browser, so a sign-in link can't be replayed into someone else's session.
export async function makeState(secret: string, email: string, nonce: string, nowS = Math.floor(Date.now() / 1000), org: GoogleOrg = DEFAULT_ORG): Promise<string> {
  const body = b64url(JSON.stringify({ e: email, n: nonce, x: nowS + STATE_TTL_S, ...(org === DEFAULT_ORG ? {} : { o: org }) }));
  return `${body}.${await hmac(secret, `g1.${body}`)}`;
}

export async function readState(secret: string, state: string | null, nowS = Math.floor(Date.now() / 1000)): Promise<{ e: string; n: string; o?: GoogleOrg } | null> {
  if (!state || state.length > 1024) return null;
  const [body, sig] = state.split(".");
  if (!body || !sig || !sameString(await hmac(secret, `g1.${body}`), sig)) return null;
  try {
    const p = JSON.parse(unb64url(body)) as { e?: string; n?: string; x?: number; o?: string };
    if (typeof p.e !== "string" || typeof p.n !== "string" || typeof p.x !== "number" || p.x < nowS) return null;
    return p.o ? { e: p.e, n: p.n, o: cleanOrg(p.o) } : { e: p.e, n: p.n };
  } catch {
    return null;
  }
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export function authUrl(env: Pick<Env, "PUBLIC_URL">, client: GoogleClient, state: string): string {
  const q = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirectUri(env),
    response_type: "code",
    scope: `openid email ${GOOGLE_EDIT_SCOPE}`,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export type GoogleLink = { email: string; refreshToken: string; org?: GoogleOrg; canEdit?: boolean };

// The id_token comes straight from Google's token endpoint over TLS with our client secret, so its
// payload can be read without checking the signature (Google's guidance for this exact case).
export function emailFromIdToken(idToken: unknown): string | null {
  if (typeof idToken !== "string") return null;
  try {
    const p = JSON.parse(unb64url(idToken.split(".")[1] || "")) as { email?: string; email_verified?: boolean };
    return p.email && p.email_verified !== false ? p.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

export async function exchangeCode(env: Env, client: GoogleClient, code: string): Promise<GoogleLink | { error: string }> {
  let res: Response;
  try {
    res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code, client_id: client.id, client_secret: client.secret, redirect_uri: redirectUri(env), grant_type: "authorization_code" }),
    });
  } catch {
    return { error: "google_unreachable" };
  }
  const body = (await res.json().catch(() => ({}))) as { refresh_token?: string; id_token?: string; scope?: string; error?: string };
  if (!res.ok) return { error: body.error === "invalid_client" ? "google_client" : "google_exchange" };
  const scopes = String(body.scope || "").split(" ");
  const canEdit = scopes.includes(GOOGLE_EDIT_SCOPE);
  if (!canEdit && !scopes.includes(GOOGLE_SCOPE)) return { error: "google_scope" };
  const email = emailFromIdToken(body.id_token);
  if (!email || !body.refresh_token) return { error: "google_exchange" };
  return { email, refreshToken: body.refresh_token, canEdit };
}

export const sealLink = (env: Env, link: GoogleLink) =>
  sealUrl(env, GOOGLE_PREFIX + JSON.stringify({ e: link.email, rt: link.refreshToken, ...(link.org && link.org !== DEFAULT_ORG ? { o: link.org } : {}), ...(link.canEdit ? { w: 1 } : {}) }));

export function parseLink(opened: string): GoogleLink | null {
  if (!opened.startsWith(GOOGLE_PREFIX)) return null;
  try {
    const p = JSON.parse(opened.slice(GOOGLE_PREFIX.length)) as { e?: string; rt?: string; o?: string; w?: number };
    if (!p.e || !p.rt) return null;
    return { email: p.e, refreshToken: p.rt, ...(p.o ? { org: cleanOrg(p.o) } : {}), ...(p.w ? { canEdit: true } : {}) };
  } catch {
    return null;
  }
}

export async function revoke(refreshToken: string): Promise<void> {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: refreshToken }),
  }).catch(() => undefined);
}

// ---------- reading events ----------

interface GTime {
  date?: string;
  dateTime?: string;
}
export interface GEvent {
  id?: string;
  status?: string;
  summary?: string;
  location?: string;
  description?: string;
  hangoutLink?: string;
  recurringEventId?: string;
  eventType?: string;
  start?: GTime;
  end?: GTime;
  attendees?: { self?: boolean; responseStatus?: string }[];
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, max) : "");

const SKIP_TYPES = new Set(["workingLocation", "outOfOffice", "birthday", "fromGmail"]);
const httpsOnly = (u: unknown) => (typeof u === "string" && /^https:\/\/[^\s"'<>]+$/.test(u) && u.length < 500 ? u : null);

export function mapGoogleEvents(items: GEvent[]): CalEvent[] {
  const out: CalEvent[] = [];
  for (const i of items) {
    if (!i.id || i.status === "cancelled" || (i.eventType && SKIP_TYPES.has(i.eventType))) continue;
    if (i.attendees?.some((a) => a.self && a.responseStatus === "declined")) continue;
    const allDay = !i.start?.dateTime;
    const start = Date.parse(i.start?.dateTime || i.start?.date || "");
    const end = Date.parse(i.end?.dateTime || i.end?.date || "");
    if (!Number.isFinite(start)) continue;
    const location = text(i.location, 200) || null;
    const video = i.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri;
    const joinUrl = httpsOnly(i.hangoutLink) || httpsOnly(video) || findJoinUrl(location, text(i.description, 4000));
    const id = `${i.id}@${start}`;
    out.push({ id, uid: i.id, series: i.recurringEventId ? `series:${i.recurringEventId}` : id, title: text(i.summary, 120) || "Busy", start, end: Number.isFinite(end) ? Math.max(end, start) : start, allDay, location, joinUrl });
  }
  return out.sort((a, b) => a.start - b.start);
}

// A short-lived access token from the stored refresh token.
export async function accessToken(client: GoogleClient, link: GoogleLink): Promise<{ token?: string; error?: string }> {
  let tok: Response;
  try {
    tok = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, refresh_token: link.refreshToken, grant_type: "refresh_token" }),
    });
  } catch {
    return { error: "google_unreachable" };
  }
  const t = (await tok.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (!tok.ok || !t.access_token) return { error: t.error === "invalid_grant" ? "google_revoked" : t.error === "invalid_client" ? "google_client" : "google_unreachable" };
  return { token: t.access_token };
}

export async function googleEvents(client: GoogleClient, link: GoogleLink, from: number, to: number): Promise<{ events?: CalEvent[]; error?: string }> {
  const t = await accessToken(client, link);
  if (!t.token) return { error: t.error };
  const q = new URLSearchParams({
    timeMin: new Date(from).toISOString(),
    timeMax: new Date(to).toISOString(),
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "250",
    fields: "items(id,status,summary,location,description,hangoutLink,recurringEventId,eventType,start,end,attendees(self,responseStatus),conferenceData(entryPoints(entryPointType,uri)))",
  });
  let res: Response;
  try {
    res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`, { headers: { Authorization: `Bearer ${t.token}` } });
  } catch {
    return { error: "google_unreachable" };
  }
  if (!res.ok) return { error: res.status === 403 ? "google_api_off" : "google_unreachable" };
  const body = (await res.json().catch(() => ({}))) as { items?: GEvent[] };
  return { events: mapGoogleEvents(body.items ?? []) };
}
