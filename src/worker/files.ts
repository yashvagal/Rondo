// Files shared in a call's chat. Anyone let into the call (host or member token, checked against the room)
// can upload one file at a time; it goes to the private R2 bucket under files/<room>/<id>. Links are signed
// and expire, the server picks the content type from the extension (never the browser's claim), only
// images, video and audio open inline, and everything else downloads. Files count toward the same storage
// cap as recordings and are deleted with them after REC_RETENTION_DAYS.

import type { Env } from "./env";
import { num } from "./env";
import { hmac, randomId } from "./tokens";

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const ROOM_DAY_BYTES = 300 * 1024 * 1024;
export const ROOM_DAY_FILES = 60;
const LINK_TTL_S = 24 * 3600;

// Extension -> content type. Anything not listed (html, svg, scripts, programs) is refused, so a shared file
// can never run as a page on rondo.studiko.app.
const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
  md: "text/plain",
  rtf: "application/rtf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  key: "application/vnd.apple.keynote",
  pages: "application/vnd.apple.pages",
  numbers: "application/vnd.apple.numbers",
  zip: "application/zip",
};

// Shown in the browser instead of downloaded: formats browsers render as media, never as a document.
const INLINE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "video/mp4", "video/webm", "audio/mpeg", "audio/mp4", "audio/wav", "audio/ogg"]);

export function cleanFileName(raw: string | null): string | null {
  if (!raw) return null;
  let name: string;
  try {
    name = decodeURIComponent(raw);
  } catch {
    return null;
  }
  name = name
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .trim()
    .replace(/^\.+/, "");
  if (!name) return null;
  if (name.length > 120) {
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : "";
    name = name.slice(0, 120 - ext.length) + ext;
  }
  return name;
}

export function typeFor(name: string): string | null {
  const dot = name.lastIndexOf(".");
  if (dot < 1) return null;
  return TYPES[name.slice(dot + 1).toLowerCase()] ?? null;
}

export const isInline = (mime: string) => INLINE.has(mime);

export async function signFileLink(secret: string, code: string, id: string, nowS = Math.floor(Date.now() / 1000), ttl = LINK_TTL_S): Promise<string> {
  const e = nowS + ttl;
  const s = await hmac(secret, `f1.${code}.${id}.${e}`);
  return `/api/files/${code}/${id}?e=${e}&s=${s}`;
}

export async function fileLinkOk(secret: string, code: string, id: string, e: string | null, s: string | null, nowS = Math.floor(Date.now() / 1000)): Promise<boolean> {
  const exp = Number(e);
  if (!s || !Number.isInteger(exp) || exp < nowS || exp > nowS + LINK_TTL_S + 60) return false;
  const want = await hmac(secret, `f1.${code}.${id}.${exp}`);
  if (want.length !== s.length) return false;
  let d = 0;
  for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ s.charCodeAt(i);
  return d === 0;
}

// Recordings and chat files share one storage cap (R2's free 10 GB, with room to spare).
export async function storageUsed(env: Env, now = Date.now()): Promise<number> {
  const r = await env.DB.prepare(
    "SELECT (SELECT COALESCE(SUM(bytes), 0) FROM recordings WHERE expires_at > ?1) + (SELECT COALESCE(SUM(bytes), 0) FROM chat_files WHERE expires_at > ?1) AS b",
  )
    .bind(now)
    .first<{ b: number }>();
  return r?.b ?? 0;
}

export const storageCap = (env: Env) => num(env.REC_MAX_GB, 8) * 1e9;

export interface FileRow {
  id: string;
  room_code: string;
  name: string;
  mime: string;
  bytes: number;
  uploader_name: string;
  created_at: number;
  expires_at: number;
}

export type UploadCheck = { ok: true; name: string; mime: string } | { ok: false; status: number; error: string; message: string };

export async function checkUpload(env: Env, code: string, rawName: string | null, len: number, now = Date.now()): Promise<UploadCheck> {
  const name = cleanFileName(rawName);
  if (!name) return { ok: false, status: 400, error: "bad_name", message: "That file needs a name." };
  const mime = typeFor(name);
  if (!mime) return { ok: false, status: 415, error: "file_type", message: "That kind of file can't be shared here. Pictures, video, audio, PDFs, Office files, text and zip files work." };
  if (!len) return { ok: false, status: 411, error: "no_length", message: "Couldn't read that file." };
  if (len > MAX_FILE_BYTES) return { ok: false, status: 413, error: "too_large", message: "Files can be up to 25 MB." };
  const day = await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS b FROM chat_files WHERE room_code = ? AND created_at > ?")
    .bind(code, now - 86400_000)
    .first<{ n: number; b: number }>();
  if ((day?.n ?? 0) >= ROOM_DAY_FILES || (day?.b ?? 0) + len > ROOM_DAY_BYTES) {
    return { ok: false, status: 429, error: "room_limit", message: "This meeting has shared its limit of files for today (60 files or 300 MB)." };
  }
  if ((await storageUsed(env, now)) + len > storageCap(env)) {
    return { ok: false, status: 507, error: "storage_full", message: "Storage is full. Older recordings and files are removed after 30 days." };
  }
  return { ok: true, name, mime };
}

export async function saveFile(env: Env, code: string, name: string, mime: string, body: ArrayBuffer, uploader: string, now = Date.now()): Promise<FileRow> {
  const id = randomId(16);
  const row: FileRow = {
    id,
    room_code: code,
    name,
    mime,
    bytes: body.byteLength,
    uploader_name: uploader.slice(0, 60),
    created_at: now,
    expires_at: now + num(env.REC_RETENTION_DAYS, 30) * 86400_000,
  };
  await env.REC.put(`files/${code}/${id}`, body, { httpMetadata: { contentType: mime } });
  await env.DB.prepare("INSERT INTO chat_files (id, room_code, name, mime, bytes, uploader_name, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(row.id, row.room_code, row.name, row.mime, row.bytes, row.uploader_name, row.created_at, row.expires_at)
    .run();
  return row;
}

export function contentDisposition(name: string, inline: boolean): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export async function serveFile(env: Env, row: FileRow): Promise<Response> {
  const obj = await env.REC.get(`files/${row.room_code}/${row.id}`);
  if (!obj) return new Response("gone", { status: 404 });
  const inline = isInline(row.mime);
  return new Response(obj.body, {
    headers: {
      "Content-Type": row.mime,
      "Content-Length": String(row.bytes),
      "Content-Disposition": contentDisposition(row.name, inline),
      "Cache-Control": "private, max-age=3600",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  });
}

export async function deleteFile(env: Env, row: Pick<FileRow, "id" | "room_code">): Promise<void> {
  await env.REC.delete(`files/${row.room_code}/${row.id}`);
  await env.DB.prepare("DELETE FROM chat_files WHERE id = ?").bind(row.id).run();
}

export async function expireFiles(env: Env, now = Date.now()): Promise<void> {
  const old = await env.DB.prepare("SELECT id, room_code FROM chat_files WHERE expires_at < ? LIMIT 100").bind(now).all<{ id: string; room_code: string }>();
  for (const r of old.results) await deleteFile(env, r);
}
