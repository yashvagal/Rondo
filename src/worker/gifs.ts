// GIF search in call chat, through GIPHY. GIPHY's rules say searches and media loads happen in the browser
// (no proxying, no re-hosting), so the server only stores the key, hands it to people who are let into a
// call, and checks that a GIF posted to chat points at GIPHY's own media hosts.
import type { Env } from "./env";

const KEY = "giphy_key";

export interface ChatGif {
  url: string;
  w: number;
  h: number;
  title: string;
}

export function cleanGiphyKey(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const k = v.trim();
  return /^[A-Za-z0-9]{20,64}$/.test(k) ? k : null;
}

export async function saveGiphyKey(env: Env, key: string | null): Promise<void> {
  if (!key) {
    await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(KEY).run();
    return;
  }
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(KEY, key, Date.now())
    .run();
}

let cache: { at: number; key: string | null } | null = null;

export async function loadGiphyKey(env: Env): Promise<string | null> {
  if (cache && Date.now() - cache.at < 60_000) return cache.key;
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(KEY).first<{ value: string }>();
  const key = cleanGiphyKey(row?.value);
  cache = { at: Date.now(), key };
  return key;
}

export function forgetGiphyKey(): void {
  cache = null;
}

const GIPHY_MEDIA = /^(media[0-9]?|i)\.giphy\.com$/;

// Only https links on GIPHY's media hosts, ending in a GIF or WebP file, are posted.
export function cleanGif(v: unknown): ChatGif | null {
  if (!v || typeof v !== "object") return null;
  const g = v as Record<string, unknown>;
  if (typeof g.url !== "string" || g.url.length > 600) return null;
  let u: URL;
  try {
    u = new URL(g.url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port || !GIPHY_MEDIA.test(u.hostname)) return null;
  if (!/^\/media\/[A-Za-z0-9._/-]+\.(gif|webp)$/.test(u.pathname)) return null;
  const w = Math.round(Number(g.w));
  const h = Math.round(Number(g.h));
  if (!(w >= 1 && w <= 1000 && h >= 1 && h <= 1000)) return null;
  const title = typeof g.title === "string" ? g.title.replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, 120) : "";
  return { url: u.toString(), w, h, title: title || "GIF" };
}
