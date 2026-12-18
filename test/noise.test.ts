import { describe, expect, it } from "vitest";
import { filterLooksStuck, isAppleWebKit } from "../src/client/media/noise";

const UA = {
  iphoneSafari: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  iphoneChrome: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1",
  ipadDesktopMode: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  macChrome: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  windowsEdge: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  android: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  macFirefox: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0",
};

describe("isAppleWebKit", () => {
  it("is true for every iPhone and iPad browser and for Safari on a Mac", () => {
    expect(isAppleWebKit(UA.iphoneSafari, 5)).toBe(true);
    expect(isAppleWebKit(UA.iphoneChrome, 5)).toBe(true);
    expect(isAppleWebKit(UA.ipadDesktopMode, 5)).toBe(true);
    expect(isAppleWebKit(UA.ipadDesktopMode, 0)).toBe(true);
  });
  it("is false for Chrome, Edge and Firefox on computers and Android", () => {
    expect(isAppleWebKit(UA.macChrome, 0)).toBe(false);
    expect(isAppleWebKit(UA.windowsEdge, 0)).toBe(false);
    expect(isAppleWebKit(UA.android, 5)).toBe(false);
    expect(isAppleWebKit(UA.macFirefox, 0)).toBe(false);
  });
});

describe("filterLooksStuck", () => {
  it("flags sound in with digital silence out", () => expect(filterLooksStuck(0.05, 0)).toBe(true));
  it("ignores quiet rooms, working filters and suppressed fan noise", () => {
    expect(filterLooksStuck(0.004, 0)).toBe(false);
    expect(filterLooksStuck(0.05, 0.02)).toBe(false);
    expect(filterLooksStuck(0.05, 0.0002)).toBe(false);
  });
});
