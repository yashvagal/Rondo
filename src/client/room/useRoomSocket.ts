import { useCallback, useEffect, useRef, useState } from "react";
import { Subject } from "rxjs";
import { type Seat, loadSeat, saveSeat } from "../api";
import type { ActivityView } from "../../shared/activity";
import type { Stroke } from "./ink";
import type { CaptionLine, ChatMsg, LobbyPerson, PersonView, Phase, RoomView } from "./types";

export interface Reaction {
  id: number;
  pid: string;
  name: string;
  emoji: string;
  x: number;
}

export interface RoomSocket {
  phase: Phase;
  reason: string;
  you: { pid: string; name: string; role: string; admitted: boolean } | null;
  room: RoomView | null;
  people: PersonView[];
  lobby: LobbyPerson[];
  lobbyInfo: { hostHere: boolean; title?: string } | null;
  chat: ChatMsg[];
  unread: number;
  markRead: () => void;
  captions: CaptionLine[];
  reactions: Reaction[];
  notices: Notice[];
  dismissNotice: (id: number) => void;
  rec: { id: string; recToken: string } | null;
  mediaToken: string | null;
  gifKey: string | null;
  mutedBy: { by: string; at: number } | null;
  send: (msg: Record<string, unknown>) => void;
  leave: () => void;
  reactionCount: number;
  ink: Stroke[];
  boardInk: Stroke[];
  // A host asked you to unmute, turned screen sharing off while you were sharing, or someone took over presenting.
  hostAsk: { kind: "unmute" | "stopShare" | "takeover"; by: string; at: number } | null;
  activity: ActivityView;
  // Server clock minus this browser's clock, so a timer ends at the same moment for everyone.
  clockSkew: number;
}

export interface Notice {
  id: number;
  text: string;
  act?: "activities";
}

const NO_ACTIVITY: ActivityView = { polls: [], questions: [], timer: null };

export interface LaserDot {
  pid: string;
  name: string;
  color: string;
  x: number;
  y: number;
  board?: boolean; // on the whiteboard, not the shared screen
}

// Laser pointer dots arrive many times a second; they go straight to the drawing layer, not React state.
export const laser$ = new Subject<LaserDot>();

let nextId = 1;

// Moving between the main room and a breakout room: the room signs a token for the other room, we keep it as
// that room's seat (so the join page goes straight in) and load its page. The main room's seat stays saved,
// which is how people get back without knocking.
function moveTo(code: string, token: string, host: boolean, title: string, from: Seat) {
  saveSeat({ code, token, pid: from.pid, name: from.name, host, title, ...(host ? {} : { memberToken: token }) });
  location.href = `/${host ? "h" : "r"}/${code}`;
}

export function backTo(code: string) {
  const s = loadSeat(code);
  location.href = `/${s?.host ? "h" : "r"}/${code}`;
}

export function useRoomSocket(seat: Seat): RoomSocket {
  const [phase, setPhase] = useState<Phase>("connecting");
  const [reason, setReason] = useState("");
  const [you, setYou] = useState<RoomSocket["you"]>(null);
  const [room, setRoom] = useState<RoomView | null>(null);
  const [people, setPeople] = useState<PersonView[]>([]);
  const [lobby, setLobby] = useState<LobbyPerson[]>([]);
  const [lobbyInfo, setLobbyInfo] = useState<RoomSocket["lobbyInfo"]>(null);
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [unread, setUnread] = useState(0);
  const [captions, setCaptions] = useState<CaptionLine[]>([]);
  const [reactions, setReactions] = useState<Reaction[]>([]);
  const [reactionCount, setReactionCount] = useState(0);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [rec, setRec] = useState<RoomSocket["rec"]>(null);
  const [mediaToken, setMediaToken] = useState<string | null>(seat.host ? seat.token : (seat.memberToken ?? null));
  const [mutedBy, setMutedBy] = useState<RoomSocket["mutedBy"]>(null);
  const [gifKey, setGifKey] = useState<string | null>(null);
  const [ink, setInk] = useState<Stroke[]>([]);
  const [boardInk, setBoardInk] = useState<Stroke[]>([]);
  const [hostAsk, setHostAsk] = useState<RoomSocket["hostAsk"]>(null);
  const [activity, setActivity] = useState<ActivityView>(NO_ACTIVITY);
  const [clockSkew, setClockSkew] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  // The room forgets a person's tracks when their socket drops, so the last list goes out again after
  // every reconnect. Without it others lost our video and sound until we toggled something.
  const lastTracks = useRef<string | null>(null);
  const seatRef = useRef(seat);
  const doneRef = useRef(false);

  const notice = useCallback((text: string, act?: Notice["act"]) => {
    const id = nextId++;
    setNotices((n) => [...n.slice(-3), { id, text, act }]);
    setTimeout(() => setNotices((n) => n.filter((x) => x.id !== id)), 7000);
  }, []);

  useEffect(() => {
    doneRef.current = false;
    let attempt = 0;
    let timer = 0;
    let ping = 0;
    let lastHeard = Date.now();

    const connect = () => {
      const s = seatRef.current;
      const token = s.memberToken || s.token;
      const ws = new WebSocket(`${location.origin.replace(/^http/, "ws")}/ws/${s.code}?t=${encodeURIComponent(token)}`);
      wsRef.current = ws;
      ws.onopen = () => {
        attempt = 0;
        lastHeard = Date.now();
        ping = window.setInterval(() => {
          // The room answers every ping. After a laptop sleeps or Wi-Fi switches, a socket can stay
          // "open" while nothing gets through, so the call froze with no reconnect. Two missed answers
          // means it is dead: drop it and connect again.
          if (Date.now() - lastHeard > 60_000) {
            ws.onclose = null;
            ws.onmessage = null;
            try {
              ws.close();
            } catch {}
            clearInterval(ping);
            setPhase((p) => (p === "in" || p === "lobby" ? p : "connecting"));
            timer = window.setTimeout(connect, 300);
            return;
          }
          if (ws.readyState === 1) ws.send(JSON.stringify({ t: "ping" }));
        }, 25_000);
      };
      ws.onmessage = (ev) => {
        lastHeard = Date.now();
        // biome-ignore lint/suspicious/noExplicitAny: messages come from our own room server; each case below reads and checks its own fields
        let m: Record<string, any>;
        try {
          m = JSON.parse(ev.data);
        } catch {
          return;
        }
        switch (m.t) {
          case "welcome":
            setYou(m.you);
            if (m.memberToken) {
              seatRef.current = { ...seatRef.current, memberToken: m.memberToken };
              saveSeat(seatRef.current);
              setMediaToken(m.memberToken);
            }
            if (m.chat) setChat(m.chat);
            if (typeof m.gifKey === "string") setGifKey(m.gifKey);
            if (Array.isArray(m.ink)) setInk(m.ink);
            if (Array.isArray(m.boardInk)) setBoardInk(m.boardInk);
            if (m.activity) setActivity(m.activity);
            if (typeof m.now === "number") setClockSkew(m.now - Date.now());
            setPhase(m.you.admitted ? "in" : "lobby");
            if (m.you.admitted && lastTracks.current && ws.readyState === 1) ws.send(lastTracks.current);
            break;
          case "lobby":
            setLobbyInfo({ hostHere: m.hostHere, title: m.title });
            setPhase("lobby");
            break;
          case "state":
            setRoom(m.room);
            setPeople(m.people);
            setLobby(m.lobby ?? []);
            setPhase("in");
            break;
          case "knock":
            notice(`${m.name} is waiting to join.`);
            break;
          case "chat":
            setChat((c) => [...c.slice(-199), m.msg]);
            setUnread((u) => u + 1);
            break;
          case "breakoutGo":
            doneRef.current = true;
            moveTo(m.code, m.token, !!m.host, m.title, seatRef.current);
            break;
          case "breakoutEnd":
            doneRef.current = true;
            backTo(m.parent);
            break;
          case "chatUpdate":
            setChat((c) => c.map((x) => (x.id === m.msg.id ? m.msg : x)));
            break;
          case "react": {
            const r: Reaction = { id: nextId++, pid: m.pid, name: m.name, emoji: m.emoji, x: 8 + Math.random() * 74 };
            setReactions((rs) => [...rs.slice(-20), r]);
            setReactionCount((c) => c + 1);
            setTimeout(() => setReactions((rs) => rs.filter((x) => x.id !== r.id)), 3400);
            break;
          }
          case "caption": {
            const line: CaptionLine = { pid: m.pid, name: m.name, text: m.text, final: m.final, at: Date.now() };
            setCaptions((cs) => {
              const rest = cs.filter((c) => !(c.pid === line.pid && !c.final)).filter((c) => Date.now() - c.at < 8000);
              return [...rest.slice(-3), line];
            });
            break;
          }
          case "rec":
            setRec({ id: m.id, recToken: m.recToken });
            break;
          case "recStop":
            setRec(null);
            break;
          case "muted":
            setMutedBy({ by: m.by, at: Date.now() });
            break;
          case "askUnmute":
            setHostAsk({ kind: "unmute", by: m.by, at: Date.now() });
            break;
          case "stopShare":
            setHostAsk({ kind: m.takeover ? "takeover" : "stopShare", by: m.by, at: Date.now() });
            break;
          case "role":
            setYou((y) => (y ? { ...y, role: m.role } : y));
            break;
          case "notice":
            notice(m.text, m.act === "activities" ? "activities" : undefined);
            break;
          case "activity":
            setActivity(m.activity);
            if (typeof m.now === "number") setClockSkew(m.now - Date.now());
            break;
          case "ink": {
            const set = m.board ? setBoardInk : setInk;
            if (m.op === "add") set((s) => (s.some((x) => x.id === m.stroke.id) ? s : [...s, m.stroke]));
            else if (m.op === "remove") set((s) => s.filter((x) => x.id !== m.id));
            else if (m.op === "clear") set([]);
            else if (m.op === "laser") laser$.next({ pid: m.pid, name: m.name, color: m.color, x: m.x, y: m.y, board: !!m.board });
            break;
          }
          case "rejected":
            doneRef.current = true;
            setReason(m.reason);
            setPhase("rejected");
            break;
          case "denied":
            doneRef.current = true;
            setPhase("denied");
            break;
          case "removed":
            doneRef.current = true;
            setPhase("removed");
            break;
          case "ended":
            doneRef.current = true;
            setReason(m.reason || "host");
            setPhase("ended");
            break;
        }
      };
      ws.onclose = (ev) => {
        clearInterval(ping);
        if (doneRef.current || ev.code === 4000) return;
        if (ev.code >= 4001 && ev.code <= 4005) {
          doneRef.current = true;
          return;
        }
        setPhase((p) => (p === "in" || p === "lobby" ? p : "connecting"));
        attempt++;
        timer = window.setTimeout(connect, Math.min(10_000, 500 * 2 ** Math.min(attempt, 5)));
      };
    };
    connect();
    return () => {
      doneRef.current = true;
      clearTimeout(timer);
      clearInterval(ping);
      wsRef.current?.close(1000, "leave");
    };
  }, [notice]);

  // Leaving closes the socket, so the room drops us at once. Before, the end screen kept the socket open
  // and everyone else still saw us in the call.
  const leave = useCallback(() => {
    doneRef.current = true;
    wsRef.current?.close(1000, "leave");
  }, []);

  const send = useCallback((msg: Record<string, unknown>) => {
    const ws = wsRef.current;
    const text = JSON.stringify(msg);
    if (msg.t === "tracks") lastTracks.current = text;
    if (ws && ws.readyState === 1) ws.send(text);
  }, []);

  return {
    phase,
    reason,
    you,
    room,
    people,
    lobby,
    lobbyInfo,
    chat,
    unread,
    markRead: useCallback(() => setUnread(0), []),
    captions,
    reactions,
    notices,
    dismissNotice: useCallback((id: number) => setNotices((n) => n.filter((x) => x.id !== id)), []),
    rec,
    mediaToken,
    gifKey,
    mutedBy,
    send,
    leave,
    reactionCount,
    ink,
    boardInk,
    hostAsk,
    activity,
    clockSkew,
  };
}
