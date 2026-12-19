import { describe, expect, it } from "vitest";
import { snippet, toggleReact } from "../src/shared/chatExtras";

describe("chat extras", () => {
  it("toggles a person's reaction and drops empty ones", () => {
    const m = { id: "1", text: "hi" };
    const a = toggleReact(m, "👍", "p1")!;
    expect(a.reacts).toEqual({ "👍": ["p1"] });
    const b = toggleReact(a, "👍", "p2")!;
    expect(b.reacts?.["👍"]).toEqual(["p1", "p2"]);
    const c = toggleReact(toggleReact(b, "👍", "p1")!, "👍", "p2")!;
    expect(c.reacts).toEqual({});
    expect(toggleReact(m, "💩", "p1")).toBeNull();
    expect(toggleReact(m, 5, "p1")).toBeNull();
  });
  it("makes short previews", () => {
    expect(snippet({ text: "a  b\nc" })).toBe("a b c");
    expect(snippet({ text: "x".repeat(100) }, 10)).toBe("xxxxxxxxx…");
    expect(snippet({ text: "", file: { name: "deck.pdf" } })).toBe("File: deck.pdf");
    expect(snippet({ text: "", gif: {} })).toBe("GIF");
  });
});
