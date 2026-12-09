// Signed tokens for room access. No database lookup needed to check them, so the media proxy and the
// room socket stay cheap. Roles: "host" (came through Cloudflare Access), "guest" (waiting in the lobby),
// "member" (a guest the host let in). Only host and member tokens can reach the media proxy.

export type Role = "host" | "guest" | "member";

export interface TokenPayload {
  r: string; // room code
  p: string; // participant id
  n: string; // display name
  role: Role;
  exp: number; // unix seconds
  e?: string; // host email, host tokens only
  rec?: string; // recording id, upload tokens only
  use?: "rec" | "adapter" | "tap"; // narrow tokens; plain tokens are for the room and media
}

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

const keyCache = new Map<string, Promise<CryptoKey>>();
function hmacKey(secret: string): Promise<CryptoKey> {
  let k = keyCache.get(secret);
  if (!k) {
    k = crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    keyCache.set(secret, k);
  }
  return k;
}

export async function hmac(secret: string, data: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(data));
  return b64url(new Uint8Array(sig));
}

export async function signToken(secret: string, payload: TokenPayload): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  return `${body}.${await hmac(secret, "t1." + body)}`;
}

export async function verifyToken(secret: string, token: string | null | undefined, nowS = Math.floor(Date.now() / 1000)): Promise<TokenPayload | null> {
  if (!token || token.length > 2048) return null;
  const dot = token.indexOf(".");
  if (dot < 1) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  let ok = false;
  try {
    ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), fromB64url(sig), enc.encode("t1." + body));
  } catch {
    return null;
  }
  if (!ok) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(fromB64url(body))) as TokenPayload;
    if (typeof p.exp !== "number" || p.exp < nowS) return null;
    if (!p.r || !p.p || !["host", "guest", "member"].includes(p.role)) return null;
    return p;
  } catch {
    return null;
  }
}

export function randomId(len = 16): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let s = "";
  for (const b of bytes) s += alphabet[b % alphabet.length];
  return s;
}

// Room codes look like "mxq-4tr-zp8": easy to read aloud, about 46 bits of randomness.
export function newRoomCode(): string {
  const id = randomId(9);
  return `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6, 9)}`;
}

export const ROOM_CODE_RE = /^(?:[a-z2-9]{3}-[a-z2-9]{3}-[a-z2-9]{3}|c-[a-z2-7]{12})$/;

// Calla rooms are derived from the booking uid so Calla needs no secret and no API call to make one.
// Same derivation lives in Calla's Rondo video adapter; keep them in sync.
export async function callaRoomCode(bookingUid: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode("rondo-calla:" + bookingUid)));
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
