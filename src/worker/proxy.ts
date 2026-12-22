// Media signaling proxy for partytracks. The browser talks to /pt/*, never to Cloudflare Realtime
// directly, so the app secret stays here. Only people who are actually in a call (host or let-in member
// tokens) get through, each Realtime session is locked to the browser that created it, only the
// Realtime session endpoints are forwarded, and the usage cap can refuse new sessions.

import type { Env } from "./env";
import { hmac, verifyToken } from "./tokens";
import { currentCap } from "./usage";

const PREFIX = "/pt";
const REALTIME = "https://rtc.live.cloudflare.com/v1";
const SESSION_PATH = /^\/pt\/sessions\/([A-Za-z0-9_-]{8,80})(\/(?:tracks\/new|tracks\/close|tracks\/update|renegotiate))?$/;

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

const json = (status: number, body: unknown) => Response.json(body, { status });

export async function mediaProxy(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const tok = await verifyToken(env.TOKEN_SECRET, request.headers.get("X-Rondo-Token"));
  if (!tok || tok.use || (tok.role !== "host" && tok.role !== "member")) return json(401, { error: "not_in_call" });

  const cap = await currentCap(env);
  if (cap === "halt") return json(503, { error: "usage_cap" });

  if (url.pathname === `${PREFIX}/generate-ice-servers`) {
    if (env.TURN_KEY_ID && env.TURN_KEY_SECRET) {
      const res = await fetch(`${REALTIME}/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
        method: "POST",
        headers: { Authorization: `Bearer ${env.TURN_KEY_SECRET}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: 6 * 3600 }),
      });
      return new Response(res.body, { status: res.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
    }
    return Response.json({ iceServers: [{ urls: ["stun:stun.cloudflare.com:3478"] }] });
  }

  const headers = new Headers({ Authorization: `Bearer ${env.REALTIME_APP_SECRET}` });
  const ct = request.headers.get("Content-Type");
  if (ct) headers.set("Content-Type", ct);
  const init: RequestInit = { method: request.method, headers };
  if (request.method !== "GET" && request.method !== "HEAD") {
    const body = await request.arrayBuffer();
    if (body.byteLength > 256 * 1024) return json(413, { error: "too_large" });
    if (body.byteLength > 0) init.body = body;
  }

  if (url.pathname === `${PREFIX}/sessions/new` && request.method === "POST") {
    // Only someone connected to the room right now (not removed, call not ended) gets a new session.
    const allowed = await env.ROOM.get(env.ROOM.idFromName(tok.r))
      .fetch(`https://room/allowed?pid=${encodeURIComponent(tok.p)}`)
      .then((r) => r.json<{ ok: boolean }>())
      .catch(() => ({ ok: false }));
    if (!allowed.ok) return json(403, { error: "not_in_call" });
    const res = await fetch(`${REALTIME}/apps/${env.REALTIME_APP_ID}/sessions/new${url.search}`, init);
    const text = await res.text();
    const out = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
    try {
      const { sessionId } = JSON.parse(text) as { sessionId?: string };
      if (sessionId) {
        const sig = await hmac(env.TOKEN_SECRET, `rt-session:${sessionId}:${tok.p}`);
        out.append("Set-Cookie", `rt-${sessionId}=${sig}; HttpOnly; Secure; SameSite=Strict; Path=${PREFIX}; Max-Age=43200`);
      }
    } catch {}
    return new Response(text, { status: res.status, headers: out });
  }

  const m = SESSION_PATH.exec(url.pathname);
  if (!m) return json(404, { error: "not_found" });
  const sessionId = m[1];
  const cookie = readCookie(request.headers.get("Cookie"), `rt-${sessionId}`);
  const expected = await hmac(env.TOKEN_SECRET, `rt-session:${sessionId}:${tok.p}`);
  if (!cookie || cookie !== expected) return json(401, { error: "session_not_yours" });

  const endpoint = m[2] ?? "/session";
  const res = await realtimeFetch(`${REALTIME}/apps/${env.REALTIME_APP_ID}/sessions/${sessionId}${m[2] ?? ""}${url.search}`, init, endpoint);
  if (!res) return json(502, { error: "realtime_unreachable" });
  if (res.status >= 500) console.warn("realtime upstream error", res.status, endpoint);
  return new Response(res.body, { status: res.status, headers: { "Content-Type": res.headers.get("Content-Type") || "application/json", "Cache-Control": "no-store" } });
}

// One retry when the request to Cloudflare Realtime fails outright (no response at all), so a brief network
// blip doesn't cost someone their camera or mic. A real answer, even an error, is passed on as is, and 5xx
// answers are logged so the next one shows whose side it was on. Logs name only the endpoint, never a person.
async function realtimeFetch(target: string, init: RequestInit, endpoint: string): Promise<Response | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await fetch(target, init);
    } catch (e) {
      console.warn("realtime fetch failed", endpoint, attempt, e instanceof Error ? e.message : "error");
      if (attempt === 0) await new Promise((r) => setTimeout(r, 250));
    }
  }
  return null;
}
