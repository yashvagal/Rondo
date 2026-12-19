import { describe, expect, it } from "vitest";
import { PRESETS, coverRect, isBgChoice } from "../src/client/media/backgrounds";

describe("backgrounds", () => {
  it("covers the frame with no bars and keeps the picture centered", () => {
    expect(coverRect(1280, 720, 1280, 720)).toEqual({ x: 0, y: 0, w: 1280, h: 720 });
    const tall = coverRect(1000, 2000, 1280, 720);
    expect(tall.w).toBe(1280);
    expect(tall.h).toBe(2560);
    expect(tall.y).toBe((720 - 2560) / 2);
    const wide = coverRect(4000, 1000, 640, 360);
    expect(wide.h).toBe(360);
    expect(wide.x).toBeLessThan(0);
    expect(coverRect(0, 0, 640, 360)).toEqual({ x: 0, y: 0, w: 640, h: 360 });
  });

  it("accepts only known choices from saved settings", () => {
    for (const c of ["none", "blur", "custom", ...PRESETS.map((p) => p.id)]) expect(isBgChoice(c)).toBe(true);
    for (const c of ["", "beach", true, null, 3, "javascript:alert(1)"]) expect(isBgChoice(c)).toBe(false);
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
  });
});
