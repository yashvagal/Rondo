import { describe, expect, it } from "vitest";
import { addToCalendarUrl, firstName, greeting, groupByDay, limitWeek, nextUp, parseJoinCode, startsIn, todayLine, usageWord } from "../src/client/pages/homeLogic";

const at = (h: number, m = 0, dayOffset = 0) => new Date(2026, 11, 18 + dayOffset, h, m).getTime();
const item = (key: string, start: number, mins = 30) => ({ key, title: key, startAt: start, endAt: start + mins * 60000, who: "" });

describe("parseJoinCode", () => {
  it("takes a bare code, spaces and capitals", () => {
    expect(parseJoinCode("6e6-uxj-h6p")).toBe("6e6-uxj-h6p");
    expect(parseJoinCode("  6E6-UXJ-H6P ")).toBe("6e6-uxj-h6p");
  });
  it("pulls the code out of a full link", () => {
    expect(parseJoinCode("https://rondo.studiko.app/r/abc-def-ghi")).toBe("abc-def-ghi");
    expect(parseJoinCode("rondo.studiko.app/h/abc-def-ghi?x=1")).toBe("abc-def-ghi");
  });
  it("refuses junk", () => {
    expect(parseJoinCode("")).toBeNull();
    expect(parseJoinCode("https://example.com/")).toBeNull();
    expect(parseJoinCode("<script>")).toBeNull();
  });
});

describe("greeting and names", () => {
  it("follows the clock", () => {
    expect(greeting(3)).toBe("Working late");
    expect(greeting(9)).toBe("Good morning");
    expect(greeting(13)).toBe("Good afternoon");
    expect(greeting(20)).toBe("Good evening");
  });
  it("uses the first word of the saved name", () => {
    expect(firstName("Yash Vagal")).toBe("Yash");
    expect(firstName("   ")).toBe("");
  });
});

describe("the week", () => {
  const now = at(12, 12);
  const items = [item("done", at(9)), item("next", at(12, 30)), item("later", at(15)), item("tomorrow", at(10, 0, 1))];
  it("drops finished meetings and groups by day", () => {
    const groups = groupByDay(items, now);
    expect(groups.map((g) => g.items.map((i) => i.key))).toEqual([["next", "later"], ["tomorrow"]]);
    expect(groups[0].label.startsWith("Today")).toBe(true);
    expect(groups[1].label.startsWith("Tomorrow")).toBe(true);
  });
  it("picks the next meeting, counting one in progress", () => {
    expect(nextUp(items, now)?.key).toBe("next");
    expect(nextUp(items, at(12, 40))?.key).toBe("next");
    expect(nextUp([], now)).toBeNull();
  });
  it("says how long until it starts", () => {
    expect(startsIn(at(12, 30), at(13), now)).toBe("in 18 min");
    expect(startsIn(at(12), at(13), now)).toBe("happening now");
    expect(startsIn(at(15, 12), at(16), now)).toBe("in 3 hours");
    expect(todayLine(items, now)).toBe("2 meetings left today. The next one starts in 18 min.");
    expect(todayLine([], now)).toBe("No more meetings today.");
  });
});

describe("add to calendar", () => {
  it("builds a Google template link on a half hour", () => {
    const url = new URL(addToCalendarUrl("Design sync", "https://rondo.studiko.app/r/abc-def-ghi", Date.UTC(2026, 11, 18, 17, 10), 30));
    expect(url.hostname).toBe("calendar.google.com");
    expect(url.searchParams.get("action")).toBe("TEMPLATE");
    expect(url.searchParams.get("dates")).toBe("20261218T173000Z/20261218T180000Z");
    expect(url.searchParams.get("location")).toBe("https://rondo.studiko.app/r/abc-def-ghi");
  });
});

describe("usage word", () => {
  it("names each state", () => {
    expect(usageWord("ok").word).toBe("All good");
    expect(usageWord("halt").tone).toBe("stop");
  });
});

describe("limitWeek", () => {
  const g = (label: string, n: number) => ({ label, items: Array.from({ length: n }, (_, i) => `${label}${i}`) });
  it("keeps the first meetings and their day labels", () => {
    const out = limitWeek([g("Mon", 3), g("Tue", 4), g("Wed", 2)], 5);
    expect(out).toEqual([{ label: "Mon", items: ["Mon0", "Mon1", "Mon2"] }, { label: "Tue", items: ["Tue0", "Tue1"] }]);
    expect(limitWeek([g("Mon", 2)], 12)).toEqual([g("Mon", 2)]);
    expect(limitWeek([g("Mon", 2)], 0)).toEqual([]);
  });
});
