import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({ DurableObject: class {} }));
const { CLEANUP_GRACE_MS, codesInText, keepReason, relatedFrom } = await import("../src/worker/cleanup");

const NOW = 1_800_000_000_000;
const old = NOW - CLEANUP_GRACE_MS - 1;
const room = (o: Partial<{ code: string; title: string; kind: string; created_at: number; last_used_at: number | null; active: number }> = {}) => ({
  code: "abc-def-ghi",
  title: "Design review",
  kind: "named",
  created_at: old,
  last_used_at: null,
  active: 0,
  ...o,
});
const none = { saved: new Set<string>(), bookings: new Set<string>(), calendar: new Set<string>() };

describe("room cleanup", () => {
  it("removes an old room with nothing tied to it", () => {
    expect(keepReason(room(), none, NOW)).toBeNull();
  });
  it("keeps the personal room, a live call and anything used in the last few days", () => {
    expect(keepReason(room({ title: "Personal room" }), none, NOW)).toBe("personal");
    expect(keepReason(room({ active: 1 }), none, NOW)).toBe("active");
    expect(keepReason(room({ last_used_at: NOW - 3600_000 }), none, NOW)).toBe("recent");
    expect(keepReason(room({ created_at: NOW - 60_000 }), none, NOW)).toBe("recent");
  });
  it("keeps rooms with saved recordings, an upcoming booking or a calendar event", () => {
    expect(keepReason(room(), { ...none, saved: new Set(["abc-def-ghi"]) }, NOW)).toBe("saved");
    expect(keepReason(room({ code: "c-abcdefghijkl", kind: "calla" }), { ...none, bookings: new Set(["c-abcdefghijkl"]) }, NOW)).toBe("booking");
    expect(keepReason(room(), { ...none, calendar: new Set(["abc-def-ghi"]) }, NOW)).toBe("calendar");
  });
  it("finds Rondo links in calendar text, guest and host links alike", () => {
    expect(codesInText("Join on Rondo: https://rondo.studiko.app/r/abc-def-ghi and rondo.studiko.app/h/C-Xyz12345678", "https://rondo.studiko.app")).toEqual(["abc-def-ghi", "c-xyz12345678"]);
    expect(codesInText("https://rondo-studiko.app/r/zzz-zzz-zzz https://evil.example/r/aaa-bbb-ccc", "https://rondo.studiko.app")).toEqual([]);
    expect(codesInText(null, "https://rondo.studiko.app")).toEqual([]);
  });
});

describe("relatedFrom", () => {
  it("lists only teammates' rooms, soonest first", () => {
    const owners = ["yash@curanostics.health", "yash@nightingalesolution.com"];
    const rows = [
      { code: "aaa-aaa-aaa", title: "Mine", created_by: "yash@curanostics.health" },
      { code: "bbb-bbb-bbb", title: "Kevin's sync", created_by: "kevin@nightingalesolution.com" },
      { code: "c-abcdefghijkl", title: "Booking", created_by: "calla" },
      { code: "ddd-ddd-ddd", title: "Old", created_by: null },
      { code: "eee-eee-eee", title: "Ana's review", created_by: "ana@nightingalesolution.com" },
    ];
    const firstAt = new Map([
      ["bbb-bbb-bbb", 2000],
      ["eee-eee-eee", 1000],
    ]);
    expect(relatedFrom(rows, owners, firstAt)).toEqual([
      { code: "eee-eee-eee", title: "Ana's review", by: "ana@nightingalesolution.com", nextAt: 1000 },
      { code: "bbb-bbb-bbb", title: "Kevin's sync", by: "kevin@nightingalesolution.com", nextAt: 2000 },
    ]);
  });
});
