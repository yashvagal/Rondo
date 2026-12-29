// Swap Google Meet for a Rondo link on upcoming invites the host organizes. The host picks the events on
// the home page, or (for admins, Yash chose this Dec 19) Rondo swaps new invites on its own every 15 minutes:
// only invites created after auto-swap was turned on for that calendar, each at most once (pickAuto). Each change is quiet (sendUpdates=none): guests on Google
// Calendar see the new link on their copy, nobody gets an email. A repeating meeting is changed once, on the
// series, and every occurrence opens the same Rondo room (the room id matches CalEvent.series).

import { type GoogleClient, type GoogleLink, accessToken } from "./google";

interface GTime {
  date?: string;
  dateTime?: string;
}

export interface GSwapEvent {
  id?: string;
  status?: string;
  summary?: string;
  start?: GTime;
  created?: string;
  recurrence?: string[];
  organizer?: { email?: string; self?: boolean };
  attendees?: { email?: string; self?: boolean; resource?: boolean }[];
  hangoutLink?: string;
  conferenceData?: { conferenceSolution?: { key?: { type?: string } } };
}

export interface SwapCandidate {
  id: string;
  title: string;
  start: number;
  recurring: boolean;
  guests: number; // people other than the host's own addresses
  created: number; // when the invite was made (0 if Google didn't say)
}

const API = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const ID_RE = /^[a-z0-9_]{5,1024}$/;

export const hasMeet = (e: GSwapEvent) => !!e.hangoutLink || e.conferenceData?.conferenceSolution?.key?.type === "hangoutsMeet";

// Upcoming timed events with a Meet link that this Google account organizes (only the organizer can change
// the link for everyone; an event Yash organized from his other address is swapped through that address).
export function pickSwappable(items: GSwapEvent[], owners: string[]): SwapCandidate[] {
  const mine = (email?: string) => !!email && owners.includes(email.toLowerCase());
  const out: SwapCandidate[] = [];
  for (const e of items) {
    if (!e.id || !ID_RE.test(e.id) || e.status === "cancelled" || !e.start?.dateTime || !hasMeet(e)) continue;
    if (!e.organizer?.self) continue;
    const start = Date.parse(e.start.dateTime);
    if (!Number.isFinite(start)) continue;
    const guests = (e.attendees ?? []).filter((a) => !a.self && !a.resource && !mine(a.email)).length;
    const created = e.created ? Date.parse(e.created) : 0;
    out.push({ id: e.id, title: (e.summary || "Busy").slice(0, 120), start, recurring: !!e.recurrence?.length, guests, created: Number.isFinite(created) ? created : 0 });
  }
  return out.sort((a, b) => b.guests - a.guests || a.start - b.start);
}

// The id Rondo's calendar rooms are keyed on, so the swapped link opens the room the home page shows.
export const roomEventId = (c: Pick<SwapCandidate, "id" | "start" | "recurring">) => (c.recurring ? `series:${c.id}` : `${c.id}@${c.start}`);

export function withRondoLine(description: string | undefined, url: string): string {
  const d = (description || "").trim();
  if (d.includes(url)) return d;
  return d ? `Join on Rondo: ${url}\n\n${d}` : `Join on Rondo: ${url}`;
}

export async function listSwappable(client: GoogleClient, link: GoogleLink, owners: string[], now = Date.now()): Promise<{ events?: SwapCandidate[]; error?: string }> {
  const t = await accessToken(client, link);
  if (!t.token) return { error: t.error };
  const q = new URLSearchParams({
    timeMin: new Date(now).toISOString(),
    timeMax: new Date(now + 120 * 86400_000).toISOString(),
    singleEvents: "false",
    maxResults: "250",
    fields: "items(id,status,summary,start,created,recurrence,organizer(email,self),attendees(email,self,resource),hangoutLink,conferenceData(conferenceSolution(key)))",
  });
  const res = await fetch(`${API}?${q}`, { headers: { Authorization: `Bearer ${t.token}` } }).catch(() => null);
  if (!res?.ok) return { error: res?.status === 403 ? "google_api_off" : "google_unreachable" };
  const body = (await res.json().catch(() => ({}))) as { items?: GSwapEvent[] };
  return { events: pickSwappable(body.items ?? [], owners) };
}

export interface SwapJob {
  id: string;
  url: string; // the Rondo guest link for this event
}

export async function swapEvents(client: GoogleClient, link: GoogleLink, jobs: SwapJob[]): Promise<{ id: string; ok: boolean; error?: string }[]> {
  const t = await accessToken(client, link);
  if (!t.token) return jobs.map((j) => ({ id: j.id, ok: false, error: t.error }));
  const auth = { Authorization: `Bearer ${t.token}` };
  const out: { id: string; ok: boolean; error?: string }[] = [];
  for (const j of jobs) {
    if (!ID_RE.test(j.id)) {
      out.push({ id: j.id, ok: false, error: "bad_id" });
      continue;
    }
    const cur = await fetch(`${API}/${j.id}?fields=description,organizer(self)`, { headers: auth }).catch(() => null);
    const ev = cur?.ok ? ((await cur.json().catch(() => null)) as { description?: string; organizer?: { self?: boolean } } | null) : null;
    if (!ev || !ev.organizer?.self) {
      out.push({ id: j.id, ok: false, error: ev ? "not_organizer" : "not_found" });
      continue;
    }
    const res = await fetch(`${API}/${j.id}?conferenceDataVersion=1&sendUpdates=none`, {
      method: "PATCH",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ conferenceData: null, location: j.url, description: withRondoLine(ev.description, j.url) }),
    }).catch(() => null);
    out.push(res?.ok ? { id: j.id, ok: true } : { id: j.id, ok: false, error: res?.status === 403 ? "no_edit" : "google_unreachable" });
  }
  return out;
}

// Which candidates the automatic swap may change: made after it was turned on, not swapped before.
export function pickAuto(events: SwapCandidate[], since: number, done: Set<string>, max = 20): SwapCandidate[] {
  return events.filter((e) => e.created >= since && !done.has(e.id)).slice(0, max);
}

// ---------- back to Google Meet (Yash, Dec 29: "change all the Rondo links on the calendars back to Google Meet for
// now") ----------
// Upcoming invites this account organizes that point at Rondo get a new Google Meet link again, the Rondo link
// comes out of the location and the "Join on Rondo" line out of the notes. Quiet like the swap (sendUpdates=none).

export interface RestoreEvent extends GSwapEvent {
  location?: string;
  description?: string;
}

const rondoLinkRe = (publicUrl: string) => new RegExp(`${publicUrl.replace(/\/+$/, "").replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}/[rh]/[a-z0-9-]{3,20}`, "i");

export const pointsAtRondo = (e: RestoreEvent, publicUrl: string) => rondoLinkRe(publicUrl).test(`${e.location ?? ""}\n${e.description ?? ""}`);

// The notes without the Rondo link: the "Join on Rondo" line the swap added, and Calla's "Where:" line followed by
// the link (each with the blank line after it). Anything else the organizer wrote stays.
export function withoutRondoLine(description: string | undefined, publicUrl: string): string {
  const re = rondoLinkRe(publicUrl);
  const lines = (description || "").split("\n");
  const out: string[] = [];
  const skipBlank = (i: number) => (lines[i + 1] !== undefined && lines[i + 1].trim() === "" ? i + 1 : i);
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*Join on Rondo:/i.test(lines[i]) && re.test(lines[i])) {
      i = skipBlank(i);
      continue;
    }
    if (/^\s*Where:\s*$/i.test(lines[i]) && lines[i + 1] !== undefined && re.test(lines[i + 1]) && lines[i + 1].trim().split(/\s+/).length === 1) {
      i = skipBlank(i + 1);
      continue;
    }
    out.push(lines[i]);
  }
  return out.join("\n").trim();
}

// What to change on one event to put it back on Meet, or null if nothing needs changing.
export function restorePatch(e: RestoreEvent, publicUrl: string): Record<string, unknown> | null {
  const re = rondoLinkRe(publicUrl);
  const location = e.location && re.test(e.location) ? "" : (e.location ?? "");
  const description = withoutRondoLine(e.description, publicUrl);
  const needMeet = !hasMeet(e);
  const sameLocation = location === (e.location ?? "");
  const sameDescription = description === (e.description ?? "").trim();
  if (!needMeet && sameLocation && sameDescription) return null;
  return {
    ...(needMeet ? { conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: "hangoutsMeet" } } } } : {}),
    ...(sameLocation ? {} : { location }),
    ...(sameDescription ? {} : { description }),
  };
}

// Which events to switch back: organized here, not cancelled, a Rondo link in the location or notes, and something
// left to change (no Meet yet, or the Rondo link still in the location or notes).
export function pickRestorable(items: RestoreEvent[], publicUrl: string): RestoreEvent[] {
  return items.filter((e) => !!e.id && ID_RE.test(e.id) && e.status !== "cancelled" && !!e.organizer?.self && pointsAtRondo(e, publicUrl) && restorePatch(e, publicUrl) !== null);
}

export async function restoreMeet(
  client: GoogleClient,
  link: GoogleLink,
  publicUrl: string,
  max = 30,
  now = Date.now(),
): Promise<{ restored: number; remaining: number; failed: number; error?: string }> {
  const t = await accessToken(client, link);
  if (!t.token) return { restored: 0, remaining: 0, failed: 0, error: t.error };
  const auth = { Authorization: `Bearer ${t.token}` };
  const q = new URLSearchParams({
    timeMin: new Date(now - 86400_000).toISOString(),
    timeMax: new Date(now + 365 * 86400_000).toISOString(),
    singleEvents: "false",
    maxResults: "250",
    fields: "items(id,status,location,description,organizer(self),hangoutLink,conferenceData(conferenceSolution(key)))",
  });
  const res = await fetch(`${API}?${q}`, { headers: auth }).catch(() => null);
  if (!res?.ok) return { restored: 0, remaining: 0, failed: 0, error: res?.status === 403 ? "google_api_off" : "google_unreachable" };
  const body = (await res.json().catch(() => ({}))) as { items?: RestoreEvent[] };
  const todo = pickRestorable(body.items ?? [], publicUrl);
  let restored = 0;
  let failed = 0;
  for (const e of todo.slice(0, max)) {
    const patch = restorePatch(e, publicUrl);
    if (!patch) continue;
    const r = await fetch(`${API}/${e.id}?conferenceDataVersion=1&sendUpdates=none`, {
      method: "PATCH",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }).catch(() => null);
    if (r?.ok) restored++;
    else failed++;
  }
  return { restored, failed, remaining: Math.max(0, todo.length - restored - failed) };
}
