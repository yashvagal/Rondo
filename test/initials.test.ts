import { describe, expect, it } from "vitest";
import { initials } from "../src/client/api";

describe("initials", () => {
  it("uses the first letters of the first and last words", () => {
    expect(initials("Yash Vagal")).toBe("YV");
    expect(initials("ana")).toBe("A");
    expect(initials("  ")).toBe("?");
  });
  it("skips punctuation at the start of a word", () => {
    expect(initials("Yash (host)")).toBe("YH");
    expect(initials("Host view (tab 2)")).toBe("H2");
    expect(initials("(guest)")).toBe("G");
    expect(initials("- -")).toBe("?");
  });
  it("keeps accented and non-Latin letters whole", () => {
    expect(initials("élodie Ünal")).toBe("ÉÜ");
    expect(initials("李 雷")).toBe("李雷");
  });
});
