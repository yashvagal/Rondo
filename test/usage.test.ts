import { describe, expect, it } from "vitest";
import { capStateFor, clampReport, reportText, thresholds } from "../src/worker/usage";

describe("usage cap", () => {
  const t = thresholds({});
  it("uses safe defaults under 1,000 GB", () => {
    expect(t).toEqual({ warn: 500, stopNew: 750, halt: 900 });
    expect(thresholds({ CAP_HALT_GB: "5000" }).halt).toBe(950);
    expect(thresholds({ CAP_WARN_GB: "800", CAP_STOP_NEW_GB: "100" }).stopNew).toBe(800);
  });
  it("moves through the states", () => {
    expect(capStateFor(0, t)).toBe("ok");
    expect(capStateFor(499.9e9, t)).toBe("ok");
    expect(capStateFor(500e9, t)).toBe("warn");
    expect(capStateFor(750e9, t)).toBe("stop_new");
    expect(capStateFor(900e9, t)).toBe("halt");
  });
  it("clamps client reports", () => {
    expect(clampReport(-5, 30)).toBe(0);
    expect(clampReport("x", 30)).toBe(0);
    expect(clampReport(1e6, 30)).toBe(1e6);
    expect(clampReport(1e12, 30)).toBe(Math.ceil((30e6 / 8) * 30));
    expect(clampReport(1e12, 100000)).toBe(Math.ceil((30e6 / 8) * 120));
  });
  it("writes a report with an action line when not ok", () => {
    const txt = reportText({ month: "2026-12", estBytes: 6e11, actualBytes: null, usedBytes: 6e11, state: "warn", thresholds: t }, 1);
    expect(txt).toContain("WARN");
    expect(txt).toContain("ACTION");
    expect(txt).not.toMatch(/[–—]/);
  });
});
