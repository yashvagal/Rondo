import { describe, expect, it } from "vitest";
import { rateLink, receivesNothing } from "../src/client/media/stats";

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

describe("receivesNothing", () => {
  const track = { readyState: "live" } as MediaStreamTrack;
  const pc = (rows: Record<string, unknown>[], state = "connected") => ({ connectionState: state, getStats: async () => new Map(rows.map((r, i) => [String(i), r])) }) as unknown as RTCPeerConnection;
  it("flags a pull that has received no bytes", async () => {
    expect(await receivesNothing(pc([{ type: "inbound-rtp", bytesReceived: 0 }]), track)).toBe(true);
    expect(await receivesNothing(pc([]), track)).toBe(true);
  });
  it("leaves flowing, ended or not-yet-connected pulls alone", async () => {
    expect(await receivesNothing(pc([{ type: "inbound-rtp", bytesReceived: 1200 }]), track)).toBe(false);
    expect(await receivesNothing(pc([{ type: "inbound-rtp", bytesReceived: 0 }], "connecting"), track)).toBe(false);
    expect(await receivesNothing(pc([]), { readyState: "ended" } as MediaStreamTrack)).toBe(false);
    expect(await receivesNothing(null, track)).toBe(false);
  });
});
