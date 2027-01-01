export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const headers = new Headers(init?.headers);
  let body = init?.body;
  if (init?.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(init.json);
  }
  const res = await fetch(path, { ...init, headers, body, credentials: "same-origin", redirect: "manual" });
  if (res.type === "opaqueredirect" || res.status === 0) throw new ApiError(401, "sign_in", "Your sign-in expired. Reload the page to sign in again.");
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const d = (data || {}) as { error?: string; message?: string };
    throw new ApiError(res.status, d.error || "error", d.message || "Something went wrong. Try again.");
  }
  return data as T;
}

export interface Seat {
  code: string;
  token: string; // the token used for the room socket (host or guest)
  pid: string;
  name: string;
  host: boolean;
  title: string;
  memberToken?: string; // set once a guest is let in
}

const KEY = (code: string) => `rondo-seat-${code}`;

export function saveSeat(seat: Seat) {
  try {
    sessionStorage.setItem(KEY(seat.code), JSON.stringify(seat));
  } catch {}
}

export function loadSeat(code: string): Seat | null {
  try {
    const raw = sessionStorage.getItem(KEY(code));
    return raw ? (JSON.parse(raw) as Seat) : null;
  } catch {
    return null;
  }
}

export function clearSeat(code: string) {
  try {
    sessionStorage.removeItem(KEY(code));
  } catch {}
}

export function pref<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(`rondo-${key}`);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

export function setPref(key: string, value: unknown) {
  try {
    localStorage.setItem(`rondo-${key}`, JSON.stringify(value));
  } catch {}
}

export function roomLink(code: string) {
  return `${location.origin}/r/${code}`;
}

const PALETTE = ["#e6ad45", "#e58f6f", "#8fc7a8", "#9bb7e8", "#d4a5e0", "#f0d27a", "#86cfd6", "#f2a3b5"];
export function avatarColor(seed: string) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

// First letters of the first and last words that start with a letter or digit, so "Yash (host)" is "YH", not "Y(".
export function initials(name: string) {
  const parts = name
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+/u, ""))
    .filter(Boolean);
  if (parts.length === 0) return "?";
  const first = (w: string) => [...w][0];
  return (first(parts[0]) + (parts.length > 1 ? first(parts[parts.length - 1]) : "")).toUpperCase();
}
