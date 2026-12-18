import { describe, expect, it } from "vitest";
import { DEFAULT_ALLOW, allowNotices, cleanAllow, cleanNote } from "../src/shared/perms";

describe("cleanAllow", () => {
  it("changes only the switches that were sent as true or false", () => {
    expect(cleanAllow({ chat: false, share: "no", extra: true }, DEFAULT_ALLOW)).toEqual({ ...DEFAULT_ALLOW, chat: false });
  });
  it("keeps the current switches for anything else", () => {
    expect(cleanAllow(null, { ...DEFAULT_ALLOW, unmute: false })).toEqual({ ...DEFAULT_ALLOW, unmute: false });
  });
});

describe("allowNotices", () => {
  it("says what changed and nothing else", () => {
    const after = { ...DEFAULT_ALLOW, chat: false };
    expect(allowNotices(DEFAULT_ALLOW, after, "Yash")).toEqual(["Yash turned off the option to send chat messages."]);
    expect(allowNotices(after, DEFAULT_ALLOW, "Yash")).toEqual(["Yash let everyone send chat messages again."]);
    expect(allowNotices(DEFAULT_ALLOW, DEFAULT_ALLOW, "Yash")).toEqual([]);
  });
});

describe("cleanNote", () => {
  it("trims, squashes spaces and caps the length", () => {
    expect(cleanNote("  I'm   the 3pm\ncandidate ")).toBe("I'm the 3pm candidate");
    expect(cleanNote("x".repeat(300))).toHaveLength(140);
    expect(cleanNote(42)).toBe("");
  });
});
