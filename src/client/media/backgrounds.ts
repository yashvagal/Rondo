import { BehaviorSubject } from "rxjs";
import nightingaleSvg from "./brand/nightingale.svg";
import studikoSvg from "./brand/studiko.svg";

// Virtual backgrounds. Company backgrounds (Nightingale, Studiko) are SVG files in media/brand, bundled into /assets/; photos
// of places load straight from Unsplash's image CDN (Unsplash License, and hotlinking is what Unsplash asks
// for; see THIRD_PARTY_NOTICES.md): the picker's small previews and the chosen photo come from there, so the
// browser showing the picker contacts Unsplash and nothing goes through Rondo; the presets are drawn in code; a person's own picture is shrunk in the browser and kept only in that browser's
// storage. Nothing here is uploaded.

export const BG_W = 1280;
export const BG_H = 720;
const CUSTOM_KEY = "rondo-bgCustom";

export interface Preset {
  id: string;
  name: string;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
}

// "none", "blur", a preset id, or "custom".
export type BgChoice = string;

function wash(ctx: CanvasRenderingContext2D, w: number, h: number, stops: [number, string][], vertical = true) {
  const g = vertical ? ctx.createLinearGradient(0, 0, 0, h) : ctx.createLinearGradient(0, 0, w, h);
  for (const [at, c] of stops) g.addColorStop(at, c);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function glow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

export const PRESETS: Preset[] = [
  {
    id: "rings",
    name: "Brass rings",
    draw(ctx, w, h) {
      wash(ctx, w, h, [[0, "#3a3140"], [1, "#241e29"]]);
      glow(ctx, w * 0.78, h * 0.3, h * 0.7, "rgba(230,173,69,0.18)");
      ctx.lineWidth = h * 0.012;
      for (let i = 0; i < 5; i++) {
        ctx.strokeStyle = `rgba(230,173,69,${0.5 - i * 0.08})`;
        ctx.beginPath();
        ctx.arc(w * 0.8, h * 0.32, h * (0.1 + i * 0.09), 0, Math.PI * 2);
        ctx.stroke();
      }
    },
  },
  {
    id: "dusk",
    name: "Dusk",
    draw(ctx, w, h) {
      wash(ctx, w, h, [[0, "#2b2a4c"], [0.55, "#c77d5b"], [0.62, "#e9b27a"], [1, "#3b2b36"]]);
      glow(ctx, w * 0.3, h * 0.6, h * 0.25, "rgba(255,226,170,0.55)");
      ctx.fillStyle = "#2a2130";
      ctx.beginPath();
      ctx.moveTo(0, h * 0.72);
      for (let x = 0; x <= w; x += w / 8) ctx.lineTo(x, h * (0.66 + 0.06 * Math.sin(x / w * 7)));
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.fill();
    },
  },
  {
    id: "studio",
    name: "Studio wall",
    draw(ctx, w, h) {
      wash(ctx, w, h, [[0, "#d9d4cc"], [0.78, "#c9c2b8"], [0.78, "#8e8276"], [1, "#7a6f64"]]);
      glow(ctx, w * 0.5, h * 0.35, w * 0.55, "rgba(255,250,240,0.45)");
      ctx.fillStyle = "rgba(60,50,45,0.08)";
      for (let x = w * 0.08; x < w; x += w * 0.14) ctx.fillRect(x, 0, w * 0.004, h * 0.78);
    },
  },
  {
    id: "paper",
    name: "Paper",
    draw(ctx, w, h) {
      wash(ctx, w, h, [[0, "#f6f1e7"], [1, "#ece4d4"]]);
      ctx.strokeStyle = "rgba(120,100,70,0.12)";
      ctx.lineWidth = 1;
      const step = h / 18;
      for (let x = step; x < w; x += step) (ctx.beginPath(), ctx.moveTo(x, 0), ctx.lineTo(x, h), ctx.stroke());
      for (let y = step; y < h; y += step) (ctx.beginPath(), ctx.moveTo(0, y), ctx.lineTo(w, y), ctx.stroke());
    },
  },
  {
    id: "night",
    name: "Night",
    draw(ctx, w, h) {
      wash(ctx, w, h, [[0, "#131a33"], [1, "#2a1f3d"]], false);
      let seed = 7;
      const rnd = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      };
      for (let i = 0; i < 140; i++) {
        ctx.fillStyle = `rgba(255,255,240,${0.2 + rnd() * 0.6})`;
        ctx.beginPath();
        ctx.arc(rnd() * w, rnd() * h, 0.6 + rnd() * 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      glow(ctx, w * 0.82, h * 0.22, h * 0.16, "rgba(240,230,200,0.5)");
    },
  },
  {
    id: "garden",
    name: "Garden",
    draw(ctx, w, h) {
      wash(ctx, w, h, [[0, "#dfe8d6"], [1, "#9fb894"]]);
      const blobs: [number, number, number, string][] = [
        [0.12, 0.2, 0.28, "rgba(74,110,72,0.45)"],
        [0.9, 0.15, 0.32, "rgba(58,96,70,0.5)"],
        [0.75, 0.85, 0.3, "rgba(94,132,80,0.45)"],
        [0.05, 0.9, 0.25, "rgba(64,100,64,0.5)"],
      ];
      for (const [x, y, r, c] of blobs) glow(ctx, w * x, h * y, h * r * 1.6, c);
    },
  },
];

export interface Picture {
  id: string;
  name: string;
  group: "brand" | "place";
  unsplash?: string; // Unsplash photo id for places
}

export const PICTURES: Picture[] = [
  { id: "nightingale", name: "Nightingale", group: "brand" },
  { id: "studiko", name: "Studiko", group: "brand" },
  { id: "beach", name: "Beach", group: "place", unsplash: "1507525428034-b723cf961d3e" },
  { id: "lake", name: "Mountain lake", group: "place", unsplash: "1501785888041-af3ef285b470" },
  { id: "peaks", name: "Above the clouds", group: "place", unsplash: "1506905925346-21bda4d32df4" },
  { id: "forest", name: "Forest", group: "place", unsplash: "1441974231531-c6227db76b6e" },
  { id: "night-sky", name: "Night sky", group: "place", unsplash: "1519681393784-d120267933ba" },
  { id: "city", name: "City skyline", group: "place", unsplash: "1477959858617-67f85cf4f1df" },
  { id: "office", name: "Office", group: "place", unsplash: "1497366811353-6870744d04b2" },
  { id: "living-room", name: "Living room", group: "place", unsplash: "1505691938895-1758d7feb511" },
  { id: "lounge", name: "Lounge", group: "place", unsplash: "1524758631624-e2822e304c36" },
  { id: "cafe", name: "Cafe", group: "place", unsplash: "1501339847302-ac426a4a7cbb" },
  { id: "library", name: "Library", group: "place", unsplash: "1507842217343-583bb7270b66" },
];

// Company pictures are bundled so they're served from /assets/, which guests can load too.
const BRAND_SVG: Record<string, string> = { nightingale: nightingaleSvg, studiko: studikoSvg };

const unsplash = (photo: string, w: number, h: number) => `https://images.unsplash.com/photo-${photo}?w=${w}&h=${h}&fit=crop&q=78&fm=jpg`;

export function pictureUrl(id: string): string {
  const p = PICTURES.find((x) => x.id === id);
  if (!p) return "";
  return p.unsplash ? unsplash(p.unsplash, 1280, 720) : (BRAND_SVG[p.id] ?? "");
}

export function pictureThumb(id: string): string {
  const p = PICTURES.find((x) => x.id === id);
  if (!p) return "";
  return p.unsplash ? unsplash(p.unsplash, 192, 108) : (BRAND_SVG[p.id] ?? "");
}

// The company this room belongs to, which decides the one company background on offer: undefined until
// known, null if none, else the brand. Set by the join screen for hosts and guests alike.
export type Brand = "nightingale" | "studiko";
export const BRANDS: string[] = ["nightingale", "studiko"];
export const roomBrand$ = new BehaviorSubject<Brand | null | undefined>(undefined);

export function brandAllowed(choice: BgChoice, brand: Brand | null | undefined): boolean {
  return !BRANDS.includes(choice) || brand === undefined || choice === brand;
}



export function isBgChoice(v: unknown): v is BgChoice {
  return typeof v === "string" && (v === "none" || v === "blur" || v === "custom" || PRESETS.some((p) => p.id === v) || PICTURES.some((p) => p.id === v));
}

// Where to draw a src image so it covers dst with no bars (centered crop).
export function coverRect(sw: number, sh: number, dw: number, dh: number) {
  if (!sw || !sh) return { x: 0, y: 0, w: dw, h: dh };
  const s = Math.max(dw / sw, dh / sh);
  const w = sw * s;
  const h = sh * s;
  return { x: (dw - w) / 2, y: (dh - h) / 2, w, h };
}

const cache = new Map<string, HTMLCanvasElement>();

function paint(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, w = BG_W, h = BG_H) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!, w, h);
  return c;
}

export function presetThumb(id: string): string {
  const p = PRESETS.find((x) => x.id === id);
  return p ? paint(p.draw, 160, 90).toDataURL("image/png") : "";
}

// The picture to put behind the person, or null for none/blur or a missing custom picture.
export function bgImage(choice: BgChoice): HTMLCanvasElement | null {
  if (choice === "none" || choice === "blur") return null;
  const hit = cache.get(choice);
  if (hit) return hit;
  const p = PRESETS.find((x) => x.id === choice);
  if (p) {
    const c = paint(p.draw);
    cache.set(choice, c);
    return c;
  }
  return null;
}

export function customUrl(): string | null {
  try {
    return localStorage.getItem(CUSTOM_KEY);
  } catch {
    return null;
  }
}

// Fetch and decode a picture background into the cache. Until it is ready the camera shows blurred.
export async function loadPicture(id: string): Promise<boolean> {
  if (cache.has(id)) return true;
  if (!PICTURES.some((p) => p.id === id)) return false;
  const img = new Image();
  img.crossOrigin = "anonymous"; // Unsplash sends CORS headers; without this the canvas would be tainted
  img.src = pictureUrl(id);
  try {
    await img.decode();
  } catch {
    return false;
  }
  cache.set(id, paint((ctx, w, h) => {
    const r = coverRect(img.naturalWidth, img.naturalHeight, w, h);
    ctx.drawImage(img, r.x, r.y, r.w, r.h);
  }));
  return true;
}

// Load the saved custom picture into the cache (async because images decode later).
export async function loadCustom(): Promise<boolean> {
  const url = customUrl();
  if (!url) return false;
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    return false;
  }
  cache.set("custom", paint((ctx, w, h) => {
    const r = coverRect(img.naturalWidth, img.naturalHeight, w, h);
    ctx.drawImage(img, r.x, r.y, r.w, r.h);
  }));
  return true;
}

// Shrink a picked file to 1280x720 JPEG and keep it in this browser. Returns false if it isn't an image.
// If storage is full the picture still works until the page closes.
export async function setCustom(file: File): Promise<{ ok: boolean; kept: boolean; url?: string }> {
  if (!file.type.startsWith("image/") || file.size > 25 * 1024 * 1024) return { ok: false, kept: false };
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    return { ok: false, kept: false };
  }
  const c = paint((ctx, w, h) => {
    const r = coverRect(bmp.width, bmp.height, w, h);
    ctx.drawImage(bmp, r.x, r.y, r.w, r.h);
  });
  bmp.close();
  cache.set("custom", c);
  const url = c.toDataURL("image/jpeg", 0.82);
  let kept = false;
  try {
    localStorage.setItem(CUSTOM_KEY, url);
    kept = true;
  } catch {}
  return { ok: true, kept, url };
}

export function clearCustom() {
  cache.delete("custom");
  try {
    localStorage.removeItem(CUSTOM_KEY);
  } catch {}
}
