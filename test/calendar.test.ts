import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({ DurableObject: class {} }));

const { cleanFeedUrl, findJoinUrl, joinLabel, openUrl, parseIcs, sealUrl, calendarRoomCode } = await import("../src/worker/calendar");

const ICS = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//Google Inc//Google Calendar 70.9054//EN",
  "BEGIN:VTIMEZONE",
  "TZID:America/New_York",
  "BEGIN:STANDARD",
  "DTSTART:19701101T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU",
  "TZOFFSETFROM:-0400",
  "TZOFFSETTO:-0500",
  "END:STANDARD",
  "BEGIN:DAYLIGHT",
  "DTSTART:19700308T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU",
  "TZOFFSETFROM:-0500",
  "TZOFFSETTO:-0400",
  "END:DAYLIGHT",
  "END:VTIMEZONE",
  // weekly standup, Mondays 9:00 New York, one week skipped, one week moved
  "BEGIN:VEVENT",
  "UID:standup@x",
  "DTSTART;TZID=America/New_York:20261102T090000",
  "DTEND;TZID=America/New_York:20261102T093000",
  "RRULE:FREQ=WEEKLY;BYDAY=MO",
  "EXDATE;TZID=America/New_York:20261207T090000",
  "SUMMARY:Standup",
  "DESCRIPTION:Join with Google Meet: https://meet.google.com/abc-defg-hij\\nOr dial in",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:standup@x",
  "RECURRENCE-ID;TZID=America/New_York:20261214T090000",
  "DTSTART;TZID=America/New_York:20261214T110000",
  "DTEND;TZID=America/New_York:20261214T113000",
  "SUMMARY:Standup (moved)",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:one@x",
  "DTSTART:20261210T150000Z",
  "DTEND:20261210T160000Z",
  "SUMMARY:Investor call",
  "LOCATION:https://zoom.us/j/123456789",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:gone@x",
  "DTSTART:20261211T150000Z",
  "DTEND:20261211T160000Z",
  "SUMMARY:Cancelled thing",
  "STATUS:CANCELLED",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:allday@x",
  "DTSTART;VALUE=DATE:20261212",
  "DTEND;VALUE=DATE:20261213",
  "SUMMARY:Holiday",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

describe("calendar feed", () => {
  const from = Date.parse("2026-12-06T00:00:00Z");
  const to = Date.parse("2026-12-16T00:00:00Z");
  const events = parseIcs(ICS, from, to);
  const titles = events.map((e) => `${e.title} ${new Date(e.start).toISOString()}`);

  it("expands recurring meetings in their time zone, with skips and moves", () => {
    expect(titles).not.toContain("Standup 2026-12-07T14:00:00.000Z");
    expect(titles).toContain("Standup (moved) 2026-12-14T16:00:00.000Z");
    expect(titles).not.toContain("Standup 2026-12-14T14:00:00.000Z");
  });
  it("gives a repeating meeting one series id, moved weeks included", () => {
    const standups = parseIcs(ICS, Date.parse("2026-11-01T00:00:00Z"), to).filter((e) => e.uid === "standup@x");
    expect(standups.length).toBeGreaterThan(1);
    expect(new Set(standups.map((e) => e.series))).toEqual(new Set(["series:standup@x"]));
    const once = events.find((e) => e.title === "Investor call")!;
    expect(once.series).toBe(once.id);
  });
  it("keeps one-off meetings, drops cancelled ones, flags all-day", () => {
    expect(titles).toContain("Investor call 2026-12-10T15:00:00.000Z");
    expect(titles.some((t) => t.startsWith("Cancelled"))).toBe(false);
    expect(events.find((e) => e.title === "Holiday")?.allDay).toBe(true);
  });
  it("finds the meeting link", () => {
    const inv = events.find((e) => e.title === "Investor call")!;
    expect(inv.joinUrl).toBe("https://zoom.us/j/123456789");
    expect(joinLabel(inv.joinUrl, inv.location)).toBe("Zoom");
    expect(findJoinUrl("see https://meet.google.com/abc-defg-hij.")).toBe("https://meet.google.com/abc-defg-hij");
    expect(joinLabel(null, "Office")).toBe("In person");
  });
  it("only accepts real https calendar addresses", () => {
    expect(cleanFeedUrl("webcal://p01-caldav.icloud.com/published/2/abc")?.protocol).toBe("https:");
    expect(cleanFeedUrl("https://calendar.google.com/calendar/ical/x%40y.com/private-abc/basic.ics")?.hostname).toBe("calendar.google.com");
    expect(cleanFeedUrl("http://calendar.google.com/x.ics")).toBeNull();
    expect(cleanFeedUrl("https://127.0.0.1/x.ics")).toBeNull();
    expect(cleanFeedUrl("https://localhost/x.ics")).toBeNull();
    expect(cleanFeedUrl("https://user:pw@calendar.google.com/x.ics")).toBeNull();
    expect(cleanFeedUrl("https://calendar.google.com:8443/x.ics")).toBeNull();
    expect(cleanFeedUrl(42)).toBeNull();
  });
  it("stores the address encrypted and opens it with the same secret only", async () => {
    const url = "https://calendar.google.com/calendar/ical/x/private-abc/basic.ics";
    const sealed = await sealUrl({ TOKEN_SECRET: "s1" }, url);
    expect(sealed).not.toContain("private-abc");
    expect(await openUrl({ TOKEN_SECRET: "s1" }, sealed)).toBe(url);
    expect(await openUrl({ TOKEN_SECRET: "s2" }, sealed)).toBeNull();
  });
  it("gives each occurrence its own stable room", async () => {
    const a = await calendarRoomCode("yash@curanostics.health", "standup@x@1");
    expect(a).toMatch(/^c-[a-z2-7]{12}$/);
    expect(await calendarRoomCode("yash@curanostics.health", "standup@x@1")).toBe(a);
    expect(await calendarRoomCode("yash@curanostics.health", "standup@x@2")).not.toBe(a);
  });
});
