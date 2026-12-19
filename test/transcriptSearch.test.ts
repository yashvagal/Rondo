import { describe, expect, it } from "vitest";
import { queryWords, searchTranscript } from "../src/shared/transcriptSearch";

const T = [
  "[14:00:05] Yash Vagal: Let's look at the Q3 budget first.",
  "[14:00:12] Priya Shah: The budget for Zürich is still open.",
  "[14:01:00] Marcus Lee: I can send the deck after the call.",
  "not a transcript line",
  "[14:02:30] Priya Shah: Budget looks fine to me.",
].join("\n");

describe("searchTranscript", () => {
  it("finds lines with every word, ignoring case and accents", () => {
    const r = searchTranscript(T, "budget zurich");
    expect(r.total).toBe(1);
    expect(r.hits[0]).toEqual({ at: "14:00:12", name: "Priya Shah", text: "The budget for Zürich is still open." });
    expect(searchTranscript(T, "BUDGET").total).toBe(3);
  });
  it("matches the speaker's name too and caps the hits it returns", () => {
    const r = searchTranscript(T, "priya", 1);
    expect(r.total).toBe(2);
    expect(r.hits).toHaveLength(1);
  });
  it("returns nothing for an empty query or no match, and skips stray lines", () => {
    expect(searchTranscript(T, "  ").total).toBe(0);
    expect(searchTranscript(T, "stray").total).toBe(0);
    expect(searchTranscript(T, "transcript").total).toBe(0);
  });
  it("splits queries into at most 8 words", () => {
    expect(queryWords("Q3, budget!  deck")).toEqual(["q3", "budget", "deck"]);
    expect(queryWords("a b c d e f g h i j")).toHaveLength(8);
  });
});
