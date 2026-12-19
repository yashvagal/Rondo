// Calendar feed. A host pastes their calendar's private iCal address (Google: "Secret address in iCal
// format"; Outlook: a published ICS link) and Rondo lists the next 7 days of meetings with a one-tap room.
// The address is a secret: it is stored encrypted, only its host name is ever shown again, and it is
// never logged. Parsing runs in the CalendarFeed Durable Object, because a busy calendar takes more CPU
// than a free-plan Worker request allows. Events are kept in memory only, never written to storage.

import ICAL from "ical.js";
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";

const enc = new TextEncoder();
const dec = new TextDecoder();

export interface CalEvent {
  id: string; // uid plus start, stable per occurrence
  uid: string;
  // The same for every occurrence of a repeating meeting, so they all get one Rondo room and one link.
  series: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  location: string | null;
  joinUrl: string | null;
}

// ---------- the private address, encrypted at rest ----------

async function feedKey(env: Pick<Env, "TOKEN_SECRET">): Promise<CryptoKey> {
  const raw = await crypto.subtle.importKey("raw", enc.encode(env.TOKEN_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bits = await crypto.subtle.sign("HMAC", raw, enc.encode("rondo-calendar-feed:v1"));
  return crypto.subtle.importKey("raw", bits, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function sealUrl(env: Pick<Env, "TOKEN_SECRET">, url: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await feedKey(env), enc.encode(url)));
  return `v1.${b64(iv)}.${b64(ct)}`;
}

export async function openUrl(env: Pick<Env, "TOKEN_SECRET">, sealed: string): Promise<string | null> {
  const [v, iv, ct] = sealed.split(".");
  if (v !== "v1" || !iv || !ct) return null;
  try {
    return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await feedKey(env), unb64(ct)));
  } catch {
    return null;
  }
}

// Only real https calendar addresses: no IP literals, no localhost, no credentials in the URL.
export function cleanFeedUrl(input: unknown): URL | null {
  if (typeof input !== "string") return null;
  let s = input.trim();
  if (s.length > 2000) return null;
  if (s.startsWith("webcal://")) s = `https://${s.slice(9)}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  const h = u.hostname.toLowerCase();
  if (!h.includes(".") || /^[\d.]+$/.test(h) || h.includes(":") || h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return null;
  return u;
}

// ---------- parsing ----------

const JOIN_RE = /https:\/\/(?:[a-z0-9-]+\.)*(?:meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com|webex\.com|rondo\.studiko\.app)\/[^\s"'<>)\]]+/i;

export function findJoinUrl(...texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    const m = t ? JOIN_RE.exec(t) : null;
    if (m) return m[0].replace(/[.,;]+$/, "");
  }
  return null;
}

export function joinLabel(joinUrl: string | null, location: string | null): string {
  if (joinUrl) {
    if (joinUrl.includes("meet.google.com")) return "Google Meet";
    if (joinUrl.includes("zoom.us")) return "Zoom";
    if (joinUrl.includes("teams.")) return "Teams";
    if (joinUrl.includes("webex.com")) return "Webex";
    if (joinUrl.includes("rondo.studiko.app")) return "Rondo";
    return "Video link";
  }
  return location ? "In person" : "No video link";
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");

const MAX_OCCURRENCES_PER_SERIES = 5000;

export function parseIcs(ics: string, from: number, to: number): CalEvent[] {
  const root = new ICAL.Component(ICAL.parse(ics));
  for (const tz of root.getAllSubcomponents("vtimezone")) {
    try {
      ICAL.TimezoneService.register(new ICAL.Timezone(tz));
    } catch {}
  }
  const masters = new Map<string, InstanceType<typeof ICAL.Event>>();
  const exceptions: InstanceType<typeof ICAL.Event>[] = [];
  for (const v of root.getAllSubcomponents("vevent")) {
    const ev = new ICAL.Event(v);
    if (!ev.uid) continue;
    if (ev.isRecurrenceException()) exceptions.push(ev);
    else masters.set(ev.uid, ev);
  }
  for (const ex of exceptions) {
    const m = masters.get(ex.uid);
    if (m) m.relateException(ex);
    else masters.set(`${ex.uid}#${ex.recurrenceId?.toString()}`, ex);
  }

  const out: CalEvent[] = [];
  const push = (item: InstanceType<typeof ICAL.Event>, start: InstanceType<typeof ICAL.Time>, end: InstanceType<typeof ICAL.Time>) => {
    if (String(item.component.getFirstPropertyValue("status") || "").toUpperCase() === "CANCELLED") return;
    const s = start.toJSDate().getTime();
    const e = Math.max(end ? end.toJSDate().getTime() : s, s);
    if (e <= from || s >= to) return;
    const location = text(item.location, 200) || null;
    const description = text(item.description, 4000);
    const url = text(item.component.getFirstPropertyValue("url"), 500);
    const joinUrl = findJoinUrl(location, url, description);
    const id = `${item.uid}@${s}`;
    const repeats = item.isRecurring() || item.isRecurrenceException();
    out.push({ id, uid: item.uid, series: repeats ? `series:${item.uid}` : id, title: text(item.summary, 120) || "Busy", start: s, end: e, allDay: start.isDate, location, joinUrl });
  };

  for (const ev of masters.values()) {
    if (!ev.isRecurring()) {
      push(ev, ev.startDate, ev.endDate);
      continue;
    }
    const it = ev.iterator();
    let next: InstanceType<typeof ICAL.Time> | null;
    let n = 0;
    while ((next = it.next()) && n++ < MAX_OCCURRENCES_PER_SERIES) {
      const t = next.toJSDate().getTime();
      if (t >= to) break;
      if (t < from - 2 * 86400_000) continue;
      const d = ev.getOccurrenceDetails(next);
      push(d.item, d.startDate, d.endDate);
    }
  }
  return out.sort((a, b) => a.start - b.start).slice(0, 200);
}

// ---------- the Durable Object that fetches and parses ----------

const FEED_MAX_BYTES = 8 * 1024 * 1024;
const FRESH_MS = 10 * 60_000;

export class CalendarFeed extends DurableObject<Env> {
  private cache: { key: string; at: number; events: CalEvent[] } | null = null;

  async fetch(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as { url?: string; force?: boolean } | null;
    const url = cleanFeedUrl(body?.url);
    if (!url) return Response.json({ error: "bad_url" }, { status: 400 });
    const key = await crypto.subtle.digest("SHA-256", enc.encode(url.href)).then((b) => b64(new Uint8Array(b)));
    if (!body?.force && this.cache && this.cache.key === key && Date.now() - this.cache.at < FRESH_MS) {
      return Response.json({ events: this.cache.events, at: this.cache.at });
    }
    let res: Response;
    try {
      res = await fetch(url.href, { headers: { Accept: "text/calendar" }, redirect: "follow", cf: { cacheTtl: 0 } });
    } catch {
      return Response.json({ error: "unreachable" }, { status: 502 });
    }
    if (!res.ok) return Response.json({ error: `calendar_${res.status}` }, { status: 502 });
    const len = Number(res.headers.get("Content-Length") || "0");
    if (len > FEED_MAX_BYTES) return Response.json({ error: "too_large" }, { status: 502 });
    const raw = await res.text();
    if (raw.length > FEED_MAX_BYTES) return Response.json({ error: "too_large" }, { status: 502 });
    if (!raw.includes("BEGIN:VCALENDAR")) return Response.json({ error: "not_a_calendar" }, { status: 502 });
    const now = Date.now();
    let events: CalEvent[];
    try {
      events = parseIcs(raw, now - 86400_000, now + 8 * 86400_000);
    } catch {
      return Response.json({ error: "unreadable" }, { status: 502 });
    }
    this.cache = { key, at: now, events };
    return Response.json({ events, at: now });
  }
}

// Rooms for calendar events are made on demand and named after the event, one per occurrence.
export async function calendarRoomCode(owner: string, eventId: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(`rondo-cal:${owner}:${eventId}`)));
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of digest) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5 && out.length < 12) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    if (out.length >= 12) break;
  }
  return `c-${out}`;
}
