// Calla calendar link. Calla (our scheduler) sends a signed webhook for each booking change; Rondo keeps
// the upcoming ones so the host home can list them with a one-tap room. Every booking gets a Rondo room
// (derived from its uid), so even a Google Meet booking can move to Rondo by sending the guest link.

import type { Env } from "./env";
import { isHost, parseHosts } from "./hosts";
import { callaRoomCode } from "./tokens";

const enc = new TextEncoder();

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hmacHex(key: string, data: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}

// Derived from TOKEN_SECRET, so there is no extra secret to store. Shown only to admin hosts, who paste it
// into Calla's webhook form themselves.
export function callaHookSecret(env: Pick<Env, "TOKEN_SECRET">): Promise<string> {
  return hmacHex(env.TOKEN_SECRET, "rondo-calla-webhook:v1");
}

function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Calla signs the raw body: X-Cal-Signature-256 = hex(HMAC-SHA256(secret, body)).
export async function signatureOk(secret: string, body: string, header: string | null): Promise<boolean> {
  if (!header) return false;
  return sameHex(await hmacHex(secret, body), header.trim().toLowerCase());
}

export interface CallaBooking {
  uid: string;
  rescheduleUid: string | null;
  title: string;
  startAt: number;
  endAt: number;
  status: "accepted" | "pending" | "cancelled";
  organizerEmail: string;
  attendees: string[];
  location: string | null;
  joinUrl: string | null;
  roomFromLink: string | null;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
const httpsUrl = (v: unknown) => {
  const s = str(v, 500);
  return /^https:\/\/[^\s"'<>]+$/.test(s) ? s : null;
};

const escapeRe = (s: string) => s.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&");

const STATUS: Record<string, CallaBooking["status"]> = {
  BOOKING_CREATED: "accepted",
  BOOKING_RESCHEDULED: "accepted",
  BOOKING_PAID: "accepted",
  BOOKING_REQUESTED: "pending",
  BOOKING_CANCELLED: "cancelled",
  BOOKING_REJECTED: "cancelled",
};

export function parseBooking(body: unknown, publicUrl: string): CallaBooking | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { triggerEvent?: unknown; payload?: Record<string, unknown> };
  const status = STATUS[str(b.triggerEvent, 40)];
  const p = b.payload;
  if (!status || !p || typeof p !== "object") return null;
  const uid = str(p.uid, 100);
  const startAt = Date.parse(str(p.startTime, 40));
  const endAt = Date.parse(str(p.endTime, 40));
  const organizer = (p.organizer ?? {}) as Record<string, unknown>;
  const organizerEmail = str(organizer.email, 200).toLowerCase();
  if (!uid || !Number.isFinite(startAt) || !Number.isFinite(endAt) || !organizerEmail) return null;
  const attendees = Array.isArray(p.attendees)
    ? (p.attendees as Record<string, unknown>[]).map((a) => str(a?.name, 60)).filter(Boolean).slice(0, 10)
    : [];
  const video = (p.videoCallData ?? {}) as Record<string, unknown>;
  const meta = (p.metadata ?? {}) as Record<string, unknown>;
  const location = str(p.location, 200) || null;
  const joinUrl = httpsUrl(video.url) || httpsUrl(meta.videoCallUrl) || httpsUrl(location);
  let roomFromLink: string | null = null;
  if (joinUrl) {
    const m = new RegExp(`^${escapeRe(publicUrl)}/r/(c-[a-z2-7]{12})(?:[/?#]|$)`).exec(joinUrl);
    if (m) roomFromLink = m[1];
  }
  return {
    uid,
    rescheduleUid: str(p.rescheduleUid, 100) || null,
    title: str(p.title, 120) || "Calla meeting",
    startAt,
    endAt: Math.max(endAt, startAt),
    status,
    organizerEmail,
    attendees,
    location,
    joinUrl,
    roomFromLink,
  };
}

const MAX_BODY = 256 * 1024;

export async function handleCallaHook(request: Request, env: Env): Promise<Response> {
  const len = Number(request.headers.get("Content-Length") || "0");
  if (len > MAX_BODY) return new Response("too large", { status: 413 });
  const text = await request.text();
  if (text.length > MAX_BODY) return new Response("too large", { status: 413 });
  if (!(await signatureOk(await callaHookSecret(env), text, request.headers.get("X-Cal-Signature-256")))) {
    return new Response("bad signature", { status: 401 });
  }
  // Any correctly signed call, including Calla's ping test, proves the webhook is connected.
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('calla_hook_seen', '1', ?) ON CONFLICT(key) DO UPDATE SET updated_at = excluded.updated_at")
    .bind(Date.now())
    .run();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response("bad json", { status: 400 });
  }
  // Calla's "Ping test" and events Rondo doesn't use are accepted and ignored.
  const booking = parseBooking(body, env.PUBLIC_URL);
  if (!booking) return Response.json({ ok: true, ignored: true });
  // Only bookings a Rondo host organizes are kept; anything else is dropped without storing it.
  if (!isHost(parseHosts(env.HOST_EMAILS), booking.organizerEmail)) {
    // Remember the last organizer we turned away (an address, nothing about the booking), so a Calla account
    // under an address Rondo doesn't know is easy to spot.
    await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('calla_last_ignored_organizer', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .bind(booking.organizerEmail, Date.now())
      .run();
    return Response.json({ ok: true, ignored: true });
  }
  const code = booking.roomFromLink ?? (await callaRoomCode(booking.uid));
  const stmts = [
    env.DB.prepare(
      `INSERT INTO calla_bookings (uid, code, title, start_at, end_at, status, organizer_email, attendees, location, join_url, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(uid) DO UPDATE SET code = excluded.code, title = excluded.title, start_at = excluded.start_at, end_at = excluded.end_at,
         status = excluded.status, organizer_email = excluded.organizer_email, attendees = excluded.attendees, location = excluded.location,
         join_url = excluded.join_url, updated_at = excluded.updated_at`,
    ).bind(booking.uid, code, booking.title, booking.startAt, booking.endAt, booking.status, booking.organizerEmail, JSON.stringify(booking.attendees), booking.location, booking.joinUrl, Date.now()),
  ];
  // A reschedule makes a new booking; the old one leaves the list.
  if (booking.rescheduleUid && booking.rescheduleUid !== booking.uid) {
    stmts.push(env.DB.prepare("DELETE FROM calla_bookings WHERE uid = ?").bind(booking.rescheduleUid));
  }
  await env.DB.batch(stmts);
  return Response.json({ ok: true });
}

export interface UpcomingRow {
  uid: string;
  code: string;
  title: string;
  start_at: number;
  end_at: number;
  status: string;
  organizer_email: string;
  attendees: string;
  location: string | null;
  join_url: string | null;
}

export async function upcomingFor(env: Env, owners: string[], now = Date.now()): Promise<UpcomingRow[]> {
  if (owners.length === 0) return [];
  const marks = owners.map(() => "?").join(", ");
  const rows = await env.DB.prepare(
    `SELECT uid, code, title, start_at, end_at, status, organizer_email, attendees, location, join_url FROM calla_bookings
     WHERE organizer_email IN (${marks}) AND status != 'cancelled' AND end_at > ? AND start_at < ?
     ORDER BY start_at LIMIT 40`,
  )
    .bind(...owners, now - 15 * 60_000, now + 7 * 86400_000)
    .all<UpcomingRow>();
  return rows.results;
}

export async function bookingForCode(env: Env, code: string): Promise<{ organizer_email: string; title: string } | null> {
  return env.DB.prepare("SELECT organizer_email, title FROM calla_bookings WHERE code = ? ORDER BY start_at DESC LIMIT 1").bind(code).first();
}

export async function cleanupCalla(env: Env) {
  await env.DB.prepare("DELETE FROM calla_bookings WHERE end_at < ?").bind(Date.now() - 2 * 86400_000).run();
}
