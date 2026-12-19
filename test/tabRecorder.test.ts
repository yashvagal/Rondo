import { describe, expect, it } from "vitest";
import { recordingFileName } from "../src/client/media/tabRecorder";

describe("recordingFileName", () => {
  const at = new Date(2026, 11, 19, 9, 5);
  it("names the file after the meeting and the local start time", () => {
    expect(recordingFileName("Team sync", at, "webm")).toBe("Team sync 2026-12-19 09-05.webm");
  });
  it("keeps only letters, digits, spaces, hyphens and underscores", () => {
    expect(recordingFileName("Q&A: plan/review #2 · Room 1", at, "mp4")).toBe("Q A plan review 2 Room 1 2026-12-19 09-05.mp4");
    expect(recordingFileName("Café Zürich", at, "webm")).toBe("Café Zürich 2026-12-19 09-05.webm");
  });
  it("falls back when nothing is left and caps the length", () => {
    expect(recordingFileName("///", at, "webm")).toBe("Rondo call 2026-12-19 09-05.webm");
    expect(recordingFileName("x".repeat(200), at, "webm").length).toBe(60 + " 2026-12-19 09-05.webm".length);
  });
});
