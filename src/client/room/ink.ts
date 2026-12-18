// Drawing on a shared screen, browser side: where the picture sits inside its box, how strokes are drawn,
// shrinking long lines to fit one message, and finding the stroke under the eraser.
import type { Stroke } from "../../shared/ink";

export type { Stroke, InkTool } from "../../shared/ink";
export { INK_COLORS } from "../../shared/ink";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// A shared screen is shown whole (object-fit: contain), so it can have bars on two sides. Strokes are
// placed relative to the picture itself, not the box.
export function contentRect(boxW: number, boxH: number, videoW: number, videoH: number): Rect {
  if (!videoW || !videoH) return { x: 0, y: 0, w: boxW, h: boxH };
  const scale = Math.min(boxW / videoW, boxH / videoH);
  const w = videoW * scale;
  const h = videoH * scale;
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
}

// Ramer-Douglas-Peucker, loosened until the line fits in `maxPoints` (one socket message stays small).
export function simplify(pts: number[], maxPoints: number): number[] {
  if (pts.length <= 4) return pts;
  let tolerance = 0.0008;
  let out = rdp(pts, tolerance);
  while (out.length / 2 > maxPoints) {
    tolerance *= 1.6;
    out = rdp(pts, tolerance);
  }
  return out;
}

function rdp(pts: number[], eps: number): number[] {
  const n = pts.length / 2;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let far = -1;
    let farD = eps;
    for (let i = a + 1; i < b; i++) {
      const d = segDist(pts[i * 2], pts[i * 2 + 1], pts[a * 2], pts[a * 2 + 1], pts[b * 2], pts[b * 2 + 1]);
      if (d > farD) {
        far = i;
        farD = d;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i * 2], pts[i * 2 + 1]);
  return out;
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// Line widths and text size grow with the picture, so a stroke looks the same on a phone and a big screen.
const unit = (r: Rect) => Math.max(r.w, r.h) / 1000;
export const textSize = (r: Rect) => Math.max(14, 22 * unit(r));

// Is the point (in pixels inside the box) on this stroke? Boxes count only along their edges.
export function hitStroke(s: Pick<Stroke, "tool" | "pts" | "text">, px: number, py: number, r: Rect, slop: number): boolean {
  const X = (i: number) => r.x + s.pts[i] * r.w;
  const Y = (i: number) => r.y + s.pts[i + 1] * r.h;
  if (s.tool === "text") {
    const size = textSize(r);
    const w = (s.text?.length ?? 1) * size * 0.55;
    return px >= X(0) - slop && px <= X(0) + w + slop && py >= Y(0) - size - slop && py <= Y(0) + slop;
  }
  if (s.tool === "box") {
    const [x1, y1, x2, y2] = [X(0), Y(0), X(2), Y(2)];
    const edges = [
      [x1, y1, x2, y1],
      [x2, y1, x2, y2],
      [x2, y2, x1, y2],
      [x1, y2, x1, y1],
    ];
    return edges.some(([a, b, c, d]) => segDist(px, py, a, b, c, d) <= slop);
  }
  if (s.pts.length === 2) return Math.hypot(px - X(0), py - Y(0)) <= slop;
  for (let i = 0; i + 3 < s.pts.length; i += 2) {
    if (segDist(px, py, X(i), Y(i), X(i + 2), Y(i + 2)) <= slop + (s.tool === "highlighter" ? 8 * unit(r) : 0)) return true;
  }
  return false;
}

export function drawStroke(ctx: CanvasRenderingContext2D, s: Pick<Stroke, "tool" | "pts" | "color" | "text">, r: Rect) {
  const u = unit(r);
  const X = (i: number) => r.x + s.pts[i] * r.w;
  const Y = (i: number) => r.y + s.pts[i + 1] * r.h;
  ctx.save();
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // A thin dark edge keeps light colours readable on white pages and dark ones on dark pages.
  ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
  ctx.shadowBlur = 2;
  if (s.tool === "text") {
    ctx.font = `600 ${textSize(r)}px Sora, system-ui, sans-serif`;
    ctx.textBaseline = "alphabetic";
    ctx.lineWidth = Math.max(3, 4 * u);
    ctx.strokeStyle = "rgba(20, 16, 28, 0.85)";
    ctx.shadowBlur = 0;
    ctx.strokeText(s.text ?? "", X(0), Y(0));
    ctx.fillText(s.text ?? "", X(0), Y(0));
  } else if (s.tool === "box") {
    ctx.lineWidth = Math.max(2, 3 * u);
    ctx.strokeRect(X(0), Y(0), X(2) - X(0), Y(2) - Y(0));
  } else if (s.tool === "arrow") {
    const [x1, y1, x2, y2] = [X(0), Y(0), X(2), Y(2)];
    const head = Math.max(10, 16 * u);
    const a = Math.atan2(y2 - y1, x2 - x1);
    ctx.lineWidth = Math.max(2, 3 * u);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2 - Math.cos(a) * head * 0.6, y2 - Math.sin(a) * head * 0.6);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - head * Math.cos(a - 0.45), y2 - head * Math.sin(a - 0.45));
    ctx.lineTo(x2 - head * Math.cos(a + 0.45), y2 - head * Math.sin(a + 0.45));
    ctx.closePath();
    ctx.fill();
  } else {
    const highlighter = s.tool === "highlighter";
    ctx.lineWidth = highlighter ? Math.max(10, 16 * u) : Math.max(2, 3 * u);
    if (highlighter) {
      ctx.globalAlpha = 0.35;
      ctx.lineCap = "butt";
      ctx.shadowBlur = 0;
    }
    ctx.beginPath();
    ctx.moveTo(X(0), Y(0));
    if (s.pts.length === 2) ctx.lineTo(X(0) + 0.1, Y(0));
    // Smooth through the midpoints so freehand lines don't look jagged.
    for (let i = 2; i + 1 < s.pts.length - 2; i += 2) {
      const mx = (X(i) + X(i + 2)) / 2;
      const my = (Y(i) + Y(i + 2)) / 2;
      ctx.quadraticCurveTo(X(i), Y(i), mx, my);
    }
    if (s.pts.length > 2) ctx.lineTo(X(s.pts.length - 2), Y(s.pts.length - 2));
    ctx.stroke();
  }
  ctx.restore();
}

// Where a stroke ends, for the name tag of whoever drew it.
export function strokeEnd(s: Pick<Stroke, "pts">, r: Rect) {
  const i = s.pts.length - 2;
  return { x: r.x + s.pts[i] * r.w, y: r.y + s.pts[i + 1] * r.h };
}
