import { describe, expect, it } from "vitest";
import { rateLink } from "../src/client/media/stats";

describe("connection quality", () => {
  it("rates by round trip and loss", () => {
    expect(rateLink({ rttMs: 60, lost: 0, received: 500 })).toBe("good");
    expect(rateLink({ rttMs: 350, lost: 0, received: 500 })).toBe("fair");
    expect(rateLink({ rttMs: 80, lost: 25, received: 475 })).toBe("fair");
    expect(rateLink({ rttMs: 700, lost: 0, received: 500 })).toBe("poor");
    expect(rateLink({ rttMs: 80, lost: 80, received: 420 })).toBe("poor");
  });
  it("ignores loss over too few packets and missing round trips", () => {
    expect(rateLink({ rttMs: null, lost: 5, received: 10 })).toBe("good");
  });
});
