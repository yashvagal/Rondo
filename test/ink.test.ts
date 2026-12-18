import { describe, expect, it } from "vitest";
import { type Stroke, cleanLaser, cleanStroke, mayDraw, mayRemove } from "../src/shared/ink";
import { hitStroke, simplify } from "../src/client/room/ink";

const who = { pid: "p1", name: "Priya" };

describe("cleanStroke", () => {
  it("keeps a valid pen stroke and stamps who drew it", () => {
    const s = cleanStroke({ id: "abcd1234", tool: "pen", color: "#e6ad45", pts: [0.1, 0.2, 0.3, 0.4], pid: "someone-else", name: "Fake" }, who);
    expect(s).toEqual({ id: "abcd1234", pid: "p1", name: "Priya", tool: "pen", color: "#e6ad45", pts: [0.1, 0.2, 0.3, 0.4] });
  });
  it("clamps coordinates to the picture and rounds them", () => {
    expect(cleanStroke({ id: "abcd1234", tool: "pen", color: "#e6ad45", pts: [-3, 2, 0.123456, 0.5] }, who)?.pts).toEqual([0, 1, 0.1235, 0.5]);
  });
  it("refuses unknown tools, colours, ids and bad points", () => {
    const base = { id: "abcd1234", tool: "pen", color: "#e6ad45", pts: [0.1, 0.1] };
    expect(cleanStroke({ ...base, tool: "spray" }, who)).toBeNull();
    expect(cleanStroke({ ...base, color: "red" }, who)).toBeNull();
    expect(cleanStroke({ ...base, id: "<script>" }, who)).toBeNull();
    expect(cleanStroke({ ...base, pts: [0.1] }, who)).toBeNull();
    expect(cleanStroke({ ...base, pts: [0.1, "x"] }, who)).toBeNull();
    expect(cleanStroke({ ...base, pts: new Array(602).fill(0.5) }, who)).toBeNull();
    expect(cleanStroke(null, who)).toBeNull();
  });
  it("needs exactly two points for arrows and boxes", () => {
    expect(cleanStroke({ id: "abcd1234", tool: "arrow", color: "#e5484d", pts: [0.1, 0.1, 0.5, 0.5] }, who)).not.toBeNull();
    expect(cleanStroke({ id: "abcd1234", tool: "box", color: "#e5484d", pts: [0.1, 0.1] }, who)).toBeNull();
  });
  it("needs text for the text tool and trims it", () => {
    expect(cleanStroke({ id: "abcd1234", tool: "text", color: "#ffffff", pts: [0.5, 0.5], text: "  look here  " }, who)?.text).toBe("look here");
    expect(cleanStroke({ id: "abcd1234", tool: "text", color: "#ffffff", pts: [0.5, 0.5], text: "   " }, who)).toBeNull();
  });
});

describe("permissions", () => {
  const stroke = { id: "abcd1234", pid: "p1", name: "Priya", tool: "pen", color: "#e6ad45", pts: [0, 0] } as Stroke;
  it("lets the sharer and hosts draw, others only when allowed", () => {
    expect(mayDraw({ pid: "s", role: "member" }, "s", false)).toBe(true);
    expect(mayDraw({ pid: "h", role: "host" }, "s", false)).toBe(true);
    expect(mayDraw({ pid: "g", role: "guest" }, "s", false)).toBe(false);
    expect(mayDraw({ pid: "g", role: "guest" }, "s", true)).toBe(true);
  });
  it("lets people remove their own strokes, and the sharer or a host any", () => {
    expect(mayRemove(stroke, { pid: "p1", role: "guest" }, "s")).toBe(true);
    expect(mayRemove(stroke, { pid: "p2", role: "guest" }, "s")).toBe(false);
    expect(mayRemove(stroke, { pid: "s", role: "member" }, "s")).toBe(true);
    expect(mayRemove(stroke, { pid: "h", role: "host" }, "s")).toBe(true);
  });
  it("checks laser dots", () => {
    expect(cleanLaser({ x: 0.5, y: 0.5, color: "#e5484d" })).toEqual({ x: 0.5, y: 0.5, color: "#e5484d" });
    expect(cleanLaser({ x: "a", y: 0.5, color: "#e5484d" })).toBeNull();
  });
});

describe("client drawing math", () => {
  it("simplifies a long wobbly line under the size limit", () => {
    const pts: number[] = [];
    for (let i = 0; i < 2000; i++) pts.push(i / 2000, 0.5 + Math.sin(i / 20) * 0.1);
    const out = simplify(pts, 300);
    expect(out.length).toBeLessThanOrEqual(600);
    expect(out.slice(0, 2)).toEqual(pts.slice(0, 2));
    expect(out.slice(-2)).toEqual(pts.slice(-2));
  });
  it("keeps a straight line to its two ends", () => {
    expect(simplify([0, 0, 0.25, 0.25, 0.5, 0.5, 1, 1], 300)).toEqual([0, 0, 1, 1]);
  });
  it("finds a stroke under the eraser", () => {
    const rect = { x: 0, y: 0, w: 1000, h: 500 };
    const line = { tool: "pen", pts: [0.1, 0.1, 0.9, 0.1] } as Stroke;
    expect(hitStroke(line, 500, 55, rect, 12)).toBe(true);
    expect(hitStroke(line, 500, 120, rect, 12)).toBe(false);
    const box = { tool: "box", pts: [0.2, 0.2, 0.4, 0.6] } as Stroke;
    expect(hitStroke(box, 300, 100, rect, 12)).toBe(true);
    expect(hitStroke(box, 300, 200, rect, 12)).toBe(false);
  });
});
