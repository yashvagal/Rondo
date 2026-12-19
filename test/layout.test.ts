import { describe, expect, it } from "vitest";
import { DEFAULT_VIEW, type SpeakerState, arrange, gridFor, nextSpeaker } from "../src/client/room/layout";
import type { PersonView } from "../src/client/room/types";

const person = (pid: string, extra: Partial<PersonView> = {}): PersonView => ({ pid, name: pid, role: "member", mic: true, cam: true, hand: 0, tracks: {}, ...extra });
const screen = { sessionId: "s", trackName: "t" };
const me = person("me");
const a = person("a");
const b = person("b", { cam: false });

describe("arrange", () => {
  it("shows an even grid by default", () => {
    const r = arrange([me, a, b], { selfPid: "me", pinned: null, speaker: null, view: DEFAULT_VIEW });
    expect(r.layout).toBe("grid");
    expect(r.grid.map((x) => x.pid)).toEqual(["me", "a", "b"]);
  });

  it("puts a shared screen in front with everyone in the strip", () => {
    const r = arrange([me, person("a", { tracks: { screen } }), b], { selfPid: "me", pinned: null, speaker: null, view: DEFAULT_VIEW });
    expect(r.layout).toBe("focus");
    expect(r.main).toEqual({ kind: "screen", pid: "a" });
    expect(r.strip.map((x) => x.pid)).toEqual(["me", "a", "b"]);
  });

  it("puts a pinned person in front and leaves them out of the strip", () => {
    const r = arrange([me, a, b], { selfPid: "me", pinned: "b", speaker: null, view: DEFAULT_VIEW });
    expect(r.main).toEqual({ kind: "person", pid: "b" });
    expect(r.strip.map((x) => x.pid)).toEqual(["me", "a"]);
  });

  it("sidebar follows the speaker, never you", () => {
    const view = { ...DEFAULT_VIEW, mode: "sidebar" as const };
    expect(arrange([me, a, b], { selfPid: "me", pinned: null, speaker: "b", view }).main?.pid).toBe("b");
    expect(arrange([me, a, b], { selfPid: "me", pinned: null, speaker: "me", view }).main?.pid).toBe("a");
  });

  it("spotlight shows one item and floats your own tile", () => {
    const r = arrange([me, a], { selfPid: "me", pinned: null, speaker: "a", view: { ...DEFAULT_VIEW, mode: "spotlight" } });
    expect(r.layout).toBe("spotlight");
    expect(r.main?.pid).toBe("a");
    expect(r.floatingSelf).toBe(true);
  });

  it("tiles keeps the grid while someone shares, screen first", () => {
    const r = arrange([me, person("a", { tracks: { screen } })], { selfPid: "me", pinned: null, speaker: null, view: { ...DEFAULT_VIEW, mode: "tiles" } });
    expect(r.layout).toBe("grid");
    expect(r.grid[0]).toEqual({ kind: "screen", pid: "a" });
  });

  it("hides people without video but keeps the speaker and raised hands", () => {
    const c = person("c", { cam: false, hand: 1 });
    const d = person("d", { cam: false });
    const view = { ...DEFAULT_VIEW, hideNoVideo: true };
    expect(arrange([me, a, b, c, d], { selfPid: "me", pinned: null, speaker: "d", view }).grid.map((x) => x.pid)).toEqual(["me", "a", "c", "d"]);
  });

  it("moves your own tile to the corner when it is hidden", () => {
    const r = arrange([me, a], { selfPid: "me", pinned: null, speaker: null, view: { ...DEFAULT_VIEW, showSelf: false } });
    expect(r.grid.map((x) => x.pid)).toEqual(["a"]);
    expect(r.floatingSelf).toBe(true);
    expect(arrange([me], { selfPid: "me", pinned: null, speaker: null, view: { ...DEFAULT_VIEW, showSelf: false } }).floatingSelf).toBe(false);
  });
});

describe("gridFor", () => {
  it("uses two columns for four people on a wide stage", () => {
    expect(gridFor(4, 1200, 700).cols).toBe(2);
  });
  it("never goes below the smallest tile", () => {
    expect(gridFor(30, 300, 200).tileW).toBe(120);
  });
});

describe("nextSpeaker", () => {
  const start: SpeakerState = { current: null, candidate: null, since: 0 };
  it("takes the first speaker at once", () => {
    expect(nextSpeaker(start, { a: 0.1 }, 0).current).toBe("a");
  });
  it("switches only after the new person stays loudest", () => {
    let s = nextSpeaker(start, { a: 0.1, b: 0 }, 0);
    s = nextSpeaker(s, { a: 0.03, b: 0.2 }, 100);
    expect(s.current).toBe("a");
    s = nextSpeaker(s, { a: 0.03, b: 0.2 }, 500);
    expect(s.current).toBe("a");
    s = nextSpeaker(s, { a: 0.03, b: 0.2 }, 900);
    expect(s.current).toBe("b");
  });
  it("keeps the last speaker through silence and drops them when they leave", () => {
    let s = nextSpeaker(start, { a: 0.1 }, 0);
    s = nextSpeaker(s, { a: 0 }, 10_000);
    expect(s.current).toBe("a");
    s = nextSpeaker(s, {}, 11_000);
    expect(s.current).toBe(null);
  });
});

describe("whiteboard on the stage", () => {
  it("puts the board in the middle unless a screen is shared", async () => {
    const { arrange, DEFAULT_VIEW } = await import("../src/client/room/layout");
    const mk = (pid: string, screen = false) => ({ pid, name: pid, role: "member", mic: false, cam: true, hand: 0, tracks: screen ? { screen: { sessionId: "s", trackName: "t" } } : {} });
    const a = arrange([mk("a"), mk("b")] as never, { selfPid: "a", pinned: null, speaker: null, view: DEFAULT_VIEW, boardBy: "a" });
    expect(a.main).toEqual({ kind: "board", pid: "a" });
    const b = arrange([mk("a"), mk("b", true)] as never, { selfPid: "a", pinned: null, speaker: null, view: DEFAULT_VIEW, boardBy: "a" });
    expect(b.main).toEqual({ kind: "screen", pid: "b" });
    const t = arrange([mk("a"), mk("b")] as never, { selfPid: "a", pinned: null, speaker: null, view: { ...DEFAULT_VIEW, mode: "tiles" }, boardBy: "a" });
    expect(t.grid[0]).toEqual({ kind: "board", pid: "a" });
  });
});
