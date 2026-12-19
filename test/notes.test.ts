import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({ DurableObject: class {} }));
import { cairnDb, cairnOrgFor, cleanCairnKey, cleanCairnOrg, shouldLog } from "../src/worker/cairn";
import type { Env } from "../src/worker/env";
import { linksIn, meetingNotes } from "../src/worker/notes";
import { EMPTY_ACTIVITY } from "../src/shared/activity";

const T0 = 1_000_000;

describe("meetingNotes", () => {
  it("is empty when nothing happened", () => {
    expect(meetingNotes({ activity: EMPTY_ACTIVITY, chat: [], pinned: null, startedAt: T0 })).toBe("");
  });

  it("writes poll results, questions by upvotes, the pinned message and public links from this call", () => {
    const notes = meetingNotes({
      activity: {
        polls: [{ id: "p", q: "Ship Friday?", options: ["Yes", "No"], votes: { a: 0, b: 0, c: 1 }, open: false, by: "Yash", at: T0 }],
        questions: [
          { id: "q1", pid: "a", name: "Priya Shah", text: "Who owns QA?", at: T0 + 1, ups: [], answered: true },
          { id: "q2", pid: "b", name: "Marcus Lee", text: "What about  the\nbudget?", at: T0 + 2, ups: ["a", "c"], answered: false },
        ],
        timer: null,
      },
      chat: [
        { name: "Ana", text: "deck: https://example.com/deck?x=1.", at: T0 + 5 },
        { name: "Ana", text: "again https://example.com/deck?x=1", at: T0 + 6 },
        { name: "Bo", text: "secret https://private.example.com", at: T0 + 7, to: "a" },
        { name: "Bo", text: "old https://old.example.com", at: T0 - 1 },
      ],
      pinned: { name: "Yash Vagal", text: "Decision: ship Friday" },
      startedAt: T0,
    });
    expect(notes.split("\n")).toEqual([
      "## Polls",
      "- Ship Friday?: Yes 2, No 1 (3 votes)",
      "## Questions",
      "- What about the budget? (Marcus, 2 upvotes)",
      "- Who owns QA? (Priya, answered)",
      "## Pinned message",
      "> Yash: Decision: ship Friday",
      "## Links shared in chat",
      "- https://example.com/deck?x=1",
    ]);
  });
});

describe("linksIn", () => {
  it("keeps http(s) links only and drops ones with logins", () => {
    expect(linksIn("see (https://a.com/x), javascript:alert(1) ftp://b.com https://u:p@c.com http://d.com!")).toEqual(["https://a.com/x", "http://d.com/"]);
  });
});

describe("Cairn key and logging rules", () => {
  it("accepts only Cairn API tokens", () => {
    expect(cleanCairnKey(` ck_${"a1".repeat(24)} `)).toBe(`ck_${"a1".repeat(24)}`);
    for (const k of ["", "ck_123", `sk_${"a1".repeat(24)}`, `ck_${"G1".repeat(24)}`, 42]) expect(cleanCairnKey(k)).toBeNull();
  });
  it("never logs breakout rooms", () => {
    const m = { code: "abc", title: "T", kind: "named", owner: "yash@studiko.app", startedAt: 0, endedAt: 600_000, names: ["A", "B"], recorded: false };
    expect(shouldLog(m)).toBe(true);
    expect(shouldLog({ ...m, breakout: true })).toBe(false);
  });

  it("keeps Nightingale and Curanostics rooms in the Nightingale workspace and everything else in Studiko", () => {
    expect(cairnOrgFor("yash@nightingalesolution.com")).toBe("nightingale");
    expect(cairnOrgFor("Yash@Curanostics.health")).toBe("nightingale");
    for (const o of ["yashvagal@gmail.com", "calla", null, undefined, "x@nightingalesolution.com.evil.io"]) expect(cairnOrgFor(o)).toBe("studiko");
    const env = { CAIRN_MEETINGS_DB: "studiko-db", CAIRN_MEETINGS_DB_NIGHTINGALE: "ng-db" } as unknown as Env;
    expect(cairnDb(env, "nightingale")).toBe("ng-db");
    expect(cairnDb(env, "studiko")).toBe("studiko-db");
    expect(cleanCairnOrg("nightingale")).toBe("nightingale");
    for (const o of [null, "", "NIGHTINGALE", "agency"]) expect(cleanCairnOrg(o)).toBe("studiko");
  });
});
