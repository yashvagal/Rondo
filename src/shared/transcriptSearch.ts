// Search inside saved transcripts. Each transcript line is "[HH:MM:SS] Name: text" (see saveTranscript in
// src/worker/room.ts). A line matches when every word of the query is in it, ignoring case and accents.

export interface TranscriptHit {
  at: string; // HH:MM:SS (UTC), as saved
  name: string;
  text: string;
}

const LINE = /^\[(\d{2}:\d{2}:\d{2})\] ([^:]{1,80}): (.*)$/;

export function fold(s: string): string {
  return s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

export function queryWords(q: string): string[] {
  return fold(q)
    .split(/[^\p{L}\p{N}']+/u)
    .filter((w) => w.length > 0)
    .slice(0, 8);
}

export function searchTranscript(text: string, query: string, max = 5): { hits: TranscriptHit[]; total: number } {
  const words = queryWords(query);
  const hits: TranscriptHit[] = [];
  let total = 0;
  if (!words.length) return { hits, total };
  for (const raw of text.split("\n")) {
    const m = LINE.exec(raw);
    if (!m) continue;
    const hay = fold(`${m[2]} ${m[3]}`);
    if (!words.every((w) => hay.includes(w))) continue;
    total++;
    if (hits.length < max) hits.push({ at: m[1], name: m[2], text: m[3].length > 240 ? `${m[3].slice(0, 240)}...` : m[3] });
  }
  return { hits, total };
}
