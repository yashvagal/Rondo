import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({ DurableObject: class {} }));

const { authUrl, cleanClient, cleanOrg, emailFromIdToken, makeState, mapGoogleEvents, parseLink, readState, GOOGLE_SCOPE, GOOGLE_EDIT_SCOPE, GOOGLE_PREFIX } = await import("../src/worker/google");
const { pickAuto, pickRestorable, pickSwappable, restorePatch, roomEventId, withRondoLine, withoutRondoLine } = await import("../src/worker/gswap");

const SECRET = "test-secret-0123456789";
const ID = "123456789012-abcdefghijklmnop0123456789.apps.googleusercontent.com";

describe("Google client", () => {
  it("accepts a real-shaped client and rejects junk", () => {
    expect(cleanClient(` ${ID} `, "GOCSPX-abcdefghijklmnop_123")).toEqual({ id: ID, secret: "GOCSPX-abcdefghijklmnop_123" });
    expect(cleanClient("not-a-client", "GOCSPX-abcdefghijklmnop_123")).toBeNull();
    expect(cleanClient(ID, "short")).toBeNull();
    expect(cleanClient(ID, "has space in it 1234567")).toBeNull();
    expect(cleanClient(undefined, undefined)).toBeNull();
  });

  it("builds a read-only, offline sign-in link", () => {
    const u = new URL(authUrl({ PUBLIC_URL: "https://rondo.studiko.app" }, { id: ID, secret: "x" }, "st"));
    expect(u.origin).toBe("https://accounts.google.com");
    expect(u.searchParams.get("redirect_uri")).toBe("https://rondo.studiko.app/api/host/google/callback");
    expect(u.searchParams.get("scope")).toBe(`openid email ${GOOGLE_EDIT_SCOPE}`);
    expect(GOOGLE_SCOPE).toContain("readonly");
    expect(GOOGLE_EDIT_SCOPE).not.toContain("readonly");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("state")).toBe("st");
  });
});

describe("state", () => {
  it("round-trips and binds the host and nonce", async () => {
    const s = await makeState(SECRET, "yash@curanostics.health", "n1", 1000);
    expect(await readState(SECRET, s, 1001)).toEqual({ e: "yash@curanostics.health", n: "n1" });
    const n = await makeState(SECRET, "yash@nightingalesolution.com", "n2", 1000, "nightingalesolution.com");
    expect(await readState(SECRET, n, 1001)).toEqual({ e: "yash@nightingalesolution.com", n: "n2", o: "nightingalesolution.com" });
    expect(cleanOrg("evil.com")).toBe("curanostics.health");
  });
  it("rejects expired, tampered or foreign state", async () => {
    const s = await makeState(SECRET, "a@b.co", "n1", 1000);
    expect(await readState(SECRET, s, 1000 + 16 * 60)).toBeNull();
    expect(await readState("other-secret-0123456789", s, 1001)).toBeNull();
    const [body, sig] = s.split(".");
    const forged = btoa(JSON.stringify({ e: "evil@x.co", n: "n1", x: 99999 })).replace(/=+$/, "");
    expect(await readState(SECRET, `${forged}.${sig}`, 1001)).toBeNull();
    expect(await readState(SECRET, `${body}.x${sig.slice(1)}`, 1001)).toBeNull();
    expect(await readState(SECRET, null, 1001)).toBeNull();
  });
});

describe("tokens and links", () => {
  it("reads the email from an id_token payload", () => {
    const payload = btoa(JSON.stringify({ email: "Yash@Curanostics.Health", email_verified: true })).replace(/=+$/, "");
    expect(emailFromIdToken(`h.${payload}.s`)).toBe("yash@curanostics.health");
    const unverified = btoa(JSON.stringify({ email: "a@b.co", email_verified: false }));
    expect(emailFromIdToken(`h.${unverified}.s`)).toBeNull();
    expect(emailFromIdToken("garbage")).toBeNull();
  });
  it("tells a Google link from an iCal address", () => {
    expect(parseLink(`${GOOGLE_PREFIX}{"e":"a@b.co","rt":"r1"}`)).toEqual({ email: "a@b.co", refreshToken: "r1" });
    expect(parseLink(`${GOOGLE_PREFIX}{"e":"a@b.co","rt":"r1","o":"nightingalesolution.com","w":1}`)).toEqual({ email: "a@b.co", refreshToken: "r1", org: "nightingalesolution.com", canEdit: true });
    expect(parseLink("https://calendar.google.com/calendar/ical/x/basic.ics")).toBeNull();
    expect(parseLink(`${GOOGLE_PREFIX}not json`)).toBeNull();
  });
});

describe("mapGoogleEvents", () => {
  it("keeps real meetings, drops cancelled, declined and status blocks, and finds the video link", () => {
    const out = mapGoogleEvents([
      { id: "b", summary: "Design review", start: { dateTime: "2026-12-11T15:00:00Z" }, end: { dateTime: "2026-12-11T15:30:00Z" }, hangoutLink: "https://meet.google.com/abc-defg-hij" },
      { id: "a", summary: "Standup", start: { dateTime: "2026-12-11T14:00:00Z" }, end: { dateTime: "2026-12-11T14:15:00Z" }, description: "Join https://zoom.us/j/123456789." },
      { id: "c", status: "cancelled", start: { dateTime: "2026-12-11T16:00:00Z" } },
      { id: "d", summary: "Declined", start: { dateTime: "2026-12-11T17:00:00Z" }, attendees: [{ self: true, responseStatus: "declined" }] },
      { id: "e", eventType: "outOfOffice", start: { dateTime: "2026-12-11T18:00:00Z" } },
      { id: "f", start: { date: "2026-12-12" }, end: { date: "2026-12-13" } },
      { id: "g", summary: "Teams", start: { dateTime: "2026-12-11T19:00:00Z" }, conferenceData: { entryPoints: [{ entryPointType: "phone", uri: "tel:+1" }, { entryPointType: "video", uri: "https://teams.microsoft.com/l/meetup-join/x" }] } },
      { summary: "no id", start: { dateTime: "2026-12-11T20:00:00Z" } },
    ]);
    expect(out.map((e) => e.uid)).toEqual(["a", "b", "g", "f"]);
    expect(out[0].joinUrl).toBe("https://zoom.us/j/123456789");
    expect(out[1].joinUrl).toBe("https://meet.google.com/abc-defg-hij");
    expect(out[2].joinUrl).toBe("https://teams.microsoft.com/l/meetup-join/x");
    expect(out[3]).toMatchObject({ allDay: true, title: "Busy" });
    expect(out[0].id).toBe(`a@${Date.parse("2026-12-11T14:00:00Z")}`);
  });

  it("gives every occurrence of a repeating meeting the same series id", () => {
    const out = mapGoogleEvents([
      { id: "w_20261221T140000Z", recurringEventId: "w", summary: "Weekly", start: { dateTime: "2026-12-21T14:00:00Z" }, end: { dateTime: "2026-12-21T14:30:00Z" } },
      { id: "w_20261228T140000Z", recurringEventId: "w", summary: "Weekly", start: { dateTime: "2026-12-28T14:00:00Z" }, end: { dateTime: "2026-12-28T14:30:00Z" } },
      { id: "solo", summary: "Once", start: { dateTime: "2026-12-22T14:00:00Z" }, end: { dateTime: "2026-12-22T14:30:00Z" } },
    ]);
    expect(out.map((e) => e.series)).toEqual(["series:w", `solo@${Date.parse("2026-12-22T14:00:00Z")}`, "series:w"]);
  });
  it("ignores a non-https link", () => {
    const [e] = mapGoogleEvents([{ id: "x", summary: "x", start: { dateTime: "2026-12-11T14:00:00Z" }, hangoutLink: "javascript:alert(1)" }]);
    expect(e.joinUrl).toBeNull();
  });
});

describe("swap Meet for Rondo", () => {
  const owners = ["yash@curanostics.health", "yash@nightingalesolution.com"];
  const meet = { conferenceData: { conferenceSolution: { key: { type: "hangoutsMeet" } } } };
  it("offers only timed Meet events this account organizes, guests first", () => {
    const out = pickSwappable(
      [
        { id: "solo1", summary: "Placeholder", start: { dateTime: "2027-01-12T15:00:00Z" }, organizer: { self: true }, attendees: [{ email: "yash@curanostics.health", self: true }, { email: "Yash@NightingaleSolution.com" }], ...meet },
        { id: "chris1", summary: "Mentorship", start: { dateTime: "2026-12-21T14:00:00Z" }, recurrence: ["RRULE:FREQ=WEEKLY"], organizer: { self: true }, attendees: [{ email: "chris@x.com" }, { email: "room@r", resource: true }], hangoutLink: "https://meet.google.com/a" },
        { id: "theirs1", summary: "Their call", start: { dateTime: "2026-12-21T16:00:00Z" }, organizer: { email: "x@y.com" }, ...meet },
        { id: "zoom1", summary: "Zoom", start: { dateTime: "2026-12-21T17:00:00Z" }, organizer: { self: true } },
        { id: "allday1", summary: "Trip", start: { date: "2026-12-22" }, organizer: { self: true }, ...meet },
        { id: "gone1", status: "cancelled", start: { dateTime: "2026-12-21T18:00:00Z" }, organizer: { self: true }, ...meet },
        { id: "Bad-Id", start: { dateTime: "2026-12-21T18:00:00Z" }, organizer: { self: true }, ...meet },
      ],
      owners,
    );
    expect(out.map((e) => [e.id, e.guests, e.recurring])).toEqual([
      ["chris1", 1, true],
      ["solo1", 0, false],
    ]);
  });
  it("swaps automatically only invites made after it was turned on, each once", () => {
    const [made] = pickSwappable([{ id: "newone1", created: "2026-12-19T08:00:00Z", start: { dateTime: "2027-01-05T15:00:00Z" }, organizer: { self: true }, ...meet }], owners);
    expect(made.created).toBe(Date.parse("2026-12-19T08:00:00Z"));
    const [noDate] = pickSwappable([{ id: "oldone1", start: { dateTime: "2027-01-05T15:00:00Z" }, organizer: { self: true }, ...meet }], owners);
    expect(noDate.created).toBe(0);
    const since = Date.parse("2026-12-19T07:00:00Z");
    const ev = (id: string, created: number) => ({ id, title: id, start: 1, recurring: false, guests: 1, created });
    const list = [ev("before", since - 1), ev("after", since + 1), ev("again", since + 5), ev("unknown", 0)];
    expect(pickAuto(list, since, new Set(["again"])).map((e) => e.id)).toEqual(["after"]);
    expect(pickAuto(Array.from({ length: 30 }, (_, i) => ev(`e${i}`, since + i)), since, new Set()).length).toBe(20);
  });
  it("keys rooms like the home page does and adds one Rondo line", () => {
    expect(roomEventId({ id: "chris1", start: 5, recurring: true })).toBe("series:chris1");
    expect(roomEventId({ id: "solo1", start: 5, recurring: false })).toBe("solo1@5");
    const url = "https://rondo.studiko.app/r/abcdefghijkl";
    expect(withRondoLine("Agenda", url)).toBe(`Join on Rondo: ${url}\n\nAgenda`);
    expect(withRondoLine(`Join on Rondo: ${url}`, url)).toBe(`Join on Rondo: ${url}`);
    expect(withRondoLine(undefined, url)).toBe(`Join on Rondo: ${url}`);
  });
});

describe("back to Google Meet", () => {
  const PUB = "https://rondo.studiko.app";
  const url = `${PUB}/r/abc-def-ghk`;
  it("takes out exactly the line the swap added", () => {
    expect(withoutRondoLine(withRondoLine("Agenda: budget", url), PUB)).toBe("Agenda: budget");
    expect(withoutRondoLine(withRondoLine("", url), PUB)).toBe("");
    expect(withoutRondoLine(`Notes\nSee ${url} too`, PUB)).toBe(`Notes\nSee ${url} too`);
    expect(withoutRondoLine("Join on Rondo: https://example.com/r/abc-def-ghk", PUB)).toBe("Join on Rondo: https://example.com/r/abc-def-ghk");
  });
  it("takes Calla's Where line with the Rondo link out, and nothing else", () => {
    const calla = `What:\nTalk about Nightingale\n\nWhere:\n${url}\n\nDescription:\nHello`;
    expect(withoutRondoLine(calla, PUB)).toBe("What:\nTalk about Nightingale\n\nDescription:\nHello");
    expect(withoutRondoLine("Where:\nOur office", PUB)).toBe("Where:\nOur office");
  });
  it("changes only what still needs changing", () => {
    const meet = { hangoutLink: "https://meet.google.com/x" };
    expect(restorePatch({ ...meet, location: "", description: "Agenda" }, PUB)).toBeNull();
    expect(restorePatch({ ...meet, description: `Where:\n${url}` }, PUB)).toEqual({ description: "" });
    const p = restorePatch({ location: url, description: "Agenda" }, PUB) as Record<string, unknown>;
    expect(p.location).toBe("");
    expect(p.description).toBeUndefined();
    expect(p.conferenceData).toBeTruthy();
  });
  it("picks only our own upcoming invites that point at Rondo and have no Meet", () => {
    const base = { id: "abcde12345", status: "confirmed", organizer: { self: true }, location: url };
    const picks = pickRestorable(
      [
        base,
        { ...base, id: "fromnotes1", location: "", description: `Join on Rondo: ${url}` },
        { ...base, id: "theirs1234", organizer: { self: false } },
        { ...base, id: "hasmeet123", hangoutLink: "https://meet.google.com/x", location: "" },
        { ...base, id: "meetleft12", hangoutLink: "https://meet.google.com/x" },
        { ...base, id: "cancelled1", status: "cancelled" },
        { ...base, id: "elsewhere1", location: "https://zoom.us/j/1" },
        { ...base, id: "bad id!" },
      ],
      PUB,
    ).map((e) => e.id);
    expect(picks).toEqual(["abcde12345", "fromnotes1", "meetleft12"]);
  });
});
