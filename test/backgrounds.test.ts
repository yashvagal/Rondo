import { describe, expect, it } from "vitest";
import { PICTURES, PRESETS, brandAllowed, coverRect, isBgChoice, pictureThumb, pictureUrl } from "../src/client/media/backgrounds";
import { existsSync } from "node:fs";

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
    for (const c of ["", "volcano", true, null, 3, "javascript:alert(1)"]) expect(isBgChoice(c)).toBe(false);
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    for (const p of PICTURES) expect(isBgChoice(p.id)).toBe(true);
    const ids = [...PRESETS, ...PICTURES].map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("has an SVG for each company and an Unsplash photo for each place", () => {
    for (const p of PICTURES) {
      if (p.group === "brand") {
        expect(existsSync(`src/client/media/brand/${p.id}.svg`)).toBe(true);
        expect(pictureUrl(p.id)).toMatch(new RegExp(`${p.id}.*\\.svg$`));
      } else {
        expect(p.unsplash).toMatch(/^\d{13}-[0-9a-f]{12}$/);
        expect(pictureUrl(p.id)).toBe(`https://images.unsplash.com/photo-${p.unsplash}?w=1280&h=720&fit=crop&q=78&fm=jpg`);
        expect(pictureThumb(p.id)).toContain("w=192&h=108");
      }
    }
    expect(pictureUrl("nope")).toBe("");
  });

  it("offers each company's background only in that company's rooms", () => {
    expect(brandAllowed("studiko", "studiko")).toBe(true);
    expect(brandAllowed("nightingale", "studiko")).toBe(false);
    expect(brandAllowed("studiko", "nightingale")).toBe(false);
    expect(brandAllowed("nightingale", null)).toBe(false);
    expect(brandAllowed("beach", null)).toBe(true);
    expect(brandAllowed("nightingale", undefined)).toBe(true);
  });
});
