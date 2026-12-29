// The People tab and the menu for one person (also used on video tiles): private message, spotlight for
// everyone, ask to unmute, mute, lower hand, co-host and remove.
import { Check, Copy, Crown, Hand, MessageSquare, Mic, MicOff, MoreVertical, Search, Star, StarOff, UserCog, UserMinus, VideoOff, X } from "lucide-react";
import { type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { roomLink } from "../api";
import { Avatar } from "../components/Tile";
import type { PersonView } from "../room/types";
import type { RoomSocket } from "../room/useRoomSocket";
import "./controls.css";

export function CopyRoomLink({ code }: { code: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button"
      className="btn btn-sm btn-primary"
      style={{ width: "100%" }}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(roomLink(code));
          setDone(true);
          setTimeout(() => setDone(false), 1800);
        } catch {}
      }}
    >
      {done ? <Check size={16} /> : <Copy size={16} />} {done ? "Copied" : "Copy the invite link"}
    </button>
  );
}

const waitedFor = (since: number) => {
  const min = Math.floor((Date.now() - since) / 60_000);
  return min < 1 ? "Just now" : min === 1 ? "Waiting 1 min" : `Waiting ${min} min`;
};

// Closes a menu when you click or tap anywhere outside it.
export function useOutside<T extends HTMLElement>(open: boolean, close: () => void) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element;
      // A menu shown in a floating layer (see FloatingMenu in Call.tsx) counts as inside.
      if (ref.current && !ref.current.contains(t) && !t.closest?.("[data-floating-menu]")) close();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open, close]);
  return ref;
}

// Arrow keys, Home and End move between items; Escape closes (the WAI-ARIA menu pattern).
function menuKeys(close: () => void) {
  return (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => (e.preventDefault(), items[(n + items.length) % items.length]?.focus());
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
    else if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), close());
  };
}

// A person menu would be cut off by a tile's rounded clipping or the People panel's scrolling list, so it is
// drawn in a layer above the whole call, next to its button, and moved so it always fits on screen (below the
// button, or above when there is no room, never past either edge). `align="end"` lines up the right edges.
export function FloatingMenu({ anchor, align = "start", children }: { anchor: HTMLElement | null; align?: "start" | "end"; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor?.getBoundingClientRect();
      const m = box.current?.getBoundingClientRect();
      if (!a || !m) return;
      const gap = 6;
      const left = Math.max(8, Math.min(align === "end" ? a.right - m.width : a.left, window.innerWidth - m.width - 8));
      const below = a.bottom + gap;
      const top = below + m.height <= window.innerHeight - 8 ? below : Math.max(8, a.top - gap - m.height);
      setPos({ top, left });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor, align]);
  // Hidden until placed, so the menu's own focus-on-open can't land; do it once it is visible.
  useEffect(() => {
    const el = box.current;
    if (pos && el && !el.contains(document.activeElement)) el.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [pos]);
  return createPortal(
    <div ref={box} data-floating-menu="" className="floating-menu" style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, visibility: pos ? "visible" : "hidden" }}>
      {children}
    </div>,
    // Inside the call's main landmark (fixed position still escapes its clipping), so screen readers find it.
    document.querySelector("main") ?? document.body,
  );
}

export function PersonMenu(props: {
  p: PersonView;
  rs: RoomSocket;
  isHost: boolean;
  canChat: boolean;
  onMessage: (p: PersonView) => void;
  onDone: () => void;
  style?: CSSProperties;
}) {
  const { p, rs, isHost, onDone } = props;
  const spot = rs.room?.spotlight === p.pid;
  const act = (msg: Record<string, unknown>) => {
    rs.send(msg);
    onDone();
  };
  return (
    <div
      className="menu person-menu"
      role="menu"
      aria-label={`Options for ${p.name}`}
      style={props.style}
      ref={(el) => {
        if (el && !el.contains(document.activeElement)) el.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
      }}
      onKeyDown={menuKeys(onDone)}
    >
      {props.canChat && (
        <button type="button" role="menuitem" onClick={() => (props.onMessage(p), onDone())}>
          <MessageSquare size={18} /> Message privately
        </button>
      )}
      {isHost && (
        <>
          <button type="button" role="menuitem" onClick={() => act({ t: "spotlight", pid: spot ? null : p.pid })}>
            {spot ? <StarOff size={18} /> : <Star size={18} />} {spot ? "Remove spotlight" : "Spotlight for everyone"}
          </button>
          {p.mic ? (
            <button type="button" role="menuitem" onClick={() => act({ t: "mute", pid: p.pid })}>
              <MicOff size={18} /> Mute
            </button>
          ) : (
            <button type="button" role="menuitem" onClick={() => act({ t: "askUnmute", pid: p.pid })}>
              <Mic size={18} /> Ask to unmute
            </button>
          )}
          {p.hand ? (
            <button type="button" role="menuitem" onClick={() => act({ t: "lowerHand", pid: p.pid })}>
              <Hand size={18} /> Lower hand
            </button>
          ) : null}
          {(p.role !== "host" || p.cohost) && (
            <button type="button" role="menuitem" onClick={() => act({ t: "cohost", pid: p.pid, on: !p.cohost })}>
              <UserCog size={18} /> {p.cohost ? "Remove as co-host" : "Make co-host"}
            </button>
          )}
          {p.role !== "host" && (
            <button type="button" role="menuitem" className="danger" onClick={() => act({ t: "remove", pid: p.pid })}>
              <UserMinus size={18} /> Remove from call
            </button>
          )}
        </>
      )}
    </div>
  );
}

function PersonRow({ p, rs, isHost, you, handNo, canChat, onMessage }: { p: PersonView; rs: RoomSocket; isHost: boolean; you: boolean; handNo?: number; canChat: boolean; onMessage: (p: PersonView) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useOutside<HTMLDivElement>(open, () => setOpen(false));
  const btn = useRef<HTMLButtonElement>(null);
  const hasMenu = !you && (isHost || canChat);
  return (
    <div className={`person ${open ? "menu-open" : ""}`} ref={ref}>
      <Avatar name={p.name} seed={p.pid} />
      <div className="person-main">
        <div className="person-name">
          {p.name}
          {you ? <span className="muted"> (you)</span> : null}
        </div>
        {(p.role === "host" || rs.room?.spotlight === p.pid) && (
          <div className="person-sub role">
            {p.role === "host" && (
              <>
                <Crown size={12} aria-hidden="true" /> {p.cohost ? "Co-host" : "Host"}
              </>
            )}
            {rs.room?.spotlight === p.pid && (
              <>
                <Star size={12} aria-hidden="true" /> Spotlight
              </>
            )}
          </div>
        )}
      </div>
      <span className="person-icons">
        {handNo ? (
          <span className="hand-pill" title={`Hand raised, ${handNo} in line`}>
            <Hand size={13} aria-hidden="true" /> {handNo}
            <span className="sr-only">Hand raised</span>
          </span>
        ) : null}
        {!p.cam && <VideoOff size={16} aria-label="Camera off" />}
        {p.mic ? <Mic size={16} aria-label="Mic on" /> : <MicOff size={16} aria-label="Muted" className="is-muted" />}
      </span>
      {hasMenu && (
        <button ref={btn} type="button" className="icon-btn" onClick={() => setOpen((o) => !o)} aria-label={`Options for ${p.name}`} aria-expanded={open} title="More options">
          <MoreVertical className="icon" />
        </button>
      )}
      {open && (
        <FloatingMenu anchor={btn.current} align="end">
          <PersonMenu p={p} rs={rs} isHost={isHost} canChat={canChat} onMessage={onMessage} onDone={() => setOpen(false)} />
        </FloatingMenu>
      )}
    </div>
  );
}

export function PeoplePane({ rs, isHost, canChat, onMessage }: { rs: RoomSocket; isHost: boolean; canChat: boolean; onMessage: (p: PersonView) => void }) {
  const [q, setQ] = useState("");
  const room = rs.room;
  const hands = rs.people.filter((p) => p.hand).sort((a, b) => a.hand - b.hand);
  const handOrder = new Map(hands.map((p, i) => [p.pid, i + 1]));
  const needle = q.trim().toLowerCase();
  const people = rs.people.filter((p) => !needle || p.name.toLowerCase().includes(needle));
  return (
    <>
      <div className="panel-body">
        {rs.people.length > 6 && (
          <label className="search">
            <Search size={16} aria-hidden="true" />
            <span className="sr-only">Find someone</span>
            <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find someone" />
          </label>
        )}
        {isHost && rs.lobby.length > 0 && (
          <section className="lobby-card" aria-label="Waiting to join">
            <div className="lobby-head">
              <span className="group-label">Waiting to join · {rs.lobby.length}</span>
              {rs.lobby.length > 1 && (
                <button type="button" className="btn btn-sm btn-primary" onClick={() => rs.send({ t: "admitAll" })}>
                  Let everyone in
                </button>
              )}
            </div>
            {rs.lobby.map((l) => (
              <div className="person" key={l.pid}>
                <Avatar name={l.name} seed={l.pid} />
                <div className="person-main">
                  <div className="person-name">{l.name}</div>
                  <div className="person-sub">{waitedFor(l.since)}</div>
                  {l.note && <div className="lobby-note">"{l.note}"</div>}
                </div>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => rs.send({ t: "admit", pid: l.pid })}>
                  Let in
                </button>
                <button type="button" className="icon-btn" onClick={() => rs.send({ t: "deny", pid: l.pid })} aria-label={`Don't let ${l.name} in`} title="Don't let in">
                  <X className="icon" />
                </button>
              </div>
            ))}
          </section>
        )}
        {hands.length > 0 && (
          <div className="hands-head">
            <span className="group-label">
              <Hand size={13} aria-hidden="true" /> Raised hands · {hands.length}
            </span>
            {isHost && (
              <button type="button" className="btn btn-sm" onClick={() => rs.send({ t: "lowerAll" })}>
                Lower all
              </button>
            )}
          </div>
        )}
        <div className="group-label">In the call · {rs.people.length}</div>
        <div className="people-list">
          {people.map((p) => (
            <PersonRow key={p.pid} p={p} rs={rs} isHost={isHost} you={p.pid === rs.you?.pid} handNo={handOrder.get(p.pid)} canChat={canChat} onMessage={onMessage} />
          ))}
          {people.length === 0 && <p className="small muted">No one by that name.</p>}
        </div>
      </div>
      <div className="panel-foot people-foot">
        <CopyRoomLink code={room?.code ?? ""} />
        <p className="small muted">
          {room?.locked ? "The meeting is locked. No one new can join." : room?.waiting ? "New people wait until a host lets them in." : "Anyone with the link joins right away."}
        </p>
      </div>
    </>
  );
}
