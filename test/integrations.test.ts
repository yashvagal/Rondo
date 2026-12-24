import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { cairnRow, shouldLog } from "../src/worker/cairn";
import { callaHookSecret, parseBooking, signatureOk } from "../src/worker/calla";
import { isAdmin, isHost, isPrivateOwner, ownersFor, parseHosts } from "../src/worker/hosts";

vi.mock("cloudflare:workers", () => ({ DurableObject: class {} }));

const LIST = "yashvagal@gmail.com, yash@nightingalesolution.com,@nightingalesolution.com,bad,@nope";

describe("hosts", () => {
  const h = parseHosts(LIST);
  it("parses addresses and domains", () => {
    expect(h.emails).toEqual(["yashvagal@gmail.com", "yash@nightingalesolution.com"]);
    expect(h.domains).toEqual(["nightingalesolution.com"]);
  });
  it("lets the whole domain host but keeps admins exact", () => {
    expect(isHost(h, "Gokul@NightingaleSolution.com")).toBe(true);
    expect(isHost(h, "someone@nightingalesolution.com.evil.io")).toBe(false);
    expect(isHost(h, "someone@gmail.com")).toBe(false);
    expect(isAdmin(h, "gokul@nightingalesolution.com")).toBe(false);
    expect(isAdmin(h, "YASHVAGAL@gmail.com")).toBe(true);
  });
  it("gives admins every admin address and others only their own", () => {
    expect(ownersFor(h, "yash@nightingalesolution.com")).toEqual(h.emails);
    expect(ownersFor(h, "Gokul@nightingalesolution.com")).toEqual(["gokul@nightingalesolution.com"]);
  });
  it("an empty list lets nobody in", () => {
    expect(isHost(parseHosts(""), "yashvagal@gmail.com")).toBe(false);
  });
  it("marks Nightingale and Curanostics owners private", () => {
    expect(isPrivateOwner("yash@nightingalesolution.com")).toBe(true);
    expect(isPrivateOwner("yash@curanostics.health")).toBe(true);
    expect(isPrivateOwner("yashvagal@gmail.com")).toBe(false);
    expect(isPrivateOwner(null)).toBe(false);
    expect(isPrivateOwner("Curanostics@gmail.com")).toBe(true);
    expect(isPrivateOwner("studiupapp@gmail.com")).toBe(false);
  });
  it("makes every address in the live host list an admin", async () => {
    const { readFileSync } = await import("node:fs");
    const raw = /"HOST_EMAILS":\s*"([^"]+)"/.exec(readFileSync("wrangler.jsonc", "utf8"))?.[1] ?? "";
    const list = parseHosts(raw);
    for (const e of ["yashvagal@gmail.com", "yash.vagal@gmail.com", "yash@nightingalesolution.com", "yash@curanostics.health", "yash@studiko.app", "studiupapp@gmail.com", "quackcodedev@gmail.com", "gethelixwealth@gmail.com", "studikosupport@gmail.com", "curanostics@gmail.com"])
      expect(isAdmin(list, e)).toBe(true);
    expect(isAdmin(list, "someone@nightingalesolution.com")).toBe(false);
    expect(isHost(list, "someone@nightingalesolution.com")).toBe(true);
  });
});

const PUB = "https://rondo.studiko.app";
const payload = (over: Record<string, unknown> = {}, ev = "BOOKING_CREATED") => ({
  triggerEvent: ev,
  createdAt: "2026-12-10T15:00:00.000Z",
  payload: {
    uid: "abc123",
    title: "Intro call",
    startTime: "2026-12-11T15:00:00.000Z",
    endTime: "2026-12-11T15:30:00.000Z",
    organizer: { email: "YashVagal@gmail.com", name: "Yash" },
    attendees: [{ name: "Ana Lima", email: "ana@example.com" }],
    location: "integrations:google:meet",
    videoCallData: { url: "https://meet.google.com/abc-defg-hij" },
    ...over,
  },
});

describe("calla webhook", () => {
  it("checks Calla's signature on the raw body", async () => {
    const secret = await callaHookSecret({ TOKEN_SECRET: "s3cret" });
    const body = JSON.stringify(payload());
    const sig = createHmac("sha256", secret).update(body).digest("hex");
    expect(await signatureOk(secret, body, sig)).toBe(true);
    expect(await signatureOk(secret, `${body} `, sig)).toBe(false);
    expect(await signatureOk(secret, body, null)).toBe(false);
    expect(await signatureOk(secret, body, "00")).toBe(false);
  });
  it("keeps names but never attendee emails", () => {
    const b = parseBooking(payload(), PUB)!;
    expect(b.organizerEmail).toBe("yashvagal@gmail.com");
    expect(b.attendees).toEqual(["Ana Lima"]);
    expect(JSON.stringify(b)).not.toContain("ana@example.com");
    expect(b.joinUrl).toBe("https://meet.google.com/abc-defg-hij");
    expect(b.roomFromLink).toBeNull();
    expect(b.status).toBe("accepted");
  });
  it("reads the room from a Rondo link and maps statuses", () => {
    const b = parseBooking(payload({ videoCallData: { url: `${PUB}/r/c-zqd3kibzzff3` }, rescheduleUid: "old1" }, "BOOKING_RESCHEDULED"), PUB)!;
    expect(b.roomFromLink).toBe("c-zqd3kibzzff3");
    expect(b.rescheduleUid).toBe("old1");
    expect(parseBooking(payload({}, "BOOKING_CANCELLED"), PUB)?.status).toBe("cancelled");
    expect(parseBooking(payload({}, "BOOKING_REQUESTED"), PUB)?.status).toBe("pending");
  });
  it("ignores pings, other events and broken payloads", () => {
    expect(parseBooking({ triggerEvent: "PING", payload: {} }, PUB)).toBeNull();
    expect(parseBooking(payload({}, "MEETING_ENDED"), PUB)).toBeNull();
    expect(parseBooking(payload({ startTime: "soon" }), PUB)).toBeNull();
    expect(parseBooking(payload({ videoCallData: { url: "javascript:alert(1)" }, location: "x" }), PUB)?.joinUrl).toBeNull();
  });
});

describe("cairn log", () => {
  const base = { code: "abc-def-ghk", title: "Design review", kind: "named", owner: "yashvagal@gmail.com", startedAt: 0, endedAt: 30 * 60_000, names: ["Yash Vagal", "Ana Lima"], recorded: true };
  it("logs real calls only", () => {
    expect(shouldLog(base)).toBe(true);
    expect(shouldLog({ ...base, names: ["Yash"] })).toBe(false);
    expect(shouldLog({ ...base, endedAt: 60_000 })).toBe(false);
  });
  it("writes first names, minutes and a recordings link", () => {
    const row = cairnRow(base, PUB);
    expect(row).toMatchObject({ Meeting: "Design review", When: "1970-01-01", Minutes: 30, People: "Yash, Ana", Kind: "Named", Recording: `${PUB}/#recordings` });
  });
});
