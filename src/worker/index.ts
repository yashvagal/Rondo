// Rondo Worker: host API (behind Cloudflare Access), guest join, the room sockets, the media proxy,
// recording uploads, and the cron that enforces the usage cap and recording retention.

import { queryWords, searchTranscript } from "../shared/transcriptSearch";
import { hostEmail } from "./access";
import { cairnOrgFor, checkCairnKey, cleanCairnKey, cleanCairnOrg, loadCairnKey, saveCairnKey } from "./cairn";
import { type CalEvent, calendarRoomCode, cleanFeedUrl, joinLabel, openUrl, sealUrl } from "./calendar";
import { bookingForCode, callaHookSecret, cleanupCalla, handleCallaHook, upcomingFor } from "./calla";
import { type RoomForCleanup, codesInText, keepReason, relatedFrom, tiedCodes } from "./cleanup";
import { type Env, num } from "./env";
import { type FileRow, checkUpload, deleteFile, expireFiles, fileLinkOk, saveFile, serveFile, signFileLink, storageCap, storageUsed } from "./files";
import { cleanGiphyKey, forgetGiphyKey, loadGiphyKey, saveGiphyKey } from "./gifs";
import { GOOGLE_ORGS, type GoogleClient, type GoogleOrg, authUrl, cleanClient, cleanOrg, exchangeCode, googleEvents, loadClient, makeState, parseLink, readState, redirectUri, revoke, saveClient, sealLink } from "./google";
import { listSwappable, pickAuto, restoreMeet, roomEventId, swapEvents } from "./gswap";
import { isAdmin, isPrivateOwner, ownersFor, parseHosts } from "./hosts";
import { mediaProxy } from "./proxy";
import { ROOM_CODE_RE, callaRoomCode, newRoomCode, randomId, signToken, verifyToken } from "./tokens";
import { checkUsage, computeUsage, currentCap } from "./usage";

export { Room } from "./room";
export { CalendarFeed } from "./calendar";

const json = (body: unknown, status = 200, headers?: HeadersInit) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...(headers || {}) } });
const err = (status: number, error: string, message?: string) => json({ error, message: message ?? error }, status);

const cleanName = (v: unknown, fallback: string) => {
  const s = typeof v === "string" ? v.replace(/[\x00-\x1f\x7f<>]/g, "").trim().slice(0, 60) : "";
  return s || fallback;
};

async function readJson<T>(request: Request, max = 16 * 1024): Promise<T | null> {
  const len = Number(request.headers.get("Content-Length") || "0");
  if (len > max) return null;
  const text = await request.text();
  if (text.length > max) return null;
  try {
    return JSON.parse(text || "{}") as T;
  } catch {
    return null;
  }
}

interface RoomRow {
  code: string;
  title: string;
  kind: string;
  created_by?: string | null;
  created_at: number;
  last_used_at: number | null;
  active: number;
}

async function getRoom(env: Env, code: string): Promise<RoomRow | null> {
  return env.DB.prepare("SELECT code, title, kind, created_by, created_at, last_used_at, active FROM rooms WHERE code = ? AND archived = 0").bind(code).first<RoomRow>();
}

// Calla rooms (c-xxxxxxxxxxxx) need no setup: Calla derives the code from the booking uid. Guests see a
// virtual room (nothing is written for them, so random codes can't fill the database); the row is made
// when a host opens it.
const CALLA_VIRTUAL = (code: string, title = "Calla meeting"): RoomRow => ({ code, title, kind: "calla", created_at: Date.now(), last_used_at: null, active: 0 });

async function getRoomOrCalla(env: Env, code: string): Promise<RoomRow | null> {
  const room = await getRoom(env, code);
  if (room || !code.startsWith("c-")) return room;
  const booking = await bookingForCode(env, code);
  return CALLA_VIRTUAL(code, booking?.title);
}

// A Calla room's row is made by the first host who opens it. It belongs to the booking's organizer when
// Calla told us about the booking, otherwise to that host.
async function getOrCreateCallaRoom(env: Env, code: string, email: string): Promise<RoomRow | null> {
  const existing = await getRoom(env, code);
  if (existing || !code.startsWith("c-")) return existing;
  const booking = await bookingForCode(env, code);
  await env.DB.prepare("INSERT OR IGNORE INTO rooms (code, title, kind, created_by, created_at) VALUES (?, ?, 'calla', ?, ?)")
    .bind(code, booking?.title ?? "Calla meeting", booking?.organizer_email ?? email, Date.now())
    .run();
  return getRoom(env, code);
}

function roomStub(env: Env, code: string) {
  return env.ROOM.get(env.ROOM.idFromName(code));
}

async function forwardSocket(env: Env, request: Request, code: string, title: string, headers: Record<string, string>) {
  const h = new Headers(request.headers);
  // The room trusts X-Rondo-* as set by this Worker, so drop any a client sent.
  for (const k of [...h.keys()]) if (k.toLowerCase().startsWith("x-rondo-")) h.delete(k);
  h.set("X-Rondo-Room", code);
  h.set("X-Rondo-Title", title.slice(0, 120));
  for (const [k, v] of Object.entries(headers)) h.set(k, v);
  return roomStub(env, code).fetch(new Request("https://room/ws", { headers: h }));
}

const ROOM_IN_PATH = /^[a-z0-9-]{3,20}$/;

async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  const parts = url.pathname.split("/").filter(Boolean); // ["api", ...]
  const method = request.method;

  if (url.pathname === "/api/health") return json({ ok: true, cap: await currentCap(env) });

  // ---------- guests (no account) ----------
  if (parts[1] === "guest" && parts[2] === "rooms" && parts[3]) {
    const code = parts[3];
    if (!ROOM_CODE_RE.test(code)) return err(404, "no_room", "This link isn't a Rondo meeting.");
    const room = await getRoomOrCalla(env, code);
    if (!room) return err(404, "no_room", "This link isn't a Rondo meeting.");
    if (method === "GET" && parts.length === 4) {
      // A host who is already signed in (Access cookie) is sent straight to the host page; guests never see a
      // host sign-in link.
      // `brand` decides the one company background the join screen offers (Nightingale or Studiko).
      return json({ code: room.code, title: room.title, cap: await currentCap(env), host: await canHostHere(request, env, code), brand: cairnOrgFor(room.created_by) });
    }
    if (method === "POST" && parts[4] === "knock") {
      const cap = await currentCap(env);
      if (cap === "halt" || cap === "stop_new") return err(503, "usage_cap", "Meetings are paused for the rest of the month.");
      const body = await readJson<{ name?: string }>(request);
      if (!body) return err(400, "bad_request");
      const pid = `g${randomId(15)}`;
      const name = cleanName(body.name, "Guest");
      const token = await signToken(env.TOKEN_SECRET, { r: code, p: pid, n: name, role: "guest", exp: Math.floor(Date.now() / 1000) + 12 * 3600 });
      return json({ token, pid, name, title: room.title });
    }
    return err(405, "method_not_allowed");
  }

  // ---------- Calla webhook (signed by Calla, see calla.ts) ----------
  if (url.pathname === "/api/calla/hook" && method === "POST") return handleCallaHook(request, env);

  // ---------- files shared in chat (anyone let into the call; signed links to read) ----------
  if (parts[1] === "files" && parts[2] && ROOM_CODE_RE.test(parts[2])) {
    if (method === "POST" && parts.length === 3) return handleFileUpload(request, env, url, parts[2]);
    if (method === "GET" && parts.length === 4 && /^[a-z0-9]{8,40}$/.test(parts[3])) {
      if (!(await fileLinkOk(env.TOKEN_SECRET, parts[2], parts[3], url.searchParams.get("e"), url.searchParams.get("s")))) return err(403, "link_expired", "This file link has expired.");
      const row = await env.DB.prepare("SELECT * FROM chat_files WHERE id = ? AND room_code = ? AND expires_at > ?").bind(parts[3], parts[2], Date.now()).first<FileRow>();
      if (!row) return err(404, "not_found", "This file was removed.");
      return serveFile(env, row);
    }
    return err(404, "not_found");
  }

  // ---------- recording uploads (anyone in a recorded call, with an upload token) ----------
  if (parts[1] === "rec" && method === "POST" && parts.length === 4) {
    return handleRecUpload(request, env, url, parts[2], Number(parts[3]));
  }

  // ---------- hosts (Cloudflare Access) ----------
  if (parts[1] !== "host") return err(404, "not_found");
  // Local development only: DEV_HOST_EMAIL comes from .dev.vars for wrangler dev. Never set it in Cloudflare.
  const devHost = env.DEV_HOST_EMAIL || null;
  const email = devHost ?? (await hostEmail(request, env));
  if (!email) return err(401, "sign_in", "Sign in as a host.");
  const hosts = parseHosts(env.HOST_EMAILS);
  const admin = isAdmin(hosts, email);
  const owners = ownersFor(hosts, email);
  const ownerMarks = owners.map(() => "?").join(", ");

  if (parts[2] === "me" && method === "GET") {
    const usage = await computeUsage(env);
    const calla = await env.DB.prepare(`SELECT COUNT(*) AS n FROM calla_bookings WHERE organizer_email IN (${ownerMarks})`).bind(...owners).first<{ n: number }>();
    const hookSeen = admin ? await env.DB.prepare("SELECT updated_at FROM settings WHERE key = 'calla_hook_seen'").first<{ updated_at: number }>() : null;
    return json({
      email,
      admin,
      privateDomain: isPrivateOwner(email),
      callaLinked: (calla?.n ?? 0) > 0 || !!hookSeen,
      cairn: { studiko: !!(env.CAIRN_MEETINGS_DB && (await loadCairnKey(env, "studiko"))), nightingale: !!(env.CAIRN_MEETINGS_DB_NIGHTINGALE && (await loadCairnKey(env, "nightingale"))) },
      googleReady: !!(await loadClient(env)),
      googleOrgs: await readyOrgs(env),
      gifsReady: !!(await loadGiphyKey(env)),
      usage: { state: usage.state, usedGb: +(usage.usedBytes / 1e9).toFixed(1), thresholds: usage.thresholds, exact: usage.actualBytes !== null },
    });
  }

  if (parts[2] === "calla" && parts[3] === "upcoming" && method === "GET") {
    const rows = await upcomingFor(env, owners);
    return json({
      bookings: rows.map((r) => ({
        uid: r.uid,
        code: r.code,
        title: r.title,
        startAt: r.start_at,
        endAt: r.end_at,
        pending: r.status === "pending",
        attendees: safeNames(r.attendees),
        location: locationLabel(r.location, r.join_url, env.PUBLIC_URL),
        joinUrl: r.join_url && !r.join_url.startsWith(env.PUBLIC_URL) ? r.join_url : null,
      })),
    });
  }

  if (parts[2] === "calla" && parts[3] === "hook" && method === "GET") {
    // Only admins see the webhook secret; they paste it into Calla themselves.
    if (!admin) return err(403, "admins_only", "Ask Yash to connect Calla.");
    return json({ url: `${env.PUBLIC_URL}/api/calla/hook`, secret: await callaHookSecret(env), events: ["Booking created", "Booking rescheduled", "Booking cancelled", "Booking requested", "Booking rejected"] });
  }

  if (parts[2] === "cairn" && parts.length === 3) {
    // Meeting notes to Cairn. Admins only; the token is sealed at rest and never sent back.
    if (!admin) return err(403, "admins_only", "Ask Yash to connect Cairn.");
    const org = cleanCairnOrg(url.searchParams.get("org"));
    const ws = org === "nightingale" ? "Nightingale" : "Studiko";
    if (method === "GET") return json({ configured: !!(await loadCairnKey(env, org)) });
    if (method === "PUT") {
      const body = await readJson<{ key?: string }>(request, 1024);
      const key = cleanCairnKey(body?.key);
      if (!key) return err(400, "bad_key", "That doesn't look like a Cairn API token. It starts with ck_ and is 51 characters long.");
      const check = await checkCairnKey(env, org, key);
      if (check === "rejected") return err(400, "rejected", `Cairn didn't accept that token. Make a new read-and-write token in the ${ws} workspace and paste it again.`);
      if (check === "no_database") return err(400, "no_database", `That token can't see the Rondo meetings database. Make the token in the ${ws} workspace.`);
      if (check === "too_wide") return err(400, "too_wide", `That token can also reach the other company's workspace. Make one with Reach set to This workspace, in the ${ws} workspace.`);
      if (check === "unreachable") return err(502, "unreachable", "Couldn't reach Cairn just now. Try again in a minute.");
      await saveCairnKey(env, org, key);
      return json({ ok: true });
    }
    if (method === "DELETE") {
      await saveCairnKey(env, org, null);
      return json({ ok: true });
    }
    return err(405, "method_not_allowed");
  }

  if (parts[2] === "gifs" && parts.length === 3) {
    // GIF search key (GIPHY). Admins only; the key itself is never sent back here.
    if (!admin) return err(403, "admins_only", "Ask Yash to set up GIF search.");
    if (method === "GET") return json({ configured: !!(await loadGiphyKey(env)) });
    if (method === "PUT") {
      const body = await readJson<{ key?: string }>(request, 1024);
      const key = cleanGiphyKey(body?.key);
      if (!key) return err(400, "bad_key", "That doesn't look like a GIPHY API key. It's a long string of letters and numbers.");
      await saveGiphyKey(env, key);
      forgetGiphyKey();
      return json({ ok: true });
    }
    if (method === "DELETE") {
      await saveGiphyKey(env, null);
      forgetGiphyKey();
      return json({ ok: true });
    }
    return err(405, "method_not_allowed");
  }

  if (parts[2] === "calendar") return handleCalendar(request, env, parts, email, owners);
  if (parts[2] === "google") return handleGoogle(request, env, url, parts, email, owners, admin);

  if (parts[2] === "rooms" && parts[3] === "cleanup" && parts.length === 4) {
    // GET shows what would come off the list and why the rest stays; POST removes them (worked out again here).
    if (method !== "GET" && method !== "POST") return err(405, "method_not_allowed");
    const r = await roomCleanup(env, owners, admin, method === "POST");
    if (!r) return err(409, "calendar_unreadable", "A connected calendar couldn't be read just now, so nothing was removed. Try again in a minute.");
    const last = await env.DB.prepare("SELECT value, updated_at FROM settings WHERE key = 'room_cleanup'").first<{ value: string; updated_at: number }>();
    return json({ ...r, lastDailyRun: last ? { result: last.value, at: last.updated_at } : null });
  }

  if (parts[2] === "rooms" && parts.length === 3) {
    if (method === "GET") {
      const rows = await env.DB.prepare(
        `SELECT code, title, kind, created_at, last_used_at, active FROM rooms WHERE archived = 0 AND parent IS NULL AND (created_by IN (${ownerMarks})${admin ? " OR created_by = 'calla'" : ""}) ORDER BY COALESCE(last_used_at, created_at) DESC LIMIT 50`,
      )
        .bind(...owners)
        .all<RoomRow>();
      return json({ rooms: rows.results });
    }
    if (method === "POST") {
      const body = await readJson<{ title?: string; kind?: string }>(request);
      if (!body) return err(400, "bad_request");
      const kind = body.kind === "named" ? "named" : "instant";
      const title = cleanName(body.title, kind === "instant" ? "Quick meeting" : "Meeting");
      let code = newRoomCode();
      for (let i = 0; i < 3; i++) {
        const r = await env.DB.prepare("INSERT OR IGNORE INTO rooms (code, title, kind, created_by, created_at) VALUES (?, ?, ?, ?, ?)").bind(code, title, kind, email, Date.now()).run();
        if (r.meta.changes === 1) break;
        code = newRoomCode();
      }
      return json({ code, title, kind }, 201);
    }
  }

  if (parts[2] === "rooms" && parts[3] && ROOM_IN_PATH.test(parts[3])) {
    const code = parts[3];
    if (!ROOM_CODE_RE.test(code)) return err(404, "no_room");
    if (!admin && !(await mayHost(env, code, owners))) return err(404, "no_room");
    const room = await getOrCreateCallaRoom(env, code, email);
    if (!room) return err(404, "no_room");
    // Which company's background this room may use: Nightingale for Nightingale or Curanostics rooms.
    if (parts[4] === "brand" && method === "GET") return json({ brand: cairnOrgFor(room.created_by) });
    if (parts[4] === "token" && method === "POST") {
      const body = await readJson<{ name?: string }>(request);
      const cap = await currentCap(env);
      if (cap === "halt") return err(503, "usage_cap", "Meetings are paused for the rest of the month.");
      const name = cleanName(body?.name, email.split("@")[0]);
      const pid = `h${randomId(15)}`;
      const token = await signToken(env.TOKEN_SECRET, { r: code, p: pid, n: name, role: "host", e: email, exp: Math.floor(Date.now() / 1000) + 12 * 3600 });
      return json({ token, pid, name, title: room.title, code });
    }
    if (parts[4] === "tap" && method === "POST") {
      const token = await signToken(env.TOKEN_SECRET, { r: code, p: `t${randomId(10)}`, n: "Minuet", role: "host", e: email, use: "tap", exp: Math.floor(Date.now() / 1000) + 8 * 3600 });
      const wss = `${env.PUBLIC_URL.replace(/^http/, "ws")}/tap/${code}`;
      return json({ url: wss, token, deepLink: `minuet://rondo?url=${encodeURIComponent(wss)}&token=${encodeURIComponent(token)}&title=${encodeURIComponent(room.title)}` });
    }
    if (parts.length === 4 && method === "PATCH") {
      const body = await readJson<{ title?: string; archived?: boolean }>(request);
      if (!body) return err(400, "bad_request");
      if (body.title !== undefined) await env.DB.prepare("UPDATE rooms SET title = ? WHERE code = ?").bind(cleanName(body.title, room.title), code).run();
      if (body.archived) await env.DB.prepare("UPDATE rooms SET archived = 1 WHERE code = ?").bind(code).run();
      return json({ ok: true });
    }
  }

  if (parts[2] === "recordings") return handleRecordings(request, env, parts, admin ? [...owners, "calla"] : owners);
  if (parts[2] === "files") return handleHostFiles(request, env, parts, admin ? [...owners, "calla"] : owners);

  if (parts[2] === "calla-code" && method === "GET") {
    const uid = url.searchParams.get("uid") || "";
    if (!uid || uid.length > 100) return err(400, "bad_request");
    return json({ code: await callaRoomCode(uid) });
  }

  return err(404, "not_found");
}

// ---------- calendar feed (see calendar.ts) ----------

const FEED_ERRORS: Record<string, string> = {
  bad_url: "That doesn't look like a calendar address. Copy the secret address in iCal format (it ends in .ics).",
  unreachable: "Couldn't reach that calendar. Check the address and try again.",
  not_a_calendar: "That address didn't return a calendar. Copy the secret address in iCal format.",
  too_large: "That calendar is too big to read (over 8 MB).",
  unreadable: "Couldn't read that calendar file.",
  google_revoked: "Google access was removed. Disconnect, then connect Google Calendar again.",
  google_client: "The Google setup in Rondo is wrong or was deleted. An admin can paste the Client ID and secret again.",
  google_api_off: "The Google Calendar API is off in the Cloud project. Turn it on, then reload.",
  google_unreachable: "Couldn't reach Google Calendar just now.",
};
const feedError = (code: string) =>
  FEED_ERRORS[code] ?? (code.startsWith("calendar_") ? "The calendar refused that address. Make sure it's the secret iCal address and that sharing it is allowed." : "Couldn't read the calendar.");

async function readFeed(env: Env, owner: string, url: string, force = false): Promise<{ events?: CalEvent[]; error?: string }> {
  const stub = env.CALENDAR.get(env.CALENDAR.idFromName(owner));
  const res = await stub.fetch("https://calendar/read", { method: "POST", body: JSON.stringify({ url, force }) });
  const body = (await res.json().catch(() => ({}))) as { events?: CalEvent[]; error?: string };
  return res.ok ? { events: body.events ?? [] } : { error: body.error || "unreadable" };
}

async function handleCalendar(request: Request, env: Env, parts: string[], email: string, owners: string[]): Promise<Response> {
  const method = request.method;
  const marks = owners.map(() => "?").join(", ");

  if (parts.length === 3 && method === "GET") {
    const rows = await env.DB.prepare(`SELECT owner_email, url_host, last_ok_at, last_error FROM calendar_feeds WHERE owner_email IN (${marks})`)
      .bind(...owners)
      .all<{ owner_email: string; url_host: string; last_ok_at: number | null; last_error: string | null }>();
    const feeds = [];
    for (const r of rows.results) {
      const link = r.url_host.startsWith("Google Calendar") ? await linkFor(env, r.owner_email) : null;
      feeds.push({
        owner: r.owner_email,
        host: r.url_host,
        lastOkAt: r.last_ok_at,
        error: r.last_error ? feedError(r.last_error) : null,
        google: link ? { email: link.email, org: link.org ?? "curanostics.health", canEdit: !!link.canEdit } : null,
      });
    }
    return json({ feeds });
  }

  if (parts.length === 3 && method === "PUT") {
    const body = await readJson<{ url?: string }>(request, 4096);
    const url = cleanFeedUrl(body?.url);
    if (!url) return err(400, "bad_url", feedError("bad_url"));
    const test = await readFeed(env, email, url.href, true);
    if (test.error) return err(400, test.error, feedError(test.error));
    await env.DB.prepare(
      `INSERT INTO calendar_feeds (owner_email, url_sealed, url_host, last_ok_at, last_error, updated_at) VALUES (?, ?, ?, ?, NULL, ?)
       ON CONFLICT(owner_email) DO UPDATE SET url_sealed = excluded.url_sealed, url_host = excluded.url_host, last_ok_at = excluded.last_ok_at, last_error = NULL, updated_at = excluded.updated_at`,
    )
      .bind(email, await sealUrl(env, url.href), url.hostname, Date.now(), Date.now())
      .run();
    return json({ ok: true, events: test.events?.length ?? 0 });
  }

  if (parts.length === 3 && method === "DELETE") {
    const owner = (new URL(request.url).searchParams.get("owner") || email).toLowerCase();
    if (owner !== email && !owners.includes(owner)) return err(400, "bad_request");
    const row = await env.DB.prepare("SELECT url_sealed FROM calendar_feeds WHERE owner_email = ?").bind(owner).first<{ url_sealed: string }>();
    const opened = row ? await openUrl(env, row.url_sealed) : null;
    const link = opened ? parseLink(opened) : null;
    if (link) await revoke(link.refreshToken);
    await env.DB.prepare("DELETE FROM calendar_feeds WHERE owner_email = ?").bind(owner).run();
    return json({ ok: true });
  }

  if (parts[3] === "upcoming" && method === "GET") {
    const feeds = await env.DB.prepare(`SELECT owner_email, url_sealed FROM calendar_feeds WHERE owner_email IN (${marks})`)
      .bind(...owners)
      .all<{ owner_email: string; url_sealed: string }>();
    const now = Date.now();
    const bookings = await upcomingFor(env, owners, now);
    const bookingStarts = bookings.map((b) => b.start_at);
    const events: Record<string, unknown>[] = [];
    const clients = clientCache(env);
    for (const f of feeds.results) {
      const url = await openUrl(env, f.url_sealed);
      if (!url) continue;
      const link = parseLink(url);
      const client = link ? await clients(link.org) : null;
      const r = link ? (client ? await googleEvents(client, link, now - 86400_000, now + 8 * 86400_000) : { error: "google_client" }) : await readFeed(env, f.owner_email, url);
      if (r.error) {
        await env.DB.prepare("UPDATE calendar_feeds SET last_error = ? WHERE owner_email = ?").bind(r.error, f.owner_email).run();
        continue;
      }
      await env.DB.prepare("UPDATE calendar_feeds SET last_ok_at = ?, last_error = NULL WHERE owner_email = ?").bind(now, f.owner_email).run();
      for (const e of r.events ?? []) {
        if (e.end <= now - 15 * 60_000 || e.start >= now + 7 * 86400_000 || e.allDay) continue;
        // Calla bookings already show with their own room; skip the copy Calla wrote into the calendar.
        if (bookingStarts.some((t) => Math.abs(t - e.start) < 60_000)) continue;
        // The Rondo room the invite already points at (a teammate's room, or one swapped in earlier), so Start
        // opens that room instead of making a new one for the event.
        const code = codesInText(`${e.joinUrl ?? ""} ${e.location ?? ""}`, env.PUBLIC_URL).find((c) => ROOM_CODE_RE.test(c));
        events.push({ owner: f.owner_email, id: e.id, series: e.series, title: e.title, startAt: e.start, endAt: e.end, location: joinLabel(e.joinUrl, e.location), joinUrl: e.joinUrl, code });
      }
    }
    events.sort((a, b) => (a.startAt as number) - (b.startAt as number));
    const shown = events.slice(0, 60);
    return json({ events: shown, related: isAdmin(parseHosts(env.HOST_EMAILS), email) ? await relatedRooms(env, owners, shown) : [] });
  }

  if (parts[3] === "room" && method === "POST") {
    const body = await readJson<{ owner?: string; id?: string; title?: string; code?: string }>(request);
    const owner = (body?.owner || "").toLowerCase();
    if (!owner || !owners.includes(owner) || typeof body?.id !== "string" || body.id.length > 300) return err(400, "bad_request");
    // The invite already carries a Rondo room (often a teammate's): open that one. Admins and the room's own
    // hosts go in as host; anyone else gets the guest link.
    if (typeof body.code === "string" && ROOM_CODE_RE.test(body.code) && (await getRoomOrCalla(env, body.code))) {
      const host = isAdmin(parseHosts(env.HOST_EMAILS), email) || (await mayHost(env, body.code, owners));
      return json({ code: body.code, guest: !host });
    }
    const code = await calendarRoomCode(owner, body.id);
    await env.DB.prepare("INSERT INTO rooms (code, title, kind, created_by, created_at) VALUES (?, ?, 'named', ?, ?) ON CONFLICT(code) DO UPDATE SET archived = 0")
      .bind(code, cleanName(body.title, "Meeting"), owner, Date.now())
      .run();
    return json({ code });
  }

  return err(404, "not_found");
}

// ---------- Google Calendar sign-in (see google.ts) ----------

async function readyOrgs(env: Env): Promise<GoogleOrg[]> {
  const out: GoogleOrg[] = [];
  for (const org of GOOGLE_ORGS) if (await loadClient(env, org)) out.push(org);
  return out;
}

function clientCache(env: Env) {
  const seen = new Map<GoogleOrg, GoogleClient | null>();
  return async (org?: GoogleOrg) => {
    const o = org ?? "curanostics.health";
    if (!seen.has(o)) seen.set(o, await loadClient(env, o));
    return seen.get(o) ?? null;
  };
}

async function linkFor(env: Env, owner: string) {
  const row = await env.DB.prepare("SELECT url_sealed FROM calendar_feeds WHERE owner_email = ?").bind(owner).first<{ url_sealed: string }>();
  const opened = row ? await openUrl(env, row.url_sealed) : null;
  return opened ? parseLink(opened) : null;
}

// Swap Google Meet for Rondo on invites the host organizes (gswap.ts). GET lists the candidates from every
// connected Google calendar of this host; POST swaps the ones the host ticked, re-reading the list so the
// room each link opens is worked out here, not taken from the browser.
async function handleSwap(request: Request, env: Env, owners: string[]): Promise<Response> {
  const rows = await env.DB.prepare(`SELECT owner_email FROM calendar_feeds WHERE owner_email IN (${owners.map(() => "?").join(", ")})`)
    .bind(...owners)
    .all<{ owner_email: string }>();
  const clients = clientCache(env);
  const body = request.method === "POST" ? await readJson<{ owner?: string; ids?: unknown }>(request) : null;
  if (request.method === "POST" && (!body || typeof body.owner !== "string" || !Array.isArray(body.ids) || body.ids.length > 80)) return err(400, "bad_request");
  const accounts = [];
  const events = [];
  for (const r of rows.results) {
    if (body && r.owner_email !== body.owner) continue;
    const link = await linkFor(env, r.owner_email);
    if (!link) continue;
    const client = await clients(link.org);
    if (!link.canEdit || !client) {
      accounts.push({ owner: r.owner_email, email: link.email, org: link.org ?? "curanostics.health", canEdit: false, error: client ? null : "google_client" });
      continue;
    }
    const list = await listSwappable(client, link, owners);
    const auto = await env.DB.prepare("SELECT enabled, last_run_at, last_swapped FROM auto_swap WHERE owner_email = ?")
      .bind(r.owner_email)
      .first<{ enabled: number; last_run_at: number | null; last_swapped: number }>();
    accounts.push({ owner: r.owner_email, email: link.email, org: link.org ?? "curanostics.health", canEdit: true, error: list.error ?? null, auto: auto ? !!auto.enabled : null });
    if (!list.events) continue;
    if (!body) {
      for (const e of list.events) events.push({ owner: r.owner_email, ...e });
      continue;
    }
    const wanted = new Set((body.ids as unknown[]).filter((x): x is string => typeof x === "string"));
    const jobs = [];
    for (const e of list.events.filter((x) => wanted.has(x.id))) {
      const code = await calendarRoomCode(r.owner_email, roomEventId(e));
      await env.DB.prepare("INSERT INTO rooms (code, title, kind, created_by, created_at) VALUES (?, ?, 'named', ?, ?) ON CONFLICT(code) DO UPDATE SET archived = 0")
        .bind(code, cleanName(e.title, "Meeting"), r.owner_email, Date.now())
        .run();
      jobs.push({ id: e.id, url: `${env.PUBLIC_URL}/r/${code}` });
    }
    if (jobs.length) await stopKeepingMeet(env);
    const results = await swapEvents(client, link, jobs);
    return json({ results, skipped: wanted.size - jobs.length });
  }
  if (body) return err(404, "no_calendar", "That calendar isn't connected with edit access.");
  return json({ accounts, events });
}

// Teammates' rooms on an admin's calendar this week (Yash, Dec 22: list the calls related to him). Admins host
// any room, so these get a Join button; rooms the admin made are already in the main list.
async function relatedRooms(env: Env, owners: string[], events: Record<string, unknown>[]) {
  const firstAt = new Map<string, number>();
  for (const e of events) if (typeof e.code === "string" && !firstAt.has(e.code)) firstAt.set(e.code, e.startAt as number);
  const codes = [...firstAt.keys()].slice(0, 60);
  if (!codes.length) return [];
  const rows = await env.DB.prepare(`SELECT code, title, created_by FROM rooms WHERE archived = 0 AND code IN (${codes.map(() => "?").join(", ")})`)
    .bind(...codes)
    .all<{ code: string; title: string; created_by: string | null }>();
  return relatedFrom(rows.results, owners, firstAt);
}

// Rooms that are no longer used and have nothing tied to them come off the list (cleanup.ts).
async function roomCleanup(env: Env, owners: string[], admin: boolean, apply: boolean) {
  const now = Date.now();
  const marks = owners.map(() => "?").join(", ");
  const rows = await env.DB.prepare(
    `SELECT code, title, kind, created_at, last_used_at, active FROM rooms WHERE archived = 0 AND parent IS NULL AND (created_by IN (${marks})${admin ? " OR created_by = 'calla'" : ""})`,
  )
    .bind(...owners)
    .all<RoomForCleanup>();
  const feeds = await env.DB.prepare(`SELECT owner_email FROM calendar_feeds WHERE owner_email IN (${marks})`)
    .bind(...owners)
    .all<{ owner_email: string }>();
  const clients = clientCache(env);
  const calendars = [];
  for (const f of feeds.results) {
    const link = await linkFor(env, f.owner_email);
    calendars.push({ owner: f.owner_email, link, client: link ? await clients(link.org) : null });
  }
  const tied = await tiedCodes(env, owners, calendars, now);
  if (!tied) return null;
  const remove: { code: string; title: string; lastUsed: number }[] = [];
  const kept: Record<string, number> = {};
  for (const room of rows.results) {
    const why = keepReason(room, tied, now);
    if (why) kept[why] = (kept[why] ?? 0) + 1;
    else remove.push({ code: room.code, title: room.title, lastUsed: room.last_used_at ?? room.created_at });
  }
  if (apply && remove.length) {
    await env.DB.batch(remove.map((x) => env.DB.prepare("UPDATE rooms SET archived = 1 WHERE code = ? AND archived = 0").bind(x.code)));
  }
  return { removed: apply ? remove.length : 0, remove, kept };
}

// Cron, once a day: the same cleanup for admins.
async function autoCleanup(env: Env): Promise<void> {
  const last = await env.DB.prepare("SELECT updated_at FROM settings WHERE key = 'room_cleanup'").first<{ updated_at: number }>();
  if (last && Date.now() - last.updated_at < 86400_000) return;
  const hosts = parseHosts(env.HOST_EMAILS);
  const r = await roomCleanup(env, hosts.emails, true, true);
  const result = r ? `removed ${r.removed}, kept ${Object.values(r.kept).reduce((a, b) => a + b, 0)}` : "skipped: calendar unreadable";
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('room_cleanup', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(result, Date.now())
    .run();
  // One line per daily run, so the Worker logs show the job ran even when it removed nothing.
  console.log("room cleanup ran:", result);
}

// Turn the automatic swap on or off for one of this host's calendars (admins only, like the cron job).
async function handleAutoSwap(request: Request, env: Env, owners: string[], admin: boolean): Promise<Response> {
  if (!admin) return err(403, "admins_only");
  if (request.method !== "PUT") return err(405, "method_not_allowed");
  const body = await readJson<{ owner?: string; on?: boolean }>(request);
  if (!body || typeof body.owner !== "string" || !owners.includes(body.owner) || typeof body.on !== "boolean") return err(400, "bad_request");
  // Turning it on again starts from now, so invites made while it was off are left alone.
  await env.DB.prepare(
    `INSERT INTO auto_swap (owner_email, enabled, since) VALUES (?, ?, ?)
     ON CONFLICT(owner_email) DO UPDATE SET enabled = excluded.enabled, since = CASE WHEN auto_swap.enabled = 0 AND excluded.enabled = 1 THEN excluded.since ELSE auto_swap.since END`,
  )
    .bind(body.owner, body.on ? 1 : 0, Date.now())
    .run();
  if (body.on) await stopKeepingMeet(env);
  return json({ ok: true });
}

// Going back to Rondo (the automatic switch or a manual swap) ends "Google Meet for now" (restoreMeetJob).
async function stopKeepingMeet(env: Env) {
  await env.DB.prepare("UPDATE settings SET value = 'off', updated_at = ? WHERE key = 'meet_restore'").bind(Date.now()).run();
}

// Cron: swap Meet for Rondo on new invites an admin organizes, on calendars connected with edit access.
// A calendar seen for the first time starts now, so invites that already exist are never touched.
async function autoSwap(env: Env): Promise<void> {
  const hosts = parseHosts(env.HOST_EMAILS);
  const feeds = await env.DB.prepare("SELECT f.owner_email, a.enabled, a.since FROM calendar_feeds f LEFT JOIN auto_swap a ON a.owner_email = f.owner_email").all<{
    owner_email: string;
    enabled: number | null;
    since: number | null;
  }>();
  const clients = clientCache(env);
  for (const f of feeds.results) {
    if (!isAdmin(hosts, f.owner_email) || f.enabled === 0) continue;
    const link = await linkFor(env, f.owner_email);
    const client = link?.canEdit ? await clients(link.org) : null;
    if (!link?.canEdit || !client) continue;
    const now = Date.now();
    if (f.since === null) {
      await env.DB.prepare("INSERT OR IGNORE INTO auto_swap (owner_email, since) VALUES (?, ?)").bind(f.owner_email, now).run();
      continue;
    }
    const owners = ownersFor(hosts, f.owner_email);
    const list = await listSwappable(client, link, owners, now);
    let swapped = 0;
    if (list.events?.length) {
      const doneRows = await env.DB.prepare("SELECT event_id FROM auto_swapped WHERE owner_email = ?").bind(f.owner_email).all<{ event_id: string }>();
      const picks = pickAuto(list.events, f.since, new Set(doneRows.results.map((d) => d.event_id)));
      const jobs = [];
      for (const e of picks) {
        const code = await calendarRoomCode(f.owner_email, roomEventId(e));
        await env.DB.prepare("INSERT INTO rooms (code, title, kind, created_by, created_at) VALUES (?, ?, 'named', ?, ?) ON CONFLICT(code) DO UPDATE SET archived = 0")
          .bind(code, cleanName(e.title, "Meeting"), f.owner_email, now)
          .run();
        jobs.push({ id: e.id, url: `${env.PUBLIC_URL}/r/${code}` });
      }
      for (const r of jobs.length ? await swapEvents(client, link, jobs) : []) {
        // Done or not ours to change: either way, never try this invite again.
        if (r.ok || r.error === "not_organizer" || r.error === "not_found") {
          await env.DB.prepare("INSERT OR IGNORE INTO auto_swapped (owner_email, event_id, at) VALUES (?, ?, ?)").bind(f.owner_email, r.id, now).run();
        }
        if (r.ok) swapped++;
      }
    }
    await env.DB.prepare("UPDATE auto_swap SET last_run_at = ?, last_swapped = ?, last_error = ? WHERE owner_email = ?")
      .bind(now, swapped, list.error ?? null, f.owner_email)
      .run();
  }
}

// Cron: while settings `meet_restore` is on (migration 0007 set it; Yash, Dec 29: Google Meet "for now"), keep
// upcoming invites on Meet on every admin calendar connected with edit access: invites that point at Rondo (the
// earlier swap, or a new Calla booking) get a Meet link and lose the Rondo link, up to 30 a calendar a run (Workers
// cap outgoing requests). Turning the Rondo swap back on (the switch or a manual swap) turns this off.
async function restoreMeetJob(env: Env): Promise<void> {
  const flag = await env.DB.prepare("SELECT value FROM settings WHERE key = 'meet_restore'").first<{ value: string }>();
  if (flag?.value !== "pending" && flag?.value !== "on") return;
  const hosts = parseHosts(env.HOST_EMAILS);
  const feeds = await env.DB.prepare("SELECT owner_email FROM calendar_feeds").all<{ owner_email: string }>();
  const clients = clientCache(env);
  let restored = 0;
  let left = 0;
  const problems: string[] = [];
  for (const f of feeds.results) {
    if (!isAdmin(hosts, f.owner_email)) continue;
    const link = await linkFor(env, f.owner_email);
    const client = link?.canEdit ? await clients(link.org) : null;
    if (!link?.canEdit || !client) continue;
    const r = await restoreMeet(client, link, env.PUBLIC_URL);
    restored += r.restored;
    left += r.remaining + r.failed;
    if (r.error || r.failed) problems.push(`${f.owner_email}: ${r.error ?? `${r.failed} failed`}`);
  }
  await env.DB.prepare("UPDATE settings SET value = 'on', updated_at = ? WHERE key = 'meet_restore'").bind(Date.now()).run();
  if (restored || left || problems.length) console.log("meet restore:", JSON.stringify({ restored, left, problems }));
}

const G_COOKIE = "rondo_g";
const GOOGLE_RETURN_ERRORS = new Set(["google_denied", "google_state", "google_client", "google_exchange", "google_scope", "google_unreachable", "google_not_ready"]);
const backHome = (env: Env, q: string, clearCookie = true) =>
  new Response(null, {
    status: 302,
    headers: { Location: `${env.PUBLIC_URL}/?${q}`, "Cache-Control": "no-store", ...(clearCookie ? { "Set-Cookie": `${G_COOKIE}=; Path=/api/host/google; HttpOnly; Secure; SameSite=Lax; Max-Age=0` } : {}) },
  });
const backWithError = (env: Env, code: string) => backHome(env, `calendar_error=${GOOGLE_RETURN_ERRORS.has(code) ? code : "google_exchange"}`);

function cookieValue(request: Request, name: string): string | null {
  for (const part of (request.headers.get("Cookie") || "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

async function handleGoogle(request: Request, env: Env, url: URL, parts: string[], email: string, owners: string[], admin: boolean): Promise<Response> {
  const method = request.method;

  if (parts[3] === "swap" && parts[4] === "auto") return handleAutoSwap(request, env, owners, admin);
  if (parts[3] === "swap") return handleSwap(request, env, owners);

  // Each company (Curanostics, Nightingale) has its own OAuth client; ?org= picks which one.
  const org = cleanOrg(url.searchParams.get("org"));

  if (parts[3] === "setup") {
    // Only admins paste the OAuth client. The secret is never sent back, only whether one is saved.
    if (!admin) return err(403, "admins_only", "Ask Yash to set up Google sign-in.");
    if (method === "GET") {
      const c = await loadClient(env, org);
      return json({ org, configured: !!c, clientId: c ? `${c.id.slice(0, 12)}...` : null, redirectUri: redirectUri(env) });
    }
    if (method === "PUT") {
      const body = await readJson<{ clientId?: string; clientSecret?: string }>(request, 2048);
      const c = cleanClient(body?.clientId, body?.clientSecret);
      if (!c) return err(400, "bad_client", "That doesn't look like a Google Client ID and secret. The ID ends in .apps.googleusercontent.com.");
      await saveClient(env, c, org);
      return json({ ok: true });
    }
    return err(405, "method_not_allowed");
  }

  if (parts[3] === "start" && method === "GET") {
    const client = await loadClient(env, org);
    if (!client) return backWithError(env, "google_not_ready");
    const nonce = randomId(24);
    return new Response(null, {
      status: 302,
      headers: {
        Location: authUrl(env, client, await makeState(env.TOKEN_SECRET, email, nonce, undefined, org)),
        "Cache-Control": "no-store",
        "Set-Cookie": `${G_COOKIE}=${nonce}; Path=/api/host/google; HttpOnly; Secure; SameSite=Lax; Max-Age=900`,
      },
    });
  }

  if (parts[3] === "callback" && method === "GET") {
    const state = await readState(env.TOKEN_SECRET, url.searchParams.get("state"));
    if (!state || state.e !== email || state.n !== cookieValue(request, G_COOKIE)) return backWithError(env, "google_state");
    if (url.searchParams.get("error")) return backWithError(env, "google_denied");
    const code = url.searchParams.get("code");
    const stateOrg = state.o ?? "curanostics.health";
    const client = await loadClient(env, stateOrg);
    if (!code || code.length > 1024 || !client) return backWithError(env, client ? "google_exchange" : "google_not_ready");
    const exchanged = await exchangeCode(env, client, code);
    if ("error" in exchanged) return backWithError(env, exchanged.error);
    const link = { ...exchanged, org: stateOrg };
    // File it under the Google account when that address is one of this host's, so a Curanostics calendar
    // belongs to the Curanostics address (and its notes go to the Nightingale workspace) even if Yash signed in to Rondo with Gmail.
    const owner = owners.includes(link.email) ? link.email : email;
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO calendar_feeds (owner_email, url_sealed, url_host, last_ok_at, last_error, updated_at) VALUES (?, ?, ?, ?, NULL, ?)
       ON CONFLICT(owner_email) DO UPDATE SET url_sealed = excluded.url_sealed, url_host = excluded.url_host, last_ok_at = excluded.last_ok_at, last_error = NULL, updated_at = excluded.updated_at`,
    )
      .bind(owner, await sealLink(env, link), `Google Calendar (${link.email})`, now, now)
      .run();
    return backHome(env, "calendar=google");
  }

  return err(404, "not_found");
}

// Is the person opening a guest link a signed-in host who may host this room?
async function canHostHere(request: Request, env: Env, code: string): Promise<boolean> {
  const email = env.DEV_HOST_EMAIL || (await hostEmail(request, env).catch(() => null));
  if (!email) return false;
  const hosts = parseHosts(env.HOST_EMAILS);
  return isAdmin(hosts, email) || mayHost(env, code, ownersFor(hosts, email));
}

// ---------- chat files (see files.ts) ----------

async function handleFileUpload(request: Request, env: Env, url: URL, code: string): Promise<Response> {
  const tok = await verifyToken(env.TOKEN_SECRET, url.searchParams.get("t"));
  if (!tok || tok.use || tok.r !== code || (tok.role !== "host" && tok.role !== "member")) return err(401, "not_allowed", "Join the call to share files.");
  const allowed = (await roomStub(env, code)
    .fetch(`https://room/allowed?pid=${encodeURIComponent(tok.p)}`)
    .then((r) => r.json())
    .catch(() => ({ ok: false }))) as { ok: boolean };
  if (!allowed.ok) return err(403, "not_in_call", "Join the call to share files.");
  const check = await checkUpload(env, code, request.headers.get("X-File-Name"), Number(request.headers.get("Content-Length") || "0"));
  if (!check.ok) return err(check.status, check.error, check.message);
  const body = await request.arrayBuffer();
  if (!body.byteLength || body.byteLength > 25 * 1024 * 1024) return err(413, "too_large", "Files can be up to 25 MB.");
  const row = await saveFile(env, code, check.name, check.mime, body, tok.n);
  const file = { id: row.id, name: row.name, mime: row.mime, bytes: row.bytes, url: await signFileLink(env.TOKEN_SECRET, code, row.id) };
  const posted = await roomStub(env, code).fetch("https://room/file", { method: "POST", body: JSON.stringify({ pid: tok.p, file }) });
  if (!posted.ok) {
    await deleteFile(env, row);
    return err(409, "not_in_call", "You left the call before the file finished sending.");
  }
  return json({ ok: true, file }, 201);
}

// Hosts see files shared in their rooms' chats, like recordings, until they expire.
async function handleHostFiles(request: Request, env: Env, parts: string[], owners: string[]): Promise<Response> {
  const marks = owners.map(() => "?").join(", ");
  const mine = `room_code IN (SELECT code FROM rooms WHERE created_by IN (${marks}))`;
  if (parts.length === 3 && request.method === "GET") {
    const rows = await env.DB.prepare(`SELECT f.*, (SELECT title FROM rooms WHERE code = f.room_code) AS room_title FROM chat_files f WHERE expires_at > ? AND ${mine} ORDER BY created_at DESC LIMIT 100`)
      .bind(Date.now(), ...owners)
      .all<FileRow & { room_title: string | null }>();
    const files = [];
    for (const r of rows.results) {
      files.push({ id: r.id, name: r.name, mime: r.mime, bytes: r.bytes, by: r.uploader_name, roomTitle: r.room_title ?? "Meeting", createdAt: r.created_at, expiresAt: r.expires_at, url: await signFileLink(env.TOKEN_SECRET, r.room_code, r.id, undefined, 3600) });
    }
    return json({ files });
  }
  const id = parts[3];
  if (!id || !/^[a-z0-9]{8,40}$/.test(id) || parts.length !== 4) return err(404, "not_found");
  const row = await env.DB.prepare(`SELECT id, room_code FROM chat_files WHERE id = ? AND ${mine}`)
    .bind(id, ...owners)
    .first<{ id: string; room_code: string }>();
  if (!row) return err(404, "not_found");
  if (request.method === "DELETE") {
    await deleteFile(env, row);
    return json({ ok: true });
  }
  return err(405, "method_not_allowed");
}

// A non-admin host may host their own rooms, and Calla rooms for bookings they organize.
async function mayHost(env: Env, code: string, owners: string[]): Promise<boolean> {
  const room = await getRoom(env, code);
  if (room?.created_by && owners.includes(room.created_by)) return true;
  if (!code.startsWith("c-")) return false;
  const booking = await bookingForCode(env, code);
  return !!booking && owners.includes(booking.organizer_email);
}

function safeNames(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 10) : [];
  } catch {
    return [];
  }
}

function locationLabel(location: string | null, joinUrl: string | null, publicUrl: string): string {
  if (joinUrl?.startsWith(publicUrl)) return "Rondo";
  const l = (location || "").toLowerCase();
  if (l.includes("google") || joinUrl?.includes("meet.google.com")) return "Google Meet";
  if (l.includes("zoom") || joinUrl?.includes("zoom.us")) return "Zoom";
  if (l.includes("daily")) return "Calla Video";
  if (l.includes("phone")) return "Phone";
  if (l.includes("inperson") || l.includes("address")) return "In person";
  return joinUrl ? "Video link" : "No video link";
}

// ---------- recordings ----------

async function handleRecUpload(request: Request, env: Env, url: URL, recId: string, seq: number): Promise<Response> {
  const tok = await verifyToken(env.TOKEN_SECRET, url.searchParams.get("t"));
  if (!tok || tok.use !== "rec" || tok.rec !== recId) return err(401, "not_allowed");
  if (!Number.isInteger(seq) || seq < 0 || seq > 100_000) return err(400, "bad_seq");
  const rec = await env.DB.prepare("SELECT id, room_code, ended_at FROM recordings WHERE id = ?").bind(recId).first<{ id: string; room_code: string; ended_at: number | null }>();
  if (!rec || rec.room_code !== tok.r) return err(404, "no_recording");
  // Pieces still arriving up to 2 minutes after the host stops are kept (slow uploads, last piece).
  if (rec.ended_at && Date.now() - rec.ended_at > 120_000) return err(410, "recording_ended");
  const len = Number(request.headers.get("Content-Length") || "0");
  if (!len || len > 3 * 1024 * 1024) return err(413, "too_large");
  if ((await storageUsed(env)) + len > storageCap(env)) return err(507, "storage_full", "Recording storage is full. Older recordings are removed after 30 days.");
  const mime = (request.headers.get("Content-Type") || "audio/webm").split(";")[0];
  if (!/^audio\/(webm|ogg|mp4)$/.test(mime)) return err(415, "audio_only");
  const body = await request.arrayBuffer();
  if (body.byteLength > 3 * 1024 * 1024) return err(413, "too_large");
  const key = `rec/${recId}/${tok.p}/${String(seq).padStart(6, "0")}`;
  await env.REC.put(key, body, { httpMetadata: { contentType: mime } });
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO recording_tracks (rec_id, pid, name, parts, bytes, mime) VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT(rec_id, pid) DO UPDATE SET parts = parts + 1, bytes = bytes + excluded.bytes",
    ).bind(recId, tok.p, tok.n, body.byteLength, mime),
    env.DB.prepare("UPDATE recordings SET bytes = bytes + ? WHERE id = ?").bind(body.byteLength, recId),
  ]);
  return json({ ok: true });
}

// Recordings are visible to the owners of the room they were made in.
async function handleRecordings(request: Request, env: Env, parts: string[], owners: string[]): Promise<Response> {
  const method = request.method;
  const marks = owners.map(() => "?").join(", ");
  const mine = `room_code IN (SELECT code FROM rooms WHERE created_by IN (${marks}))`;
  if (parts.length === 3 && method === "GET") {
    const recs = await env.DB.prepare(
      `SELECT id, room_code, title, started_by, started_at, ended_at, expires_at, bytes, transcript_key FROM recordings WHERE expires_at > ? AND ${mine} ORDER BY started_at DESC LIMIT 100`,
    )
      .bind(Date.now(), ...owners)
      .all();
    const tracks = await env.DB.prepare(`SELECT rec_id, pid, name, parts, bytes, mime FROM recording_tracks WHERE rec_id IN (SELECT id FROM recordings WHERE expires_at > ? AND ${mine})`)
      .bind(Date.now(), ...owners)
      .all();
    return json({ recordings: recs.results, tracks: tracks.results });
  }
  if (parts[3] === "search" && parts.length === 4 && method === "GET") {
    const q = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 80);
    if (!queryWords(q).length) return json({ results: [] });
    const rows = await env.DB.prepare(
      `SELECT id, title, started_at, transcript_key FROM recordings WHERE expires_at > ? AND transcript_key IS NOT NULL AND ${mine} ORDER BY started_at DESC LIMIT 60`,
    )
      .bind(Date.now(), ...owners)
      .all<{ id: string; title: string; started_at: number; transcript_key: string }>();
    const results = [];
    for (const r of rows.results) {
      const obj = await env.REC.get(r.transcript_key);
      if (!obj) continue;
      const found = searchTranscript(await obj.text(), q);
      if (found.total) results.push({ id: r.id, title: r.title, started_at: r.started_at, ...found });
    }
    return json({ results });
  }
  const id = parts[3];
  if (!id || !/^[a-z0-9-]{6,40}$/.test(id)) return err(404, "not_found");
  const rec = await env.DB.prepare(`SELECT id, title, transcript_key FROM recordings WHERE id = ? AND ${mine}`)
    .bind(id, ...owners)
    .first<{ id: string; title: string; transcript_key: string | null }>();
  if (!rec) return err(404, "not_found");

  if (method === "DELETE" && parts.length === 4) {
    await deleteRecording(env, id, rec.transcript_key);
    return json({ ok: true });
  }
  if (method !== "GET") return err(405, "method_not_allowed");

  const safe = (s: string) => s.replace(/[^A-Za-z0-9 ._-]/g, "").trim().slice(0, 60) || "rondo";
  if (parts[4] === "transcript" && rec.transcript_key) {
    const obj = await env.REC.get(rec.transcript_key);
    if (!obj) return err(404, "not_found");
    return new Response(obj.body, {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": `attachment; filename="${safe(rec.title)}.txt"`, "Cache-Control": "no-store" },
    });
  }
  const pid = parts[4];
  if (!pid || !/^[a-z0-9]{4,20}$/.test(pid)) return err(404, "not_found");
  const track = await env.DB.prepare("SELECT name, parts, mime FROM recording_tracks WHERE rec_id = ? AND pid = ?").bind(id, pid).first<{ name: string; parts: number; mime: string }>();
  if (!track) return err(404, "not_found");
  // MediaRecorder pieces are slices of one stream, so playing them back to back is the whole file.
  const listed: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.REC.list({ prefix: `rec/${id}/${pid}/`, cursor });
    listed.push(...page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  listed.sort();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const key of listed) {
        const obj = await env.REC.get(key);
        if (!obj) continue;
        controller.enqueue(new Uint8Array(await obj.arrayBuffer()));
      }
      controller.close();
    },
  });
  const ext = track.mime === "audio/mp4" ? "m4a" : track.mime === "audio/ogg" ? "ogg" : "webm";
  return new Response(stream, {
    headers: { "Content-Type": track.mime, "Content-Disposition": `attachment; filename="${safe(rec.title)} - ${safe(track.name)}.${ext}"`, "Cache-Control": "no-store" },
  });
}

async function deleteRecording(env: Env, id: string, transcriptKey: string | null) {
  let cursor: string | undefined;
  do {
    const page = await env.REC.list({ prefix: `rec/${id}/`, cursor });
    if (page.objects.length) await env.REC.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  if (transcriptKey) await env.REC.delete(transcriptKey);
  await env.DB.batch([env.DB.prepare("DELETE FROM recording_tracks WHERE rec_id = ?").bind(id), env.DB.prepare("DELETE FROM recordings WHERE id = ?").bind(id)]);
}

async function expireRecordings(env: Env) {
  const old = await env.DB.prepare("SELECT id, transcript_key FROM recordings WHERE expires_at < ? LIMIT 50").bind(Date.now()).all<{ id: string; transcript_key: string | null }>();
  for (const r of old.results) await deleteRecording(env, r.id, r.transcript_key);
}

// ---------- sockets ----------

async function handleSocket(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.headers.get("Upgrade") !== "websocket") return err(426, "websocket_only");
  const [, kind, code, pid] = url.pathname.split("/");
  if (!code || !ROOM_CODE_RE.test(code)) return err(404, "no_room");
  const room = await getRoomOrCalla(env, code);
  if (!room) return err(404, "no_room");

  if (kind === "ws") {
    const tok = await verifyToken(env.TOKEN_SECRET, url.searchParams.get("t"));
    if (!tok || tok.use || tok.r !== code) return err(401, "bad_token");
    return forwardSocket(env, request, code, room.title, { "X-Rondo-Kind": "person", "X-Rondo-Token-Payload": JSON.stringify(tok) });
  }
  if (kind === "adapter") {
    const tok = await verifyToken(env.TOKEN_SECRET, url.searchParams.get("k"));
    if (!tok || tok.use !== "adapter" || tok.r !== code || tok.p !== pid) return err(401, "bad_token");
    return forwardSocket(env, request, code, room.title, { "X-Rondo-Kind": "adapter", "X-Rondo-Pid": tok.p });
  }
  if (kind === "tap") {
    const tok = await verifyToken(env.TOKEN_SECRET, url.searchParams.get("t") || request.headers.get("Sec-WebSocket-Protocol")?.split(",").map((s) => s.trim()).find((s) => s.includes(".")));
    if (!tok || tok.use !== "tap" || tok.role !== "host" || tok.r !== code) return err(401, "bad_token");
    return forwardSocket(env, request, code, room.title, { "X-Rondo-Kind": "tap" });
  }
  return err(404, "not_found");
}

const SECURITY_HEADERS: Record<string, string> = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(self), microphone=(self), display-capture=(self), geolocation=(), usb=()",
};

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://*.giphy.com https://images.unsplash.com",
  "media-src 'self' blob:",
  "connect-src 'self' wss: blob: data: https://cloudflareinsights.com https://api.giphy.com",
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join("; ");

function withSecurity(res: Response): Response {
  if (res.status === 101) return res;
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  if ((out.headers.get("Content-Type") || "").includes("text/html")) out.headers.set("Content-Security-Policy", CSP);
  return out;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith("/api/")) return withSecurity(await handleApi(request, env, url));
      if (url.pathname.startsWith("/pt/")) return withSecurity(await mediaProxy(request, env));
      if (/^\/(ws|adapter|tap)\//.test(url.pathname)) return await handleSocket(request, env, url);
      return withSecurity(await env.ASSETS.fetch(request));
    } catch (e) {
      console.error("rondo error", url.pathname, e instanceof Error ? e.message : String(e));
      return withSecurity(err(500, "server_error", "Something went wrong. Try again."));
    }
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      (async () => {
        await checkUsage(env);
        await expireRecordings(env);
        await expireFiles(env);
        await cleanupCalla(env);
      })(),
    );
    // Separate, so a failure above never stops it (and the other way round).
    ctx.waitUntil(autoSwap(env).catch((e) => console.error("auto swap failed", e instanceof Error ? e.message : String(e))));
    ctx.waitUntil(autoCleanup(env).catch((e) => console.error("room cleanup failed", e instanceof Error ? e.message : String(e))));
    ctx.waitUntil(restoreMeetJob(env).catch((e) => console.error("meet restore failed", e instanceof Error ? e.message : String(e))));
  },
} satisfies ExportedHandler<Env>;
