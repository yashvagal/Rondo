import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({ DurableObject: class {} }));

const { authUrl, cleanClient, emailFromIdToken, makeState, mapGoogleEvents, parseLink, readState, GOOGLE_SCOPE, GOOGLE_PREFIX } = await import("../src/worker/google");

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
    expect(u.searchParams.get("scope")).toBe(`openid email ${GOOGLE_SCOPE}`);
    expect(GOOGLE_SCOPE).toContain("readonly");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("state")).toBe("st");
  });
});

describe("state", () => {
  it("round-trips and binds the host and nonce", async () => {
    const s = await makeState(SECRET, "yash@curanostics.health", "n1", 1000);
    expect(await readState(SECRET, s, 1001)).toEqual({ e: "yash@curanostics.health", n: "n1" });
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
  it("ignores a non-https link", () => {
    const [e] = mapGoogleEvents([{ id: "x", summary: "x", start: { dateTime: "2026-12-11T14:00:00Z" }, hangoutLink: "javascript:alert(1)" }]);
    expect(e.joinUrl).toBeNull();
  });
});
