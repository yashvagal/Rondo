// Drawing on a shared screen: a canvas over the screen on the stage and the tool bar beside it. Strokes go
// through the room so everyone sees them; the laser pointer is shown live and never kept.
import { Camera, Eraser, Highlighter, MousePointer2, MoveUpRight, PenLine, Pencil, Square, Trash2, Type, Undo2, X } from "lucide-react";
import { type PointerEvent as ReactPointerEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { INK_COLORS, type InkTool, type Rect, type Stroke, contentRect, drawStroke, hitStroke, simplify, strokeEnd, textSize } from "../room/ink";
import { type RoomSocket, laser$ } from "../room/useRoomSocket";
import "./ink.css";

// The whiteboard is a fixed 16:9 page so everyone's strokes land in the same place whatever their window size.
export const BOARD = { w: 1600, h: 900 };

type Tool = InkTool | "laser" | "eraser";

const TOOLS: { id: Tool; label: string; icon: ReactNode }[] = [
  { id: "pen", label: "Pen", icon: <Pencil size={18} /> },
  { id: "highlighter", label: "Highlighter", icon: <Highlighter size={18} /> },
  { id: "arrow", label: "Arrow", icon: <MoveUpRight size={18} /> },
  { id: "box", label: "Box", icon: <Square size={18} /> },
  { id: "text", label: "Text", icon: <Type size={18} /> },
  { id: "laser", label: "Laser pointer", icon: <MousePointer2 size={18} /> },
  { id: "eraser", label: "Eraser", icon: <Eraser size={18} /> },
];
const COLOR_NAMES: Record<string, string> = { "#e6ad45": "Brass", "#e5484d": "Red", "#4cc38a": "Green", "#5b9cf5": "Blue", "#ffffff": "White", "#1d1924": "Black" };
const TAG_MS = 4000;
const TRAIL_MS = 900;

const newId = () => {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(b, (x) => (x % 36).toString(36)).join("");
};

interface Draft {
  tool: InkTool;
  pts: number[];
}

export function InkLayer(props: {
  strokes: Stroke[];
  selfPid: string;
  canDraw: boolean;
  canModerate: boolean;
  send: RoomSocket["send"];
  title: string;
  board?: boolean; // the shared whiteboard instead of a shared screen
}) {
  const { strokes, selfPid, canDraw, canModerate, board } = props;
  // Every ink message names which surface it is for, so board and screen drawings never mix.
  const send = useCallback((m: Record<string, unknown>) => props.send(board ? { ...m, board: true } : m), [props.send, board]);
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<Tool | null>(null);
  const [color, setColor] = useState<string>(props.board ? "#1d1924" : INK_COLORS[0]);
  // White ink disappears on the white board.
  const palette = INK_COLORS.filter((c) => (props.board ? c !== "#ffffff" : true));
  const [textAt, setTextAt] = useState<{ px: number; py: number; x: number; y: number } | null>(null);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;
  const pending = useRef(new Map<string, Stroke>());
  const mine = useRef<string[]>([]);
  const draft = useRef<Draft | null>(null);
  const pressed = useRef(false);
  const erased = useRef(new Set<string>());
  const lasers = useRef(new Map<string, { name: string; color: string; trail: { x: number; y: number; at: number }[] }>());
  const seenAt = useRef(new Map<string, number>());
  const rect = useRef<Rect>({ x: 0, y: 0, w: 1, h: 1 });
  const frame = useRef(0);
  const lastLaser = useRef(0);
  const video = useRef<HTMLVideoElement | null>(null);

  // Drawing can be turned off for you while you're mid-stroke (the sharer closes it).
  useEffect(() => {
    if (!canDraw) setTool(null);
  }, [canDraw]);

  const paint = useRef<() => void>(() => undefined);
  const requestDraw = useCallback(() => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      paint.current();
    });
  }, []);

  paint.current = () => {
    const c = canvas.current;
    const w = wrap.current;
    if (!c || !w) return;
    const v = w.parentElement?.querySelector("video") ?? null;
    if (v !== video.current) {
      video.current?.removeEventListener("resize", requestDraw);
      v?.addEventListener("resize", requestDraw);
      v?.addEventListener("loadedmetadata", requestDraw, { once: true });
      video.current = v;
    }
    const W = w.clientWidth;
    const H = w.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    const r = board ? contentRect(W, H, BOARD.w, BOARD.h) : contentRect(W, H, v?.videoWidth ?? 0, v?.videoHeight ?? 0);
    rect.current = r;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const ids = new Set(strokesRef.current.map((s) => s.id));
    for (const s of strokesRef.current) drawStroke(ctx, s, r);
    for (const s of pending.current.values()) if (!ids.has(s.id)) drawStroke(ctx, s, r);
    if (draft.current) drawStroke(ctx, { ...draft.current, color, text: undefined }, r);

    const now = Date.now();
    ctx.font = "600 12px Sora, system-ui, sans-serif";
    for (const s of strokesRef.current) {
      const at = seenAt.current.get(s.id);
      if (s.pid === selfPid || !at || now - at > TAG_MS) continue;
      const end = strokeEnd(s, r);
      nameTag(ctx, s.name, s.tool === "text" ? end.x : end.x + 8, end.y + (s.tool === "text" ? 22 : 14), s.color);
    }

    let live = false;
    for (const [pid, l] of lasers.current) {
      l.trail = l.trail.filter((p) => now - p.at < TRAIL_MS);
      if (!l.trail.length) {
        lasers.current.delete(pid);
        continue;
      }
      live = true;
      const size = Math.max(5, Math.max(r.w, r.h) / 220);
      l.trail.forEach((p, i) => {
        const fade = 1 - (now - p.at) / TRAIL_MS;
        ctx.globalAlpha = Math.max(0, fade) * (i === l.trail.length - 1 ? 1 : 0.45);
        ctx.fillStyle = l.color;
        ctx.beginPath();
        ctx.arc(r.x + p.x * r.w, r.y + p.y * r.h, i === l.trail.length - 1 ? size : size * 0.6, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.globalAlpha = 1;
      const head = l.trail[l.trail.length - 1];
      if (pid !== selfPid) nameTag(ctx, l.name, r.x + head.x * r.w + size + 6, r.y + head.y * r.h + 4, l.color);
    }
    if (live) requestDraw();
  };

  useEffect(() => {
    const now = Date.now();
    const ids = new Set(strokes.map((s) => s.id));
    for (const s of strokes) if (!seenAt.current.has(s.id)) seenAt.current.set(s.id, now);
    for (const id of pending.current.keys()) if (ids.has(id)) pending.current.delete(id);
    mine.current = mine.current.filter((id) => ids.has(id) || pending.current.has(id));
    requestDraw();
    const t = window.setTimeout(requestDraw, TAG_MS + 100);
    return () => clearTimeout(t);
  }, [strokes, requestDraw]);

  useEffect(() => {
    const w = wrap.current;
    if (!w) return;
    const ro = new ResizeObserver(requestDraw);
    ro.observe(w);
    const sub = laser$.subscribe((d) => {
      if (!!d.board !== !!board) return;
      addLaser(d.pid, d.name, d.color, d.x, d.y);
      requestDraw();
    });
    return () => {
      ro.disconnect();
      sub.unsubscribe();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      video.current?.removeEventListener("resize", requestDraw);
    };
  }, [requestDraw, board]);

  const addLaser = (pid: string, name: string, c: string, x: number, y: number) => {
    const l = lasers.current.get(pid) ?? { name, color: c, trail: [] };
    l.color = c;
    l.trail.push({ x, y, at: Date.now() });
    if (l.trail.length > 24) l.trail.shift();
    lasers.current.set(pid, l);
  };

  const point = (e: ReactPointerEvent) => {
    const b = wrap.current!.getBoundingClientRect();
    const r = rect.current;
    const px = e.clientX - b.left;
    const py = e.clientY - b.top;
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return { px, py, x: clamp((px - r.x) / r.w), y: clamp((py - r.y) / r.h) };
  };

  const eraseAt = (px: number, py: number) => {
    const list = strokesRef.current;
    for (let i = list.length - 1; i >= 0; i--) {
      const s = list[i];
      if (erased.current.has(s.id) || !(s.pid === selfPid || canModerate)) continue;
      if (hitStroke(s, px, py, rect.current, 10)) {
        erased.current.add(s.id);
        send({ t: "ink", op: "remove", id: s.id });
      }
    }
  };

  const sendLaser = (x: number, y: number) => {
    addLaser(selfPid, "", color, x, y);
    requestDraw();
    const now = Date.now();
    if (now - lastLaser.current < 40) return;
    lastLaser.current = now;
    send({ t: "ink", op: "laser", x, y, color });
  };

  const add = (stroke: Omit<Stroke, "pid" | "name">) => {
    pending.current.set(stroke.id, { ...stroke, pid: selfPid, name: "" });
    mine.current.push(stroke.id);
    send({ t: "ink", op: "add", stroke });
    requestDraw();
  };

  const onDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!tool || e.button > 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    pressed.current = true;
    const p = point(e);
    if (tool === "text") {
      setTextAt(p);
      pressed.current = false;
    } else if (tool === "laser") sendLaser(p.x, p.y);
    else if (tool === "eraser") {
      erased.current.clear();
      eraseAt(p.px, p.py);
    } else draft.current = { tool, pts: tool === "arrow" || tool === "box" ? [p.x, p.y, p.x, p.y] : [p.x, p.y] };
    requestDraw();
  };

  const onMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!tool) return;
    const p = point(e);
    if (tool === "laser" && (pressed.current || e.pointerType === "mouse")) return sendLaser(p.x, p.y);
    if (!pressed.current) return;
    if (tool === "eraser") return eraseAt(p.px, p.py);
    const d = draft.current;
    if (!d) return;
    if (d.tool === "arrow" || d.tool === "box") {
      d.pts[2] = p.x;
      d.pts[3] = p.y;
    } else {
      const r = rect.current;
      const lx = d.pts[d.pts.length - 2];
      const ly = d.pts[d.pts.length - 1];
      if (Math.hypot((p.x - lx) * r.w, (p.y - ly) * r.h) < 2) return;
      d.pts.push(p.x, p.y);
    }
    requestDraw();
  };

  const onUp = () => {
    pressed.current = false;
    const d = draft.current;
    draft.current = null;
    if (!d) return;
    if ((d.tool === "arrow" || d.tool === "box") && Math.abs(d.pts[2] - d.pts[0]) + Math.abs(d.pts[3] - d.pts[1]) < 0.01) return requestDraw();
    const pts = d.tool === "pen" || d.tool === "highlighter" ? simplify(d.pts, 290) : d.pts;
    add({ id: newId(), tool: d.tool, color, pts: pts.map((v) => Math.round(v * 10_000) / 10_000) });
  };

  const undo = useCallback(() => {
    const ids = new Set(strokesRef.current.map((s) => s.id));
    for (let i = mine.current.length - 1; i >= 0; i--) {
      const id = mine.current[i];
      mine.current.splice(i, 1);
      if (ids.has(id)) {
        send({ t: "ink", op: "remove", id });
        return;
      }
    }
  }, [send]);

  useEffect(() => {
    if (!tool) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tool, undo]);

  // The shared picture with everyone's drawings, saved as a PNG on this device.
  const saveImage = () => {
    const v = board ? null : wrap.current?.parentElement?.querySelector("video");
    if (!board && !v?.videoWidth) return;
    const out = document.createElement("canvas");
    out.width = v ? v.videoWidth : BOARD.w;
    out.height = v ? v.videoHeight : BOARD.h;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    if (v) ctx.drawImage(v, 0, 0);
    else {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, out.width, out.height);
    }
    const r = { x: 0, y: 0, w: out.width, h: out.height };
    for (const s of strokesRef.current) drawStroke(ctx, s, r);
    out.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      const stamp = new Date().toTimeString().slice(0, 5).replace(":", "");
      a.href = URL.createObjectURL(blob);
      a.download = `rondo-${props.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "screen"}-${board ? "whiteboard-" : ""}${stamp}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, "image/png");
  };

  const commitText = (value: string) => {
    const at = textAt;
    setTextAt(null);
    if (at && value.trim()) add({ id: newId(), tool: "text", color, pts: [at.x, at.y], text: value.trim().slice(0, 200) });
  };

  return (
    <div className={`ink ${tool ? "drawing" : ""}`} ref={wrap}>
      <canvas
        ref={canvas}
        className={`ink-canvas tool-${tool ?? "none"}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        role="img"
        aria-label={board ? "Whiteboard drawings" : "Drawings on the shared screen"}
      />
      {textAt && (
        <input
          className="ink-text"
          style={{ left: textAt.px, top: textAt.py - textSize(rect.current) - 6, color, fontSize: textSize(rect.current) }}
          // biome-ignore lint/a11y/noAutofocus: the box appears where the person just clicked with the text tool, so typing goes straight in
          autoFocus
          maxLength={200}
          aria-label="Text to add to the screen"
          placeholder="Type, then Enter"
          onKeyDown={(e) => {
            if (e.key === "Enter") commitText(e.currentTarget.value);
            if (e.key === "Escape") {
              e.stopPropagation();
              setTextAt(null);
            }
          }}
          onBlur={(e) => commitText(e.currentTarget.value)}
        />
      )}
      {tool ? (
        <div className="ink-tools" role="toolbar" aria-label="Drawing tools" aria-orientation="vertical">
          {TOOLS.map((t) => (
            <button type="button" key={t.id} className="ink-btn" aria-pressed={tool === t.id} aria-label={t.label} title={t.label} onClick={() => setTool(t.id)}>
              {t.icon}
            </button>
          ))}
          <span className="ink-rule" />
          {palette.map((c) => (
            <button type="button" key={c} className="ink-swatch" style={{ background: c }} aria-pressed={color === c} aria-label={`${COLOR_NAMES[c]} ink`} title={COLOR_NAMES[c]} onClick={() => setColor(c)} />
          ))}
          <span className="ink-rule" />
          <button type="button" className="ink-btn" onClick={undo} aria-label="Undo my last drawing" title="Undo (Ctrl+Z)">
            <Undo2 size={18} />
          </button>
          {canModerate && (
            <button type="button" className="ink-btn" onClick={() => send({ t: "ink", op: "clear" })} aria-label="Clear all drawings" title="Clear all" disabled={!strokes.length}>
              <Trash2 size={18} />
            </button>
          )}
          <button type="button" className="ink-btn" onClick={saveImage} aria-label="Save the screen with drawings as an image" title="Save image">
            <Camera size={18} />
          </button>
          <button type="button" className="ink-btn" onClick={() => (setTool(null), setTextAt(null))} aria-label="Stop drawing" title="Stop drawing">
            <X size={18} />
          </button>
        </div>
      ) : (
        <div className="ink-actions">
          {canDraw && (
            <button type="button" className="ink-chip" onClick={() => setTool("pen")}>
              <PenLine size={16} /> Draw
            </button>
          )}
          <button type="button" className="ink-chip icon-only" onClick={saveImage} aria-label="Save the screen with drawings as an image" title="Save image">
            <Camera size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

function nameTag(ctx: CanvasRenderingContext2D, name: string, x: number, y: number, color: string) {
  if (!name) return;
  const label = name.length > 24 ? `${name.slice(0, 23)}...` : name;
  const w = ctx.measureText(label).width + 14;
  ctx.save();
  ctx.fillStyle = "rgba(20, 16, 28, 0.82)";
  ctx.beginPath();
  ctx.roundRect(x, y - 13, w, 20, 10);
  ctx.fill();
  ctx.fillStyle = color === "#ffffff" ? "#f3ede4" : color;
  ctx.fillText(label, x + 7, y + 1);
  ctx.restore();
}
