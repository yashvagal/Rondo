import {
  Captions,
  Check,
  Circle,
  Copy,
  DoorOpen,
  Hand,
  Info,
  LayoutGrid,
  Lock,
  LockOpen,
  Maximize,
  MessageSquare,
  Mic,
  MicOff,
  Minimize,
  MonitorDown,
  MonitorUp,
  MoreVertical,
  PhoneOff,
  PenLine,
  PictureInPicture2,
  Settings,
  Shapes,
  ShieldCheck,
  Smile,
  Star,
  Users,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { filter, merge, take, takeUntil, timer } from "rxjs";
import { type Seat, api, clearSeat } from "../api";
import { unlockAudio, useRemoteAudio } from "../components/AudioOut";
import { BrandMark } from "../components/Brand";
import { type Rid, Tile, usePulledVideo, useStageVideo } from "../components/Tile";
import { useActiveSpeaker } from "../components/useAudioLevel";
import { chatSound$, dataSaver$, knockSound$, view$ } from "../media/callPrefs";
import { playChime } from "../media/chime";
import { mediaDiag$ } from "../media/stats";
import type { Local } from "../media/local";
import { type StageItem, arrange, gridFor } from "../room/layout";
import { useCall } from "../room/useCall";
import { type RoomSocket, useRoomSocket } from "../room/useRoomSocket";
import type { Allow, PersonView } from "../room/types";
import { ActivitiesPane, TimerPill, pendingPolls } from "./Activities";
import { BreakoutPill } from "./Breakout";
import { AdjustView, Clock, Ctl, DeviceMenu, MeetingInfo, SplitCtl } from "./CallBar";
import { MutedNudge, SignalIcon, TalkTime, useMutedNudge, usePushToTalk } from "./CallExtras";
import { ChatPane, MOD, type PanelKind, PanelShell, SettingsPane } from "./CallPanels";
import { InkLayer } from "./Ink";
import { useLocalRecording } from "./LocalRec";
import { Preview, Switch, useObs } from "./Join";
import { PeoplePane, PersonMenu, useOutside } from "./PeoplePane";
import { PipView, pipSupported, usePip } from "./Pip";
import type { PartyTracks } from "partytracks/client";

const REACTIONS = ["👏", "😂", "❤️", "👍", "🎉", "😮", "🤔", "🙌"];

// A tile's menu would be cut off by the tile's rounded clipping, so it is drawn in a layer above the whole
// call, next to its button, and moved so it always fits on screen (below the button, or above when there is
// no room, never past the right edge).
function FloatingMenu({ anchor, children }: { anchor: HTMLElement | null; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor?.getBoundingClientRect();
      const m = box.current?.getBoundingClientRect();
      if (!a || !m) return;
      const gap = 6;
      const left = Math.max(8, Math.min(a.left, window.innerWidth - m.width - 8));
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
  }, [anchor]);
  // Hidden until placed, so the menu's own focus-on-open can't land; do it once it is visible.
  useEffect(() => {
    const el = box.current;
    if (pos && el && !el.contains(document.activeElement)) el.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [pos]);
  return createPortal(
    <div ref={box} data-floating-menu="" className="floating-menu" style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, visibility: pos ? "visible" : "hidden" }}>
      {children}
    </div>,
    document.body,
  );
}

function useBox<T extends HTMLElement>() {
  const [box, setBox] = useState({ w: 800, h: 500 });
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    ro.current?.disconnect();
    if (!el) return;
    const r = el.getBoundingClientRect();
    setBox({ w: r.width, h: r.height });
    ro.current = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.current.observe(el);
  }, []);
  return [ref, box] as const;
}

const ridFor = (w: number): Rid => (w >= 560 ? "h" : w >= 260 ? "m" : "l");

function RemoteTile(props: {
  p: PersonView;
  pt: PartyTracks | null;
  audio: MediaStreamTrack | null;
  width: number;
  screen?: boolean;
  pinned: boolean;
  onPin?: () => void;
  fill?: boolean;
  menu?: (close: () => void) => ReactNode;
}) {
  const { p, pt, screen } = props;
  const meta = screen ? p.tracks.screen : p.tracks.cam;
  const saver = useObs(dataSaver$, dataSaver$.value);
  const video = usePulledVideo(pt, screen || p.cam ? meta : undefined, saver ? "l" : ridFor(props.width), !screen);
  useStageVideo(`${screen ? "screen" : "person"}:${p.pid}`, video);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useOutside<HTMLSpanElement>(open, close);
  const tileMenu =
    props.menu && !screen ? (
      <span className="tile-more" ref={ref}>
        <button type="button" className="icon-btn" style={{ background: "var(--overlay)", color: "var(--tile-text)" }} onClick={() => setOpen((m) => !m)} aria-label={`Options for ${p.name}`} aria-expanded={open}>
          <MoreVertical className="icon" />
        </button>
        {open && <FloatingMenu anchor={ref.current}>{props.menu(close)}</FloatingMenu>}
      </span>
    ) : undefined;
  return (
    <Tile
      name={p.name}
      pid={p.pid}
      video={video}
      showVideo={screen ? true : p.cam}
      audio={props.audio}
      micOn={p.mic}
      hand={!screen && !!p.hand}
      screen={screen}
      pinned={props.pinned}
      onPin={props.onPin}
      menu={tileMenu}
      fill={props.fill}
    />
  );
}

function SelfTile(props: { local: Local; name: string; pid: string; hand: boolean; screen?: boolean; fill?: boolean }) {
  const { local } = props;
  const camOn = useObs(local.camera.isBroadcasting$, false);
  const micOn = useObs(local.mic.isBroadcasting$, false);
  const cam = useObs(local.camera.broadcastTrack$, null as MediaStreamTrack | null);
  const screen = useObs(local.screen.video.broadcastTrack$, null as MediaStreamTrack | null);
  const mic = useObs(local.mic.localMonitorTrack$, null as MediaStreamTrack | null);
  const mirror = useObs(local.selfMirror$, local.selfMirror());
  useStageVideo(`${props.screen ? "screen" : "person"}:${props.pid}`, props.screen ? screen : camOn ? cam : null);
  return (
    <Tile
      name={props.name}
      pid={props.pid}
      you
      video={props.screen ? screen : cam}
      showVideo={props.screen ? true : camOn}
      audio={mic}
      micOn={micOn}
      hand={!props.screen && props.hand}
      mirror={!props.screen && mirror}
      screen={props.screen}
      fill={props.fill}
    />
  );
}

function CaptionsDialog({ code, on, send, onClose }: { code: string; on: boolean; send: RoomSocket["send"]; onClose: () => void }) {
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [tap, setTap] = useState<{ url: string; token: string } | null>(null);
  useEffect(() => {
    api<{ deepLink: string; url: string; token: string }>(`/api/host/rooms/${code}/tap`, { method: "POST" })
      .then((r) => {
        setLink(r.deepLink);
        setTap({ url: r.url, token: r.token });
      })
      .catch(() => setLink(""));
  }, [code]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="popover" role="dialog" aria-labelledby="cap-title">
      <div className="popover-head">
        <strong id="cap-title">
          <Captions size={18} aria-hidden="true" /> Live captions with Minuet
        </strong>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close live captions">
          <X className="icon" />
        </button>
      </div>
      <p className="small muted">
        Minuet on your computer listens to each person's own audio, so every line has the right name. Nobody else installs anything. Captions show for everyone and the transcript is saved with your recordings.
      </p>
      <p className="small popover-note">Needs Minuet 0.3.5 or newer open on this computer. Open in Minuet connects it; captions start once it joins.</p>
      <div className="popover-actions">
        {link ? (
          <a className="btn btn-primary" href={link} onClick={() => send({ t: "transcript", on: true })}>
            <Captions size={18} /> Open in Minuet
          </a>
        ) : (
          <span className="small muted">{link === "" ? "Couldn't make a Minuet link." : "Preparing..."}</span>
        )}
        {tap && (
          <button type="button"
            className="btn"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(JSON.stringify(tap));
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              } catch {}
            }}
          >
            {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? "Copied" : "Copy connection details"}
          </button>
        )}
        <div className="popover-row">
          {on && (
            <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => (send({ t: "transcript", on: false }), onClose())}>
              Turn captions off
            </button>
          )}
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function Ended({ title, reason, startedAt, people, reactions, onRejoin }: { title: string; reason: string; startedAt: number; people: number; reactions: number; onRejoin?: () => void }) {
  const mins = Math.max(1, Math.round((Date.now() - startedAt) / 60000));
  const head =
    reason === "host" ? "The host ended the meeting" : reason === "usage" ? "Calls are paused for the rest of the month" : reason === "removed" ? "The host removed you from the call" : "You left the meeting";
  return (
    <main className="center-note">
      <div className="end-card">
        <BrandMark className="brand-mark" />
        <h1 style={{ margin: 0, fontSize: 26 }}>{head}</h1>
        <p className="muted" style={{ margin: 0 }}>{title}</p>
        {reason !== "usage" && reason !== "removed" && (
          <div className="stats">
            <div className="stat">
              <b>{mins}</b>
              <span>{mins === 1 ? "minute" : "minutes"}</span>
            </div>
            <div className="stat">
              <b>{people}</b>
              <span>{people === 1 ? "person" : "people"}</span>
            </div>
            <div className="stat">
              <b>{reactions}</b>
              <span>reactions</span>
            </div>
          </div>
        )}
        {onRejoin && (
          <button type="button" className="btn btn-primary" onClick={onRejoin}>
            Rejoin
          </button>
        )}
        <p className="small muted" style={{ margin: 0 }}>
          Rondo meetings run in the browser. Nothing to install.
        </p>
      </div>
    </main>
  );
}

type Menu = "more" | "react" | "leave" | "captions" | "mic" | "camera" | "view" | "info" | "host";

export function Call({ seat, onLeave, local }: { seat: Seat; onLeave: () => void; local: Local }) {
  const rs = useRoomSocket(seat);
  const [left, setLeft] = useState(false);
  const active = rs.phase === "in" && !left;
  // Over for us: we left, the host ended it, or we were removed or turned away.
  const over = left || ["ended", "removed", "denied", "rejected"].includes(rs.phase);
  const notice = useCallback((text: string) => setLocalNotices((n) => [...n.slice(-2), text]), []);
  const [localNotices, setLocalNotices] = useState<string[]>([]);
  const call = useCall({ mediaToken: rs.mediaToken, active, local, send: rs.send, rec: rs.rec, onNotice: notice });
  const localRec = useLocalRecording({ active, title: rs.room?.title ?? seat.title, local, send: rs.send, notice });
  const remoteAudio = useRemoteAudio(active ? call.partyTracks : null, rs.people, rs.you?.pid);
  const [panel, setPanel] = useState<null | PanelKind>(null);
  const [menu, setMenu] = useState<null | Menu>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const [dmTo, setDmTo] = useState<PersonView | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [noteSent, setNoteSent] = useState(false);
  const startedAt = useRef(Date.now());
  const maxPeople = useRef(1);
  const isHost = rs.you?.role === "host";
  const micOn = useObs(local.mic.isBroadcasting$, false);
  const camOn = useObs(local.camera.isBroadcasting$, false);
  const sharing = useObs(local.screen.video.isBroadcasting$, false);
  const view = useObs(view$, view$.value);
  const selfMicTrack = useObs(local.mic.localMonitorTrack$, null as MediaStreamTrack | null);
  const speaker = useActiveSpeaker(active ? { ...remoteAudio, ...(rs.you && micOn ? { [rs.you.pid]: selfMicTrack } : {}) } : {});
  const pip = usePip(notice, !over);
  // Silent pulls that had to be made again, reported to the room for its logs (no names).
  useEffect(() => {
    const sub = mediaDiag$.subscribe((d) => rs.send({ t: "diag", ...d }));
    return () => sub.unsubscribe();
  }, [rs.send]);
  const [fullscreen, setFullscreen] = useState(() => typeof document !== "undefined" && !!document.fullscreenElement);
  const [stageRef, box] = useBox<HTMLElement>();
  // A real function check: some phone browsers list getDisplayMedia but can't share a screen from a web page.
  const canShare = typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getDisplayMedia === "function";
  maxPeople.current = Math.max(maxPeople.current, rs.people.length);

  const me = rs.people.find((p) => p.pid === rs.you?.pid);
  const handUp = !!me?.hand;
  const allow: Allow = { share: true, chat: true, react: true, unmute: true, ...rs.room?.allow };
  const mayUnmute = isHost || allow.unmute;

  // Hosts can turn unmuting off for everyone else; the room drops the mic too, this just explains why.
  const toggleMic = () => {
    if (!micOn && !mayUnmute) return notice("The host turned off unmuting for now. Raise your hand if you want to speak.");
    setAsk(null);
    local.mic.toggleBroadcasting();
  };
  const toggleMicRef = useRef(toggleMic);
  toggleMicRef.current = toggleMic;
  const talkingByKey = usePushToTalk(micOn, mayUnmute, () => local.mic.startBroadcasting(), () => local.mic.stopBroadcasting());
  const [nudge, closeNudge] = useMutedNudge(local, micOn || talkingByKey);

  useEffect(() => {
    if (!rs.hostAsk) return;
    if (rs.hostAsk.kind === "unmute") setAsk(rs.hostAsk.by);
    else {
      local.screen.stopBroadcasting();
      notice(rs.hostAsk.kind === "takeover" ? `${rs.hostAsk.by} started presenting, so your share stopped.` : `${rs.hostAsk.by} turned off screen sharing for everyone, so your share stopped.`);
    }
  }, [rs.hostAsk, local, notice]);

  useEffect(() => {
    if (rs.mutedBy) {
      local.muteMic();
      notice(`${rs.mutedBy.by} muted you. Unmute when you're ready to talk.`);
    }
  }, [rs.mutedBy, local, notice]);

  // The "· Rondo" ending is how Minuet finds a call window, so a finished call drops it: note takers then see
  // the call is over instead of recording an empty page.
  useEffect(() => {
    document.title = over ? "Rondo: meeting ended" : `${rs.lobby.length && isHost ? `(${rs.lobby.length}) ` : ""}${rs.room?.title ?? seat.title} · Rondo`;
  }, [over, rs.lobby.length, isHost, rs.room?.title, seat.title]);

  // Keyboard shortcuts while in the call. Ctrl/Cmd+D and +E match Google Meet, so habits carry over.
  const keys = useRef({ handUp, panel, menu });
  keys.current = { handUp, panel, menu };
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && !e.shiftKey && !e.altKey && k === "d") {
        e.preventDefault();
        toggleMicRef.current();
      } else if (mod && !e.shiftKey && !e.altKey && k === "e") {
        e.preventDefault();
        local.camera.toggleBroadcasting();
      } else if (mod && e.shiftKey && k === "h") {
        e.preventDefault();
        rs.send({ t: "hand", up: !keys.current.handUp });
      } else if (mod && e.shiftKey && k === "c") {
        e.preventDefault();
        setPanel("chat");
      } else if (e.key === "Escape") {
        if (keys.current.menu) setMenu(null);
        else if (keys.current.panel) setPanel(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, local, rs.send]);

  useEffect(() => {
    const on = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggle = (m: Menu) => setMenu((x) => (x === m ? null : m));

  // A knock for hosts when someone new is waiting.
  const lobbyCount = useRef(rs.lobby.length);
  useEffect(() => {
    const before = lobbyCount.current;
    lobbyCount.current = rs.lobby.length;
    if (isHost && active && rs.lobby.length > before && knockSound$.value) playChime("knock");
  }, [rs.lobby.length, isHost, active]);

  // A soft tick for chat from others, only when the chat isn't in front of you.
  const chatCount = useRef<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs only when a message arrives; it reads this render's panel and pid, which are current at that moment
  useEffect(() => {
    if (!active) return;
    const before = chatCount.current;
    chatCount.current = rs.chat.length;
    if (before === null || rs.chat.length <= before) return;
    const fromOthers = rs.chat.slice(before).some((m) => m.pid !== rs.you?.pid);
    if (fromOthers && chatSound$.value && (panel !== "chat" || document.hidden)) playChime("chat");
  }, [rs.chat.length, active]);

  // Picture-in-picture closes however the call ends (you left, the host ended it, you were removed), and the
  // mic and camera are let go, so nothing on the computer still looks like a call in progress.
  useEffect(() => {
    if (!over) return;
    local.endCall();
    pip.close();
    rs.leave();
    clearSeat(seat.code);
  }, [over, local, seat.code, rs.leave, pip.close]);

  const leave = () => {
    setLeft(true);
    setMenu(null);
    pip.close();
  };

  if (left || rs.phase === "ended" || rs.phase === "removed") {
    return (
      <Ended
        title={rs.room?.title ?? seat.title}
        reason={left ? "left" : rs.phase === "removed" ? "removed" : rs.reason}
        startedAt={startedAt.current}
        people={maxPeople.current}
        reactions={rs.reactionCount}
        onRejoin={left ? () => location.reload() : undefined}
      />
    );
  }
  if (rs.phase === "denied" || rs.phase === "rejected") {
    const msg =
      rs.phase === "denied"
        ? "The host didn't let you in."
        : rs.reason === "locked"
          ? "This meeting is locked. Ask the host to unlock it."
          : rs.reason === "full"
            ? "This meeting is full."
            : rs.reason === "lobby_full"
              ? "Too many people are waiting. Try again in a minute."
              : rs.reason === "usage"
                ? "Meetings are paused for the rest of the month."
                : rs.reason === "removed"
                ? "The host removed you from this meeting."
              : rs.reason === "ended"
                  ? "This meeting just ended."
                  : "You can't join this meeting right now.";
    return (
      <main className="center-note">
        <div>
          <BrandMark />
          <h1>{msg}</h1>
          <button type="button" className="btn" onClick={() => (clearSeat(seat.code), onLeave())}>
            Back
          </button>
        </div>
      </main>
    );
  }
  if (rs.phase === "connecting" && !rs.you) {
    return (
      <main className="center-note">
        <div>
          <div className="pulse" aria-hidden="true">
            <i />
            <i />
            <i />
            <b />
          </div>
          <h1>Connecting...</h1>
        </div>
      </main>
    );
  }
  if (rs.phase === "lobby") {
    return (
      <main className="center-note">
        <div className="lobby-wait">
          <div className="lobby-preview">
            <Preview />
          </div>
          <h1>{rs.lobbyInfo?.hostHere ? "The host will let you in soon" : "Waiting for the host to join"}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {rs.lobbyInfo?.title ?? seat.title}. Stay on this page; it moves you in by itself.
          </p>
          <form
            className="lobby-note-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!note.trim()) return;
              rs.send({ t: "note", text: note });
              setNoteSent(true);
            }}
          >
            <label htmlFor="lobby-note" className="sr-only">
              Note for the host
            </label>
            <input id="lobby-note" className="input" value={note} maxLength={140} onChange={(e) => (setNote(e.target.value), setNoteSent(false))} placeholder="Add a note for the host (optional)" />
            <button className="btn" type="submit" disabled={!note.trim() || noteSent}>
              {noteSent ? "Sent" : "Send"}
            </button>
          </form>
          <button type="button" className="btn" onClick={leave}>
            Leave
          </button>
        </div>
      </main>
    );
  }

  // ---------- in the call ----------
  const selfPid = rs.you?.pid;
  // Your own pin wins over a host's spotlight on your screen.
  const spotlight = rs.room?.spotlight ?? null;
  const board = rs.room?.board ?? null;
  const shown = arrange(rs.people, { selfPid, pinned: pinned ?? spotlight, speaker, view, boardBy: board?.by ?? null });
  const spotName = !pinned && spotlight ? rs.people.find((p) => p.pid === spotlight)?.name : undefined;
  const sharer = rs.people.find((p) => p.tracks.screen);
  const narrow = box.w < 700;
  const stripW = narrow ? 0 : 212;
  const g = gridFor(Math.max(1, shown.grid.length), box.w - 16, box.h - 16);
  const mainW = shown.main ? Math.min(box.w - 16 - (shown.layout === "focus" ? stripW + 10 : 0), (box.h - 16 - (shown.layout === "focus" && narrow ? 110 : 0)) * 1.6) : 0;
  const byPid = (pid: string) => rs.people.find((p) => p.pid === pid);

  const renderItem = (item: StageItem, width: number, opts: { main?: boolean } = {}) => {
    if (item.kind === "board") {
      return (
        <div key="board" className={`tile board-tile ${opts.main ? "fill" : ""}`} role="img" aria-label={`Whiteboard opened by ${board?.name ?? "a host"}`}>
          <span className="tile-name">Whiteboard</span>
        </div>
      );
    }
    const p = byPid(item.pid);
    if (!p) return null;
    const key = `${item.kind}:${p.pid}`;
    const fill = opts.main && item.kind === "screen";
    if (p.pid === selfPid) return <SelfTile key={key} local={local} name={p.name} pid={p.pid} hand={item.kind === "person" && !!p.hand} screen={item.kind === "screen"} fill={fill} />;
    return (
      <RemoteTile
        key={key}
        p={p}
        pt={call.partyTracks}
        audio={item.kind === "screen" ? null : (remoteAudio[p.pid] ?? null)}
        width={width}
        screen={item.kind === "screen"}
        pinned={pinned === p.pid}
        onPin={item.kind === "screen" ? undefined : () => setPinned((x) => (x === p.pid ? null : p.pid))}
        fill={fill}
        menu={isHost || allow.chat ? (close) => <PersonMenu p={p} rs={rs} isHost={isHost} canChat={isHost || allow.chat} onMessage={openDm} onDone={close} style={{ position: "static", transform: "none" }} /> : undefined}
      />
    );
  };

  // What the picture-in-picture window shows: the screen or speaker, never yourself while others are here.
  const others = rs.people.filter((p) => p.pid !== selfPid);
  const pipMain: StageItem | null =
    shown.main && shown.main.kind !== "board" && !(shown.main.kind === "person" && shown.main.pid === selfPid)
      ? shown.main
      : others.length
        ? { kind: "person", pid: speaker && speaker !== selfPid && byPid(speaker) ? speaker : others[0].pid }
        : null;

  const lobbyNames = new Set(rs.lobby.map((l) => l.name));
  const notices = [...rs.notices.filter((n) => !n.text.endsWith("is waiting to join.") || lobbyNames.has(n.text.replace(" is waiting to join.", ""))).map((n) => ({ key: `r${n.id}`, text: n.text, act: n.act, dismiss: () => rs.dismissNotice(n.id) })), ...localNotices.map((t, i) => ({ key: `l${i}`, text: t, act: undefined, dismiss: () => setLocalNotices((n) => n.filter((x) => x !== t)) }))];
  const room = rs.room;
  const title = room?.title ?? seat.title;
  const code = room?.code ?? seat.code;
  const togglePanel = (k: PanelKind) => (setPanel((p) => (p === k ? null : k)), setMenu(null));
  const openDm = (p: PersonView) => (setDmTo(p), setPanel("chat"), setMenu(null));
  const setAllow = (patch: Partial<Allow>) => rs.send({ t: "allow", allow: { ...allow, ...patch } });
  // Presenting while someone else shares takes over, like Google Meet: the room stops their share and tells them.
  // A cancelled or refused screen picker switches the share source off, after which Present did nothing;
  // switch it back on first.
  const toggleShare = () => {
    if (sharing) return local.screen.stopBroadcasting();
    local.screen.enableSource();
    local.screen.startBroadcasting();
  };
  // From the picture-in-picture window: if the browser won't start a share from there (the source switches
  // itself off before any screen arrives), say where it works.
  const toggleShareFromPip = () => {
    const was = sharing;
    toggleShare();
    if (was) return;
    local.screen.isSourceEnabled$
      .pipe(
        filter((on) => !on),
        take(1),
        takeUntil(merge(local.screen.video.isBroadcasting$.pipe(filter(Boolean)), timer(120_000))),
      )
      .subscribe(() => notice("Presenting didn't start from the mini window. If you didn't cancel it, use Present in the call window."));
  };
  const toggleFullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined);
  const canFullscreen = typeof document !== "undefined" && !!document.fullscreenEnabled;

  return (
    <div className="call" onPointerDown={unlockAudio}>
      <div className="call-body">
        <main aria-label="Meeting" className={`stage layout-${shown.layout} ${narrow ? "narrow" : ""}`} ref={stageRef}>
          {shown.layout === "grid" ? (
            <div className="grid" style={{ gridTemplateColumns: `repeat(${g.cols}, ${g.tileW}px)` }}>
              {shown.grid.map((item) => renderItem(item, g.tileW))}
            </div>
          ) : (
            <>
              <div className={`main ${shown.main?.kind === "screen" || shown.main?.kind === "board" ? "is-screen" : ""}`}>
                <div className="is-main" style={shown.main?.kind === "screen" || shown.main?.kind === "board" ? undefined : { width: mainW, maxWidth: "100%" }}>
                  {shown.main && renderItem(shown.main, mainW, { main: true })}
                  {shown.main?.kind === "board" && board && (
                    <InkLayer board strokes={rs.boardInk} selfPid={selfPid ?? ""} canDraw={isHost || board.by === selfPid || board.open} canModerate={isHost || board.by === selfPid} send={rs.send} title={title} />
                  )}
                  {shown.main?.kind === "screen" && sharer && (
                    <InkLayer strokes={rs.ink} selfPid={selfPid ?? ""} canDraw={isHost || sharer.pid === selfPid || !!room?.ink} canModerate={isHost || sharer.pid === selfPid} send={rs.send} title={title} />
                  )}
                </div>
              </div>
              {shown.layout === "focus" && shown.strip.length > 0 && <div className="strip">{shown.strip.map((item) => renderItem(item, narrow ? 132 : 200))}</div>}
            </>
          )}

          {spotName && (
            <div className="spot-chip" role="status">
              <Star size={14} aria-hidden="true" /> {spotlight === selfPid ? "A host put you in the spotlight" : `A host put ${spotName} in the spotlight`}
            </div>
          )}

          {ask && (
            <div className="ask-card" role="alertdialog" aria-labelledby="ask-text">
              <span id="ask-text" className="grow">
                {ask} is asking you to unmute.
              </span>
              <button type="button" className="btn btn-sm btn-primary" onClick={toggleMic}>
                <Mic size={16} /> Unmute
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAsk(null)}>
                Not now
              </button>
            </div>
          )}

          <TimerPill rs={rs} onOpen={() => setPanel("activities")} />
          <BreakoutPill rs={rs} />

          {talkingByKey && (
            <div className="ptt-pill" role="status">
              Talking. Let go of Space to mute.
            </div>
          )}
          {nudge && !ask && <MutedNudge canUnmute={mayUnmute} onUnmute={() => (closeNudge(), toggleMic())} onClose={closeNudge} />}

          {shown.floatingSelf && me && (
            <div className="self-float">
              <SelfTile local={local} name={me.name} pid={me.pid} hand={!!me.hand} />
            </div>
          )}

          {board && isHost && !sharer && (
            <div className="present-pill board-pill" role="status">
              <PenLine size={16} aria-hidden="true" /> Whiteboard
              <span className="pill-switch">
                Everyone can draw
                <Switch id="board-open" checked={board.open} onChange={(v) => rs.send({ t: "ink", board: true, op: "open", on: v })} label="Let everyone draw on the whiteboard" />
              </span>
              <button type="button" className="btn btn-sm" onClick={() => rs.send({ t: "board", on: false })}>
                Close
              </button>
            </div>
          )}

          {/* Who is presenting, at every width (the Present button offers "Present instead of <name>" and hides on narrow screens):
              read by screen readers and by Minuet, which catches the shared slides into its meeting notes. */}
          {!sharing && sharer && (
            <span className="sr-only" role="status">
              {sharer.name} is presenting
            </span>
          )}

          {sharing && (
            <div className="present-pill" role="status">
              <MonitorUp size={16} aria-hidden="true" /> <span className="pill-text">You're presenting to everyone</span>
              <span className="pill-switch">
                Others can draw
                <Switch id="ink-open" checked={!!room?.ink} onChange={(v) => rs.send({ t: "ink", op: "open", on: v })} label="Let others draw on your screen" />
              </span>
              <button type="button" className="btn btn-sm btn-danger" onClick={() => local.screen.stopBroadcasting()}>
                Stop presenting
              </button>
            </div>
          )}

          <div className="reactions" aria-hidden="true">
            {rs.reactions.map((r) => (
              <div key={r.id} className="reaction" style={{ left: `${r.x}%` }}>
                {r.emoji}
                <small>{r.name}</small>
              </div>
            ))}
          </div>

          {rs.captions.length > 0 && (
            <div className="captions" aria-live="polite">
              {rs.captions.slice(-2).map((c) => (
                <div className="caption" key={`${c.pid}-${c.at}`}>
                  <b>{c.name}</b>
                  {c.text}
                </div>
              ))}
            </div>
          )}

          {(notices.length > 0 || call.error) && (
            <div className="toasts" role="status">
              {notices.map((n) => (
                <div className="toast" key={n.key}>
                  <span className="grow">{n.text}</span>
                  {isHost && rs.lobby.length > 0 && n.text.includes("waiting") && (
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => (setPanel("people"), n.dismiss())}>
                      See
                    </button>
                  )}
                  {n.act === "activities" && (
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => (setPanel("activities"), n.dismiss())}>
                      Vote
                    </button>
                  )}
                  <button type="button" className="icon-btn" onClick={n.dismiss} aria-label="Dismiss">
                    <X className="icon" />
                  </button>
                </div>
              ))}
              {call.error && <div className="toast">{call.error}</div>}
            </div>
          )}
        </main>
        {panel && (
          <PanelShell active={panel} onTab={setPanel} onClose={() => setPanel(null)} unread={rs.unread} people={rs.people.length} waiting={isHost ? rs.lobby.length : 0} pending={pendingPolls(rs.activity)}>
            {panel === "chat" && <ChatPane rs={rs} selfPid={selfPid ?? ""} code={code} token={rs.mediaToken} to={dmTo} onTo={setDmTo} canChat={isHost || allow.chat} isHost={isHost} canReact={isHost || allow.react} />}
            {panel === "people" && <PeoplePane rs={rs} isHost={isHost} canChat={isHost || allow.chat} onMessage={openDm} />}
            {panel === "activities" && <ActivitiesPane rs={rs} isHost={isHost} canAsk={isHost || allow.chat} selfPid={selfPid ?? ""} />}
            {panel === "settings" && <SettingsPane local={local} rs={rs} isHost={isHost} />}
          </PanelShell>
        )}
      </div>

      <footer className="bar">
        <div className="bar-left">
          <Clock />
          <span className="bar-dot" aria-hidden="true" />
          <strong className="bar-title">{title}</strong>
          <SignalIcon quality={call.connection === "connected" ? call.quality : null} />
          {(room?.recording || room?.localRec) && (
            <span className="rec-dot" title={room?.localRec ? `${room.localRec.name} is recording to their computer` : "Audio is being recorded"}>
              REC
            </span>
          )}
          {room?.locked && <Lock size={16} aria-label="Locked" />}
          {call.connection === "connecting" || call.connection === "disconnected" ? <span className="chip">Reconnecting...</span> : null}
        </div>

        <nav className="controls" aria-label="Call controls">
          <SplitCtl kind="mic" on={micOn} open={menu === "mic"} onMenu={() => toggle("mic")} onToggle={toggleMic} keys={MOD === "Ctrl" ? "Control+D" : "Meta+D"}>
            {micOn ? <Mic className="icon" /> : <MicOff className="icon" />}
          </SplitCtl>
          <SplitCtl kind="camera" on={camOn} open={menu === "camera"} onMenu={() => toggle("camera")} onToggle={() => local.camera.toggleBroadcasting()} keys={MOD === "Ctrl" ? "Control+E" : "Meta+E"}>
            {camOn ? <Video className="icon" /> : <VideoOff className="icon" />}
          </SplitCtl>
          {canShare && (isHost || allow.share) && (
            <Ctl className="hide-sm" label={sharing ? "Stop presenting" : sharer ? `Present instead of ${sharer.name}` : "Present your screen"} state={sharing ? "on" : undefined} pressed={sharing} onClick={toggleShare}>
              <MonitorUp className="icon" />
            </Ctl>
          )}
          {(isHost || allow.react) && (
            <Ctl label="Reactions" onClick={() => toggle("react")} pressed={menu === "react"} expanded={menu === "react"}>
              <Smile className="icon" />
            </Ctl>
          )}
          <Ctl className="hide-sm" label={handUp ? "Lower your hand" : "Raise your hand"} keys={MOD === "Ctrl" ? "Control+Shift+H" : "Meta+Shift+H"} state={handUp ? "on" : undefined} pressed={handUp} onClick={() => rs.send({ t: "hand", up: !handUp })}>
            <Hand className="icon" />
          </Ctl>
          <Ctl className="show-sm" label="Chat" state={panel === "chat" ? "on" : undefined} count={panel === "chat" ? 0 : rs.unread} onClick={() => togglePanel("chat")}>
            <MessageSquare className="icon" />
          </Ctl>
          <Ctl label="More options" onClick={() => toggle("more")} pressed={menu === "more"} expanded={menu === "more"}>
            <MoreVertical className="icon" />
          </Ctl>
          <Ctl label="Leave the call" className="leave" onClick={() => (isHost ? toggle("leave") : leave())}>
            <PhoneOff className="icon" />
          </Ctl>
        </nav>

        <div className="bar-right">
          <SideBtn label="Meeting details" on={menu === "info"} onClick={() => toggle("info")}>
            <Info className="icon" />
          </SideBtn>
          <SideBtn label="People" on={panel === "people"} count={isHost ? rs.lobby.length : 0} onClick={() => togglePanel("people")}>
            <Users className="icon" />
            <span className="side-num">{rs.people.length}</span>
          </SideBtn>
          <SideBtn label="Chat" on={panel === "chat"} count={panel === "chat" ? 0 : rs.unread} onClick={() => togglePanel("chat")}>
            <MessageSquare className="icon" />
          </SideBtn>
          <SideBtn label="Activities: polls, Q&A and timer" on={panel === "activities"} count={panel === "activities" ? 0 : pendingPolls(rs.activity)} onClick={() => togglePanel("activities")}>
            <Shapes className="icon" />
          </SideBtn>
          {isHost && (
            <SideBtn label="Host controls" on={menu === "host"} onClick={() => toggle("host")}>
              <ShieldCheck className="icon" />
            </SideBtn>
          )}
        </div>

        {menu === "mic" && <DeviceMenu kind="mic" local={local} onSettings={() => (setPanel("settings"), setMenu(null))} />}
        {menu === "camera" && <DeviceMenu kind="camera" local={local} onSettings={() => (setPanel("settings"), setMenu(null))} />}
        {menu === "view" && <AdjustView onClose={() => setMenu(null)} />}
        {menu === "info" && (
          <MeetingInfo title={title} code={code} onClose={() => setMenu(null)}>
            <TalkTime people={rs.people} />
          </MeetingInfo>
        )}
        {menu === "react" && (
          <div className="menu react-menu">
            <div className="react-bar">
              {REACTIONS.map((e) => (
                <button type="button" key={e} onClick={() => rs.send({ t: "react", emoji: e })} aria-label={`React ${e}`}>
                  {e}
                </button>
              ))}
            </div>
            <button type="button" className="show-sm" onClick={() => (rs.send({ t: "hand", up: !handUp }), setMenu(null))}>
              <Hand size={18} /> {handUp ? "Lower your hand" : "Raise your hand"}
            </button>
          </div>
        )}
        {menu === "leave" && (
          <div className="menu">
            <button type="button" onClick={leave}>
              <DoorOpen size={18} /> Leave, others stay
            </button>
            <button type="button" onClick={() => (rs.send({ t: "end" }), setMenu(null))} style={{ color: "var(--danger)" }}>
              <PhoneOff size={18} /> End the meeting for everyone
            </button>
          </div>
        )}
        {menu === "captions" && room && <CaptionsDialog code={room.code} on={room.transcript} send={rs.send} onClose={() => setMenu(null)} />}
        {menu === "host" && isHost && room && (
          <div className="menu right" role="group" aria-label="Host controls">
            <div className="menu-label">Host controls</div>
            <button type="button" onClick={() => rs.send({ t: "waiting", on: !room.waiting })} aria-pressed={room.waiting}>
              <DoorOpen size={18} /> Waiting room <span className="menu-state">{room.waiting ? "On" : "Off"}</span>
            </button>
            <button type="button" onClick={() => rs.send({ t: "lock", on: !room.locked })} aria-pressed={room.locked}>
              {room.locked ? <LockOpen size={18} /> : <Lock size={18} />} {room.locked ? "Unlock meeting" : "Lock meeting"} <span className="menu-state">{room.locked ? "Locked" : ""}</span>
            </button>
            <button type="button" onClick={() => (rs.send({ t: "rec", on: !room.recording }), setMenu(null))}>
              <Circle size={18} fill={room.recording ? "currentColor" : "none"} /> {room.recording ? "Stop recording" : "Record audio"}
              <span className="menu-state">{room.recording ? "On" : ""}</span>
            </button>
            {localRec.supported && (!room.localRec || localRec.on) && (
              <button type="button" onClick={() => (localRec.toggle(), setMenu(null))} disabled={localRec.busy}>
                <MonitorDown size={18} /> {localRec.on ? "Stop and save recording" : "Record to this computer"}
                <span className="menu-state">{localRec.on ? "On" : ""}</span>
              </button>
            )}
            <button type="button" onClick={() => setMenu("captions")}>
              <Captions size={18} /> Live captions (Minuet) <span className="menu-state">{room.transcript ? "On" : ""}</span>
            </button>
            <button type="button" onClick={() => (rs.send({ t: "muteAll" }), setMenu(null))} disabled={!rs.people.some((p) => p.mic && p.pid !== selfPid)}>
              <MicOff size={18} /> Mute everyone else
            </button>
            <button type="button" onClick={() => (rs.send({ t: "lowerAll" }), setMenu(null))} disabled={!rs.people.some((p) => p.hand)}>
              <Hand size={18} /> Lower all hands
            </button>
            {spotlight && (
              <button type="button" onClick={() => (rs.send({ t: "spotlight", pid: null }), setMenu(null))}>
                <Star size={18} /> Remove the spotlight
              </button>
            )}
            <div className="menu-rule" />
            <div className="menu-label">Let everyone</div>
            {(
              [
                ["share", "Share their screen"],
                ["chat", "Send chat messages"],
                ["react", "Send reactions"],
                ["unmute", "Unmute themselves"],
              ] as const
            ).map(([k, label]) => (
              <div key={k} className="menu-toggle">
                <span className="menu-text">{label}</span>
                <Switch id={`allow-${k}`} checked={allow[k]} onChange={(v) => setAllow({ [k]: v })} label={label} />
              </div>
            ))}
          </div>
        )}
        {menu === "more" && (
          <div className="menu" role="group" aria-label="More options">
            <button type="button" onClick={() => setMenu("view")}>
              <LayoutGrid size={18} /> Adjust view <span className="menu-state">{view.mode === "auto" ? "Auto" : view.mode[0].toUpperCase() + view.mode.slice(1)}</span>
            </button>
            {canFullscreen && (
              <button type="button" onClick={() => (toggleFullscreen(), setMenu(null))}>
                {fullscreen ? <Minimize size={18} /> : <Maximize size={18} />} {fullscreen ? "Exit full screen" : "Full screen"}
              </button>
            )}
            {pipSupported() && (
              <button type="button" onClick={() => (pip.win ? pip.close() : void pip.open(), setMenu(null))}>
                <PictureInPicture2 size={18} /> {pip.win ? "Close picture-in-picture" : "Picture-in-picture"}
              </button>
            )}
            {canShare && (isHost || allow.share) && (
              <button type="button" className="show-sm" onClick={() => (toggleShare(), setMenu(null))}>
                <MonitorUp size={18} /> {sharing ? "Stop presenting" : sharer ? `Present instead of ${sharer.name}` : "Present your screen"}
              </button>
            )}
            <button type="button" className="show-sm" onClick={() => togglePanel("people")}>
              <Users size={18} /> People <span className="menu-state">{isHost && rs.lobby.length ? `${rs.lobby.length} waiting` : rs.people.length}</span>
            </button>
            <button type="button" className="show-sm" onClick={() => togglePanel("activities")}>
              <Shapes size={18} /> Activities <span className="menu-state">{pendingPolls(rs.activity) ? "New poll" : rs.activity.timer ? "Timer on" : ""}</span>
            </button>
            <button type="button" className="show-sm" onClick={() => setMenu("info")}>
              <Info size={18} /> Meeting details
            </button>
            {isHost && (
              <button type="button" className="show-sm" onClick={() => setMenu("host")}>
                <ShieldCheck size={18} /> Host controls
              </button>
            )}
            {isHost && (
              <button type="button" onClick={() => (rs.send({ t: "board", on: !board }), setMenu(null))} disabled={!board && !!sharer} title={!board && sharer ? "Stop the screen share first" : undefined}>
                <PenLine size={18} /> {board ? "Close the whiteboard" : "Open a whiteboard"}
              </button>
            )}
            <button type="button" onClick={() => (setPanel("settings"), setMenu(null))}>
              <Settings size={18} /> Settings
            </button>
          </div>
        )}
      </footer>

      {pip.win &&
        createPortal(
          <PipView
            main={pipMain}
            people={rs.people}
            selfPid={selfPid ?? ""}
            local={local}
            captions={rs.captions}
            handUp={handUp}
            onHand={() => rs.send({ t: "hand", up: !handUp })}
            onLeave={leave}
            onEndAll={isHost ? () => rs.send({ t: "end" }) : undefined}
            share={canShare && (isHost || allow.share) ? { sharing, sharer: sharer && sharer.pid !== selfPid ? sharer.name : undefined, onToggle: toggleShareFromPip } : undefined}
          />,
          pip.win.document.body,
        )}
    </div>
  );
}

function SideBtn(props: { label: string; on: boolean; count?: number; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`side-btn ${props.on ? "on" : ""}`} onClick={props.onClick} aria-label={props.label} title={props.label} aria-pressed={props.on}>
      {props.children}
      {props.count ? <span className="count">{props.count > 99 ? "99+" : props.count}</span> : null}
    </button>
  );
}
