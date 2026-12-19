import { describe, expect, it } from "vitest";
import { type Activity, type Actor, EMPTY_ACTIVITY, activityFor, applyActivity, clockLeft, pollSummary } from "../src/shared/activity";

const host: Actor = { pid: "h", name: "Yash", host: true, mayAsk: true };
const ann: Actor = { pid: "a", name: "Ann", host: false, mayAsk: true };
const bo: Actor = { pid: "b", name: "Bo", host: false, mayAsk: false };
let n = 0;
const id = () => `id${++n}`;
const run = (a: Activity, me: Actor, msg: Record<string, unknown>, now = 1000) => applyActivity(a, me, msg, now, id);

describe("polls", () => {
  const made = run(EMPTY_ACTIVITY, host, { op: "poll", q: " Lunch? ", options: ["Pizza", "Tacos", ""] })!;
  const pid = made.next.polls[0].id;

  it("only hosts start polls, with 2+ distinct options", () => {
    expect(run(EMPTY_ACTIVITY, ann, { op: "poll", q: "x", options: ["a", "b"] })).toBeNull();
    expect(run(EMPTY_ACTIVITY, host, { op: "poll", q: "x", options: ["a"] })).toBeNull();
    expect(run(EMPTY_ACTIVITY, host, { op: "poll", q: "x", options: ["a", "A"] })).toBeNull();
    expect(made.next.polls[0].options).toEqual(["Pizza", "Tacos"]);
    expect(made.notice).toBe("Yash started a poll: Lunch?");
  });

  it("counts votes, lets people change them, and hides who voted", () => {
    let a = run(made.next, ann, { op: "vote", id: pid, option: 0 })!.next;
    a = run(a, bo, { op: "vote", id: pid, option: 1 })!.next;
    a = run(a, ann, { op: "vote", id: pid, option: 1 })!.next;
    expect(run(a, ann, { op: "vote", id: pid, option: 1 })).toBeNull();
    expect(run(a, ann, { op: "vote", id: pid, option: 5 })).toBeNull();
    const view = activityFor(a, "a");
    expect(view.polls[0]).toMatchObject({ counts: [0, 2], total: 2, mine: 1 });
    expect(JSON.stringify(view)).not.toContain('"votes"');
    expect(pollSummary(view.polls[0])).toBe("Lunch? Pizza 0 (0%), Tacos 2 (100%). 2 votes.");
  });

  it("closed polls take no votes", () => {
    const closed = run(made.next, host, { op: "pollOpen", id: pid, on: false })!;
    expect(closed.notice).toContain("closed the poll");
    expect(run(closed.next, ann, { op: "vote", id: pid, option: 0 })).toBeNull();
    expect(run(closed.next, ann, { op: "pollRemove", id: pid })).toBeNull();
    expect(run(closed.next, host, { op: "pollRemove", id: pid })!.next.polls).toHaveLength(0);
  });
});

describe("questions", () => {
  const asked = run(EMPTY_ACTIVITY, ann, { op: "ask", text: "When is launch?" })!.next;
  const qid = asked.questions[0].id;

  it("respects the chat switch", () => {
    expect(run(EMPTY_ACTIVITY, bo, { op: "ask", text: "hi" })).toBeNull();
    expect(asked.questions[0]).toMatchObject({ name: "Ann", text: "When is launch?" });
  });

  it("upvotes toggle, never on your own, and sort the list", () => {
    expect(run(asked, ann, { op: "upvote", id: qid })).toBeNull();
    let a = run(asked, bo, { op: "upvote", id: qid })!.next;
    expect(activityFor(a, "b").questions[0]).toMatchObject({ ups: 1, upped: true, mine: false });
    a = run(a, bo, { op: "upvote", id: qid })!.next;
    expect(activityFor(a, "b").questions[0].ups).toBe(0);
    const two = run(a, host, { op: "ask", text: "Second" })!.next;
    const up = run(two, bo, { op: "upvote", id: two.questions[1].id })!.next;
    expect(activityFor(up, "b").questions.map((q) => q.text)).toEqual(["Second", "When is launch?"]);
    const done = run(up, host, { op: "answered", id: two.questions[1].id, on: true })!.next;
    expect(activityFor(done, "b").questions.map((q) => q.text)).toEqual(["When is launch?", "Second"]);
  });

  it("only the asker or a host removes a question", () => {
    expect(run(asked, bo, { op: "unask", id: qid })).toBeNull();
    expect(run(asked, ann, { op: "unask", id: qid })!.next.questions).toHaveLength(0);
  });
});

describe("timer", () => {
  it("hosts start and stop it within limits", () => {
    expect(run(EMPTY_ACTIVITY, ann, { op: "timer", secs: 60 })).toBeNull();
    expect(run(EMPTY_ACTIVITY, host, { op: "timer", secs: 5 })).toBeNull();
    const t = run(EMPTY_ACTIVITY, host, { op: "timer", secs: 300, label: "Break" }, 10_000)!;
    expect(t.next.timer).toMatchObject({ endsAt: 310_000, secs: 300, label: "Break" });
    expect(t.notice).toBe("Yash started a 5 min timer: Break.");
    expect(run(t.next, host, { op: "timerStop" })!.next.timer).toBeNull();
  });
  it("formats what is left", () => {
    expect(clockLeft(65_000)).toBe("1:05");
    expect(clockLeft(3_725_000)).toBe("1:02:05");
    expect(clockLeft(-5)).toBe("0:00");
  });
});
