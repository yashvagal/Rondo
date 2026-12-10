import { describe, expect, it } from "vitest";
import { chimeSamples, wavBytes } from "../src/client/media/chime";
import { groupMessages, splitLinks } from "../src/client/room/chatText";
import type { ChatMsg } from "../src/client/room/types";

const msg = (id: string, pid: string, at: number): ChatMsg => ({ id, pid, name: pid, text: id, at });

describe("splitLinks", () => {
  it("links http and https addresses and keeps trailing punctuation outside", () => {
    expect(splitLinks("See https://example.com/a?b=1, then http://x.org.")).toEqual([
      { text: "See " },
      { text: "https://example.com/a?b=1", url: "https://example.com/a?b=1" },
      { text: ", then " },
      { text: "http://x.org", url: "http://x.org" },
      { text: "." },
    ]);
  });
  it("never links other schemes", () => {
    expect(splitLinks("javascript:alert(1) data:text/html,hi")).toEqual([{ text: "javascript:alert(1) data:text/html,hi" }]);
  });
  it("leaves plain text alone", () => {
    expect(splitLinks("hello")).toEqual([{ text: "hello" }]);
    expect(splitLinks("")).toEqual([]);
  });
});

describe("groupMessages", () => {
  it("groups the same person within five minutes", () => {
    const g = groupMessages([msg("1", "a", 0), msg("2", "a", 60_000), msg("3", "b", 70_000), msg("4", "a", 80_000), msg("5", "a", 80_000 + 5 * 60_000)]);
    expect(g.map((x) => x.msgs.map((m) => m.id))).toEqual([["1", "2"], ["3"], ["4"], ["5"]]);
  });
});

describe("chime", () => {
  it("makes a valid 16-bit mono WAV that never clips", () => {
    const s = chimeSamples("test");
    expect(Math.max(...s.map(Math.abs))).toBeLessThan(1);
    const w = wavBytes(s);
    expect(String.fromCharCode(...w.slice(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...w.slice(8, 12))).toBe("WAVE");
    expect(w.length).toBe(44 + s.length * 2);
  });
});
