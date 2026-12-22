// Breakout rooms: the host splits a call into smaller rooms and brings everyone back. Each breakout is an
// ordinary Rondo room (its own code and Room object) that knows its parent; people move with a token the
// main room signs for them, so nobody waits in a lobby.

export const MIN_ROOMS = 2;
export const MAX_ROOMS = 10;

export interface BreakoutPlan {
  count: number;
  assign: Record<string, number>; // pid -> room index; people left out stay in the main room
}

// Spreads people evenly over the rooms in a shuffled order. `rand` is injectable for tests.
export function splitIntoRooms(pids: string[], count: number, rand: () => number = Math.random): Record<string, number> {
  const order = [...pids];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const out: Record<string, number> = {};
  for (const [i, pid] of order.entries()) out[pid] = i % count;
  return out;
}

// What the room accepts from a host's "open rooms" message: a room count and a seat for people who are in
// the call now. Anything else is dropped.
export function cleanPlan(raw: unknown, present: string[]): BreakoutPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { count?: unknown; assign?: unknown };
  const count = Number(r.count);
  if (!Number.isInteger(count) || count < MIN_ROOMS || count > MAX_ROOMS) return null;
  const assign: Record<string, number> = {};
  if (r.assign && typeof r.assign === "object") {
    for (const [pid, v] of Object.entries(r.assign as Record<string, unknown>)) {
      const i = Number(v);
      if (present.includes(pid) && Number.isInteger(i) && i >= 0 && i < count) assign[pid] = i;
    }
  }
  return Object.keys(assign).length ? { count, assign } : null;
}

export const roomName = (i: number) => `Room ${i + 1}`;
