// Drawing on a shared screen. Strokes use 0-1 coordinates over the shared picture, so they line up on every
// screen size. The room keeps them for one share and drops them when a different share starts.

export const INK_TOOLS = ["pen", "highlighter", "arrow", "box", "text"] as const;
export type InkTool = (typeof INK_TOOLS)[number];
export const INK_COLORS = ["#e6ad45", "#e5484d", "#4cc38a", "#5b9cf5", "#ffffff", "#1d1924"] as const;

export interface Stroke {
  id: string;
  pid: string;
  name: string;
  tool: InkTool;
  color: string;
  pts: number[];
  text?: string;
}

export const MAX_STROKES = 400;
const MAX_COORDS = 600;

const coord = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.min(1, Math.max(0, v)) * 10_000) / 10_000 : null);

export function cleanStroke(raw: unknown, who: { pid: string; name: string }): Stroke | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" && /^[A-Za-z0-9_-]{4,24}$/.test(r.id) ? r.id : null;
  const tool = INK_TOOLS.find((t) => t === r.tool);
  const color = INK_COLORS.find((c) => c === r.color);
  if (!id || !tool || !color || !Array.isArray(r.pts)) return null;
  if (r.pts.length % 2 !== 0 || r.pts.length > MAX_COORDS) return null;
  const pts: number[] = [];
  for (const v of r.pts) {
    const c = coord(v);
    if (c === null) return null;
    pts.push(c);
  }
  const need = tool === "arrow" || tool === "box" ? 4 : 2;
  if (pts.length < need || ((tool === "arrow" || tool === "box") && pts.length !== 4)) return null;
  const stroke: Stroke = { id, pid: who.pid, name: who.name, tool, color, pts };
  if (tool === "text") {
    const text = typeof r.text === "string" ? r.text.trim().slice(0, 200) : "";
    if (!text || pts.length !== 2) return null;
    stroke.text = text;
  }
  return stroke;
}

export function cleanLaser(raw: Record<string, unknown>): { x: number; y: number; color: string } | null {
  const x = coord(raw.x);
  const y = coord(raw.y);
  const color = INK_COLORS.find((c) => c === raw.color);
  return x === null || y === null || !color ? null : { x, y, color };
}

// The person sharing and hosts can always draw; everyone else once the sharer allows it.
export function mayDraw(me: { pid: string; role: string }, sharerPid: string, open: boolean) {
  return me.role === "host" || me.pid === sharerPid || open;
}

// People remove their own strokes; the sharer and hosts can remove any.
export function mayRemove(stroke: Stroke, me: { pid: string; role: string }, sharerPid: string) {
  return stroke.pid === me.pid || me.role === "host" || me.pid === sharerPid;
}
