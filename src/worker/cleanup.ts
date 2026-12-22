// Tidy the host's room list (Yash, Dec 19): a room comes off the list when it hasn't been used for a day
// and nothing is tied to it. Tied means any of: the personal room, a call going on, recordings or files still
// kept, an upcoming Calla booking, or an event in a connected calendar in the next 120 days that opens this
// room (by its calendar room code or a Rondo link in its location). If any calendar can't be read, nothing is
// removed. Removing is the same as "Remove from list" on the home page (rooms.archived = 1).

import { calendarRoomCode } from "./calendar";
import type { Env } from "./env";
import { type GoogleClient, type GoogleLink, accessToken, mapGoogleEvents } from "./google";

export const CLEANUP_GRACE_MS = 86400_000;
const AHEAD_MS = 120 * 86400_000;
export const PERSONAL_TITLE = "Personal room";

export interface RoomForCleanup {
  code: string;
  title: string;
  kind: string;
  created_at: number;
  last_used_at: number | null;
  active: number;
}

export type KeepReason = "personal" | "active" | "recent" | "saved" | "booking" | "calendar";

// Pure rule, kept separate so it can be tested.
export function keepReason(r: RoomForCleanup, tied: { saved: Set<string>; bookings: Set<string>; calendar: Set<string> }, now: number): KeepReason | null {
  if (r.kind === "named" && r.title === PERSONAL_TITLE) return "personal";
  if (r.active) return "active";
  if (Math.max(r.created_at, r.last_used_at ?? 0) > now - CLEANUP_GRACE_MS) return "recent";
  if (tied.saved.has(r.code)) return "saved";
  if (tied.bookings.has(r.code)) return "booking";
  if (tied.calendar.has(r.code)) return "calendar";
  return null;
}

// Rondo room codes inside a text, from links like https://rondo.studiko.app/r/abc-def-ghi.
export function codesInText(text: string | null | undefined, publicUrl: string): string[] {
  if (!text) return [];
  const host = publicUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "").replace(/[.]/g, "\\.");
  const re = new RegExp(`${host}/[rh]/([a-z0-9-]{3,20})`, "gi");
  return [...text.matchAll(re)].map((m) => m[1].toLowerCase());
}

// Every room code a Google calendar's next 120 days point at, or null if the calendar couldn't be read in full.
export async function calendarCodes(client: GoogleClient, link: GoogleLink, owner: string, publicUrl: string, now: number): Promise<Set<string> | null> {
  const t = await accessToken(client, link);
  if (!t.token) return null;
  const codes = new Set<string>();
  let page: string | undefined;
  for (let i = 0; i < 12; i++) {
    const q = new URLSearchParams({
      timeMin: new Date(now - 86400_000).toISOString(),
      timeMax: new Date(now + AHEAD_MS).toISOString(),
      singleEvents: "true",
      maxResults: "250",
      fields: "nextPageToken,items(id,status,summary,location,description,hangoutLink,recurringEventId,eventType,start,end,attendees(self,responseStatus),conferenceData(entryPoints(entryPointType,uri)))",
    });
    if (page) q.set("pageToken", page);
    const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`, { headers: { Authorization: `Bearer ${t.token}` } }).catch(() => null);
    if (!res?.ok) return null;
    const body = (await res.json().catch(() => null)) as { items?: { location?: string; description?: string }[]; nextPageToken?: string } | null;
    if (!body) return null;
    for (const raw of body.items ?? []) for (const c of codesInText(`${raw.location ?? ""} ${raw.description ?? ""}`, publicUrl)) codes.add(c);
    for (const e of mapGoogleEvents((body.items ?? []) as Parameters<typeof mapGoogleEvents>[0])) {
      codes.add(await calendarRoomCode(owner, e.series));
      codes.add(await calendarRoomCode(owner, e.id));
    }
    page = body.nextPageToken;
    if (!page) return codes;
  }
  return null; // too many pages to be sure
}

export async function tiedCodes(
  env: Env,
  owners: string[],
  calendars: { owner: string; client: GoogleClient | null; link: GoogleLink | null }[],
  now: number,
): Promise<{ saved: Set<string>; bookings: Set<string>; calendar: Set<string> } | null> {
  const saved = new Set<string>();
  const recs = await env.DB.prepare("SELECT room_code FROM recordings WHERE expires_at > ? UNION SELECT room_code FROM chat_files WHERE expires_at > ?").bind(now, now).all<{ room_code: string }>();
  for (const r of recs.results) saved.add(r.room_code);
  const bookings = new Set<string>();
  const bk = await env.DB.prepare("SELECT code FROM calla_bookings WHERE end_at > ? AND status != 'cancelled'").bind(now).all<{ code: string }>();
  for (const b of bk.results) bookings.add(b.code);
  const calendar = new Set<string>();
  for (const c of calendars) {
    if (!owners.includes(c.owner)) continue;
    if (!c.client || !c.link) return null;
    const got = await calendarCodes(c.client, c.link, c.owner, env.PUBLIC_URL, now);
    if (!got) return null;
    for (const x of got) calendar.add(x);
  }
  return { saved, bookings, calendar };
}

// Rooms the admin didn't make, soonest meeting first. Calla rooms are already listed for admins.
export function relatedFrom(rows: { code: string; title: string; created_by: string | null }[], owners: string[], firstAt: Map<string, number>) {
  return rows
    .filter((r) => r.created_by && r.created_by !== "calla" && !owners.includes(r.created_by))
    .map((r) => ({ code: r.code, title: r.title, by: r.created_by as string, nextAt: firstAt.get(r.code) ?? 0 }))
    .sort((a, b) => a.nextAt - b.nextAt);
}
