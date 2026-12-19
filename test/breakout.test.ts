import { describe, expect, it } from "vitest";
import { cleanPlan, splitIntoRooms } from "../src/shared/breakout";

describe("breakout rooms", () => {
  it("spreads people evenly", () => {
    const a = splitIntoRooms(["a", "b", "c", "d", "e"], 2, () => 0.5);
    const sizes = [0, 1].map((i) => Object.values(a).filter((x) => x === i).length);
    expect(sizes.sort()).toEqual([2, 3]);
    expect(Object.keys(a).sort()).toEqual(["a", "b", "c", "d", "e"]);
  });
  it("only accepts sane plans for people in the call", () => {
    expect(cleanPlan({ count: 1, assign: { a: 0 } }, ["a"])).toBeNull();
    expect(cleanPlan({ count: 11, assign: { a: 0 } }, ["a"])).toBeNull();
    expect(cleanPlan({ count: 2, assign: { a: 5, ghost: 0 } }, ["a"])).toBeNull();
    expect(cleanPlan({ count: 2, assign: { a: 1, b: 0, ghost: 0 } }, ["a", "b"])).toEqual({ count: 2, assign: { a: 1, b: 0 } });
  });
});
