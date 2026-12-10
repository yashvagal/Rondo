// Reading GIPHY search results. GIPHY wants searches and media loads to come from the browser, so this runs
// client side with the key the room hands to people who are let in.

export interface GifPick {
  id: string;
  title: string;
  thumb: { url: string; w: number; h: number };
  send: { url: string; w: number; h: number };
}

type Rendition = { url?: unknown; webp?: unknown; width?: unknown; height?: unknown } | undefined;

function pick(r: Rendition): { url: string; w: number; h: number } | null {
  if (!r) return null;
  const url = typeof r.webp === "string" && r.webp ? r.webp : typeof r.url === "string" ? r.url : "";
  const w = Number(r.width);
  const h = Number(r.height);
  if (!url.startsWith("https://") || !(w > 0 && h > 0)) return null;
  return { url, w, h };
}

export function parseGiphy(json: unknown): GifPick[] {
  const data = (json as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];
  const out: GifPick[] = [];
  for (const d of data) {
    const images = (d as { images?: Record<string, Rendition> })?.images;
    if (!images) continue;
    const thumb = pick(images.fixed_width_downsampled) ?? pick(images.fixed_width);
    const send = pick(images.fixed_height) ?? pick(images.downsized);
    if (!thumb || !send) continue;
    const id = String((d as { id?: unknown }).id ?? "");
    const title = String((d as { title?: unknown }).title ?? "").trim() || "GIF";
    out.push({ id, title, thumb, send });
  }
  return out;
}

export function giphyUrl(key: string, q: string, limit = 24): string {
  const p = new URLSearchParams({ api_key: key, limit: String(limit), rating: "pg" });
  const term = q.trim().slice(0, 50);
  if (term) {
    p.set("q", term);
    p.set("lang", "en");
    return `https://api.giphy.com/v1/gifs/search?${p}`;
  }
  return `https://api.giphy.com/v1/gifs/trending?${p}`;
}
