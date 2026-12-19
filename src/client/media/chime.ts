// Small sounds made in code (no audio files to load): a two-note knock for hosts when someone is waiting,
// a soft tick for chat, and a short test tune for the speaker setting. They play through an <audio>
// element so they follow the speaker picked in settings.
import { applySpeaker } from "./speaker";

export type Chime = "knock" | "chat" | "test" | "timer";

const RATE = 24000;
const NOTES: Record<Chime, { freq: number; at: number; len: number; vol: number }[]> = {
  knock: [
    { freq: 659.25, at: 0, len: 0.38, vol: 0.22 },
    { freq: 880, at: 0.14, len: 0.5, vol: 0.22 },
  ],
  chat: [{ freq: 1046.5, at: 0, len: 0.2, vol: 0.12 }],
  timer: [
    { freq: 783.99, at: 0, len: 0.22, vol: 0.2 },
    { freq: 783.99, at: 0.3, len: 0.22, vol: 0.2 },
    { freq: 1046.5, at: 0.6, len: 0.55, vol: 0.22 },
  ],
  test: [
    { freq: 523.25, at: 0, len: 0.45, vol: 0.25 },
    { freq: 659.25, at: 0.18, len: 0.45, vol: 0.25 },
    { freq: 783.99, at: 0.36, len: 0.7, vol: 0.25 },
  ],
};

export function chimeSamples(kind: Chime): Float32Array {
  const notes = NOTES[kind];
  const total = Math.max(...notes.map((n) => n.at + n.len)) + 0.05;
  const out = new Float32Array(Math.ceil(total * RATE));
  for (const n of notes) {
    const start = Math.floor(n.at * RATE);
    const len = Math.floor(n.len * RATE);
    for (let i = 0; i < len && start + i < out.length; i++) {
      const t = i / RATE;
      // A quick fade in avoids a click; the exponential tail sounds like a struck bell.
      const env = Math.min(1, i / 120) * Math.exp((-5 * t) / n.len);
      out[start + i] += n.vol * env * (Math.sin(2 * Math.PI * n.freq * t) + 0.25 * Math.sin(4 * Math.PI * n.freq * t));
    }
  }
  return out;
}

export function wavBytes(samples: Float32Array, rate = RATE): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  return new Uint8Array(buf);
}

const urls = new Map<Chime, string>();
let lastAt = 0;

export function playChime(kind: Chime): void {
  if (typeof Audio === "undefined") return;
  // Several people knocking at once should not stack into a noise.
  const now = Date.now();
  if (kind !== "test" && now - lastAt < 1500) return;
  lastAt = now;
  let url = urls.get(kind);
  if (!url) {
    url = URL.createObjectURL(new Blob([wavBytes(chimeSamples(kind))], { type: "audio/wav" }));
    urls.set(kind, url);
  }
  const el = new Audio(url);
  applySpeaker(el);
  el.play().catch(() => undefined);
}
