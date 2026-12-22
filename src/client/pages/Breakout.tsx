import { DoorOpen, LogIn, Send, Shuffle, Users } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { MAX_ROOMS, MIN_ROOMS, roomName, splitIntoRooms } from "../../shared/breakout";
import { type RoomSocket, backTo } from "../room/useRoomSocket";
import "./breakout.css";

// Hosts split the call into rooms here. People are spread evenly at random; any seat can be changed before
// opening, and a host can stay in the main room by picking "Main room".
export function BreakoutTab({ rs, selfPid }: { rs: RoomSocket; selfPid: string }) {
  const open = rs.room?.breakout ?? null;
  const people = rs.people;
  const [count, setCount] = useState(2);
  const [seed, setSeed] = useState(0);
  const others = people.filter((p) => p.pid !== selfPid).map((p) => p.pid);
  // Keyed on who is here, so a state update (someone unmuting) doesn't reshuffle the rooms.
  const othersKey = [...others].sort().join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `seed` is the Shuffle button: changing it must recompute the split
  const auto = useMemo(() => splitIntoRooms(othersKey ? othersKey.split(",") : [], count), [othersKey, count, seed]);
  const [edits, setEdits] = useState<Record<string, number>>({});
  const [say, setSay] = useState("");
  const seatOf = (pid: string) => (pid in edits ? edits[pid] : pid === selfPid ? -1 : (auto[pid] ?? -1));

  if (open) {
    const send = (e: FormEvent) => {
      e.preventDefault();
      if (!say.trim()) return;
      rs.send({ t: "breakout", op: "say", text: say });
      setSay("");
    };
    return (
      <>
        <section className="set-section">
          <strong className="bo-head">
            <DoorOpen size={16} /> {open.rooms.length} breakout rooms are open
          </strong>
          {open.rooms.map((r) => (
            <div className="bo-room" key={r.code}>
              <div className="bo-room-main">
                <b>{r.name}</b>
                <span className="small muted">{r.names.length ? r.names.join(", ") : "Nobody assigned"}</span>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => rs.send({ t: "breakout", op: "visit", code: r.code })}>
                <LogIn size={14} /> Join
              </button>
            </div>
          ))}
        </section>
        <form className="acts-row" onSubmit={send}>
          <label className="sr-only" htmlFor="bo-say">
            Message to all rooms
          </label>
          <input id="bo-say" className="input bo-say" value={say} maxLength={140} placeholder="Message to all rooms" onChange={(e) => setSay(e.target.value)} />
          <button className="btn btn-sm" type="submit" disabled={!say.trim()} aria-label="Send to all rooms">
            <Send size={14} />
          </button>
        </form>
        <button type="button" className="btn btn-danger" onClick={() => rs.send({ t: "breakout", op: "close" })}>
          Close rooms and bring everyone back
        </button>
      </>
    );
  }

  if (others.length < 2) {
    return (
      <div className="panel-empty">
        <span className="empty-ring">
          <Users size={26} />
        </span>
        <p className="muted">Breakout rooms need at least two other people in the call.</p>
      </div>
    );
  }

  const plan: Record<string, number> = {};
  for (const p of people) {
    const s = seatOf(p.pid);
    if (s >= 0) plan[p.pid] = s;
  }
  return (
    <>
      <section className="set-section">
        <div className="acts-row">
          <label className="small muted" htmlFor="bo-count">
            Rooms
          </label>
          <select id="bo-count" className="input bo-count" value={count} onChange={(e) => (setCount(Number(e.target.value)), setEdits({}))}>
            {Array.from({ length: Math.min(MAX_ROOMS, others.length) - MIN_ROOMS + 1 }, (_, i) => MIN_ROOMS + i).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          <span className="grow" />
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => (setSeed((s) => s + 1), setEdits({}))}>
            <Shuffle size={14} /> Shuffle
          </button>
        </div>
        {people.map((p) => (
          <div className="bo-person" key={p.pid}>
            <span className="bo-name">{p.pid === selfPid ? `${p.name} (you)` : p.name}</span>
            <select className="input bo-pick" aria-label={`Room for ${p.name}`} value={seatOf(p.pid)} onChange={(e) => setEdits((x) => ({ ...x, [p.pid]: Number(e.target.value) }))}>
              <option value={-1}>Main room</option>
              {Array.from({ length: count }, (_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the room number is the option's identity
                <option key={i} value={i}>
                  {roomName(i)}
                </option>
              ))}
            </select>
          </div>
        ))}
      </section>
      <p className="small muted bo-note">Everyone moves at once and comes back when you close the rooms. Polls, the whiteboard and chat stay in the main room.</p>
      <button type="button" className="btn btn-primary" onClick={() => rs.send({ t: "breakout", op: "open", plan: { count, assign: plan } })} disabled={!Object.keys(plan).length}>
        <DoorOpen size={16} /> Open {count} rooms
      </button>
    </>
  );
}

// Shown in a breakout room: where you are and the way back.
export function BreakoutPill({ rs }: { rs: RoomSocket }) {
  const parent = rs.room?.parent;
  if (!parent) return null;
  const here = rs.room?.title?.split(" · ").pop() ?? "Breakout room";
  return (
    <div className="bo-pill" role="status">
      <DoorOpen size={15} aria-hidden="true" /> {here}
      <button type="button" className="btn btn-sm" onClick={() => (rs.leave(), backTo(parent.code))}>
        Back to main room
      </button>
    </div>
  );
}
