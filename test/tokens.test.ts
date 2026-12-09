import { describe, expect, it } from "vitest";
import { ROOM_CODE_RE, callaRoomCode, newRoomCode, signToken, verifyToken } from "../src/worker/tokens";

const S = "test-secret-0123456789";
const base = { r: "abc-def-ghk", p: "g123", n: "Ana", role: "guest" as const };

describe("tokens", () => {
  it("round trips", async () => {
    const t = await signToken(S, { ...base, exp: 2_000_000_000 });
    expect((await verifyToken(S, t, 1_900_000_000))?.n).toBe("Ana");
  });
  it("rejects a tampered body", async () => {
    const t = await signToken(S, { ...base, exp: 2_000_000_000 });
    const [body, sig] = t.split(".");
    const forged = btoa(JSON.stringify({ ...base, role: "host", exp: 2_000_000_000 })).replace(/=+$/, "");
    expect(await verifyToken(S, `${forged}.${sig}`, 1)).toBeNull();
    expect(await verifyToken(S, `${body}.x${sig.slice(1)}`, 1)).toBeNull();
  });
  it("rejects expired and wrong-secret tokens", async () => {
    const t = await signToken(S, { ...base, exp: 100 });
    expect(await verifyToken(S, t, 101)).toBeNull();
    const t2 = await signToken("other-secret", { ...base, exp: 2_000_000_000 });
    expect(await verifyToken(S, t2, 1)).toBeNull();
    expect(await verifyToken(S, "", 1)).toBeNull();
    expect(await verifyToken(S, "nodot", 1)).toBeNull();
  });
  it("makes valid room codes", async () => {
    for (let i = 0; i < 50; i++) expect(ROOM_CODE_RE.test(newRoomCode())).toBe(true);
    const c = await callaRoomCode("9DdX2ft4Gxk3R9sVQ7qPZa");
    expect(c).toMatch(/^c-[a-z2-7]{12}$/);
    expect(ROOM_CODE_RE.test(c)).toBe(true);
    expect(await callaRoomCode("9DdX2ft4Gxk3R9sVQ7qPZa")).toBe(c);
    expect(await callaRoomCode("other")).not.toBe(c);
    // Fixed vector shared with Calla's video adapter: both sides must produce this.
    expect(await callaRoomCode("test-uid-123")).toBe("c-zqd3kibzzff3");
  });
});
