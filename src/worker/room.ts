// One Durable Object per room. It holds who is in the call, the lobby, chat, hands, host controls, the
// recording switch and live captions, and relays it all over WebSockets (hibernation API, so an idle
// room costs nothing). Media never passes through here: it goes browser <-> Cloudflare Realtime SFU.

import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { num } from "./env";
import { type TokenPayload, newRoomCode, randomId, signToken } from "./tokens";
import { addEstimate, clampReport, currentCap } from "./usage";
import { type Speaker, decodePacket, downmixTo16k } from "./audio";
import { logMeeting } from "./cairn";
import { meetingNotes } from "./notes";
import { type ChatGif, cleanGif, loadGiphyKey } from "./gifs";
import { MAX_STROKES, type Stroke, cleanLaser, cleanStroke, mayDraw, mayRemove } from "../shared/ink";
import { type Allow, DEFAULT_ALLOW, allowNotices, cleanAllow, cleanNote } from "../shared/perms";
import { type Activity, EMPTY_ACTIVITY, activityFor, applyActivity } from "../shared/activity";
import { type ReplyRef, snippet, toggleReact } from "../shared/chatExtras";
import { cleanPlan, roomName } from "../shared/breakout";

export interface TrackMeta {
  sessionId: string;
  trackName: string;
  location?: "remote";
}

interface Person {
  pid: string;
  name: string;
  role: "host" | "member" | "guest";
  admitted: boolean;
  joinedAt: number;
  mic: boolean;
  cam: boolean;
  hand: number; // 0 or the time the hand went up
  tracks: { mic?: TrackMeta; cam?: TrackMeta; screen?: TrackMeta; screenAudio?: TrackMeta };
  lastStatsAt?: number;
  cohost?: boolean; // made a host during this meeting (role is "host" too)
  note?: string; // what someone waiting in the lobby told the host
}

type Kind = "person" | "adapter" | "tap";
interface Attachment {
  kind: Kind;
  person?: Person;
  adapterPid?: string;
}

interface Meta {
  code: string;
  title: string;
  waiting: boolean; // waiting room on: guests wait for a host to let them in
  locked: boolean; // nobody new can knock
  recording: null | { id: string; startedAt: number; by: string };
  transcript: boolean;
  endedAt?: number;
  // The call in progress, for the Cairn meeting log: when the first person got in, who joined, whether it was recorded.
  call?: { startedAt: number; names: string[]; recorded: boolean };
  allow?: Allow; // what people who aren't hosts may do
  spotlight?: string | null; // pid a host put on everyone's stage
  cohosts?: string[]; // pids made co-hosts; they keep it if they reconnect
  pinned?: string | null; // id of a chat message a host pinned for everyone
  board?: { by: string; name: string; open: boolean } | null; // a host's shared whiteboard; open = everyone may draw
  localRec?: { pid: string; name: string; startedAt: number } | null; // a host recording the call tab to their own computer
  breakout?: { rooms: { code: string; name: string; pids: string[]; names: string[] }[]; startedAt: number } | null; // open breakout rooms
  parent?: { code: string; title: string }; // set on a breakout room: the main room it belongs to
}

export interface ChatFile {
  id: string;
  name: string;
  mime: string;
  bytes: number;
  url: string; // signed, expires after a day
}

interface ChatMsg {
  id: string;
  pid: string;
  name: string;
  text: string;
  at: number;
  file?: ChatFile;
  gif?: ChatGif;
  to?: string; // a private message: only the sender and this person see it
  toName?: string;
  reply?: ReplyRef;
  reacts?: Record<string, string[]>; // emoji -> pids
}

// Drawings on the screen being shared now. `for` names that share, so a new share starts clean.
interface Ink {
  for: string | null;
  open: boolean;
  strokes: Stroke[];
}

interface Caption {
  pid: string;
  name: string;
  text: string;
  at: number;
}

const REACTIONS = ["👏", "😂", "❤️", "👍", "🎉", "😮", "🤔", "🙌"];
const MAX_MSG = 8 * 1024;

export class Room extends DurableObject<Env> {
  private meta: Meta | null = null;
  private chat: ChatMsg[] = [];
  private captions: Caption[] = [];
  private pendingBytes = 0;
  private adapters = new Map<string, string>(); // pid -> adapterId
  private speakerIndex = new Map<string, number>();
  private ink: Ink = { for: null, open: false, strokes: [] };
  private activity: Activity = EMPTY_ACTIVITY;
  // Screen tracks stopped by a takeover. A late update from the old presenter can still carry one; it is
  // dropped so the share doesn't bounce back. A new share has a new track name and takes over as usual.
  private replacedScreens = new Set<string>();
  private diagCount = new Map<string, number>();
  private boardInk: Stroke[] = [];

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.meta = (await ctx.storage.get<Meta>("meta")) ?? null;
      this.chat = (await ctx.storage.get<ChatMsg[]>("chat")) ?? [];
      this.captions = (await ctx.storage.get<Caption[]>("captions")) ?? [];
      const ad = await ctx.storage.get<[string, string][]>("adapters");
      if (ad) this.adapters = new Map(ad);
      this.ink = (await ctx.storage.get<Ink>("ink")) ?? this.ink;
      this.activity = (await ctx.storage.get<Activity>("activity")) ?? EMPTY_ACTIVITY;
      this.boardInk = (await ctx.storage.get<Stroke[]>("boardInk")) ?? [];
    });
  }

  private async saveMeta() {
    if (this.meta) await this.ctx.storage.put("meta", this.meta);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/halt") {
      this.broadcast({ t: "ended", reason: "usage" });
      this.closeAll(4001, "usage cap");
      await this.closeAdapters();
      return new Response("ok");
    }
    if (url.pathname === "/allowed") {
      // The media proxy asks this before it opens a new Realtime session for someone.
      const pid = url.searchParams.get("pid") || "";
      const p = this.people().find((x) => x.pid === pid);
      return Response.json({ ok: !!p && p.admitted && !this.meta?.endedAt });
    }
    if (url.pathname === "/file" && request.method === "POST") {
      // The Worker stored a chat file for this person (after checking their token and /allowed); post it.
      const body = (await request.json().catch(() => null)) as { pid?: string; file?: ChatFile } | null;
      const p = this.people().find((x) => x.pid === body?.pid);
      if (!p || !p.admitted || !body?.file || this.meta?.endedAt) return new Response("not in call", { status: 409 });
      if (p.role !== "host" && !this.allow().chat) return new Response("chat is off", { status: 403 });
      await this.postChat({ id: randomId(10), pid: p.pid, name: p.name, text: "", at: Date.now(), file: body.file });
      return new Response("ok");
    }
    // Breakout rooms: the main room sets each one up, can post a message to it, and brings everyone back.
    if (url.pathname === "/breakout-init" && request.method === "POST") {
      const b = (await request.json().catch(() => null)) as { code?: string; title?: string; parent?: { code: string; title: string } } | null;
      if (!b?.code || !b.title || !b.parent) return new Response("bad", { status: 400 });
      this.meta = { ...(this.meta ?? { waiting: false, locked: false, recording: null, transcript: false }), code: b.code, title: b.title, parent: b.parent, endedAt: undefined };
      await this.saveMeta();
      return new Response("ok");
    }
    if (url.pathname === "/breakout-say" && request.method === "POST") {
      const b = (await request.json().catch(() => null)) as { text?: string; by?: string } | null;
      if (b?.text) this.broadcast({ t: "notice", text: `${b.by ?? "The host"} to all rooms: ${b.text}` });
      return new Response("ok");
    }
    if (url.pathname === "/breakout-end" && request.method === "POST") {
      if (this.meta?.parent) this.broadcast({ t: "breakoutEnd", parent: this.meta.parent.code }, () => true);
      return new Response("ok");
    }
    if (url.pathname === "/status") {
      return Response.json({ meta: this.meta, people: this.people().map((p) => ({ pid: p.pid, name: p.name, role: p.role, admitted: p.admitted })) });
    }
    if (request.headers.get("Upgrade") !== "websocket") return new Response("expected websocket", { status: 426 });

    const kind = (request.headers.get("X-Rondo-Kind") || "person") as Kind;
    const code = request.headers.get("X-Rondo-Room") || "";
    const title = request.headers.get("X-Rondo-Title") || "Meeting";
    if (!this.meta) {
      this.meta = { code, title, waiting: true, locked: false, recording: null, transcript: false };
      await this.saveMeta();
    }

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];

    if (kind === "adapter") {
      const pid = request.headers.get("X-Rondo-Pid") || "";
      this.ctx.acceptWebSocket(server, ["adapter"]);
      server.serializeAttachment({ kind: "adapter", adapterPid: pid } satisfies Attachment);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (kind === "tap") {
      this.ctx.acceptWebSocket(server, ["tap"]);
      server.serializeAttachment({ kind: "tap" } satisfies Attachment);
      server.send(JSON.stringify({ t: "speakers", speakers: this.speakers() }));
      if (this.meta.transcript) await this.ensureAdapters();
      return new Response(null, { status: 101, webSocket: client });
    }

    const tok = JSON.parse(request.headers.get("X-Rondo-Token-Payload") || "{}") as TokenPayload;
    const cap = await currentCap(this.env);
    this.ctx.acceptWebSocket(server, ["person"]);

    const reject = (reason: string) => {
      server.send(JSON.stringify({ t: "rejected", reason }));
      server.close(4003, reason);
      return new Response(null, { status: 101, webSocket: client });
    };
    if (cap === "halt") return reject("usage");

    // A reconnect replaces the old socket for the same person.
    for (const ws of this.ctx.getWebSockets("person")) {
      const a = ws.deserializeAttachment() as Attachment | null;
      if (a?.person?.pid === tok.p) {
        try {
          ws.close(4000, "replaced");
        } catch {}
      }
    }

    if (tok.role !== "host" && (await this.ctx.storage.get<boolean>(`removed:${tok.p}`))) return reject("removed");
    const wasAdmitted = tok.role === "host" || tok.role === "member" || (await this.ctx.storage.get<boolean>(`admitted:${tok.p}`)) === true;
    const isNew = !(await this.ctx.storage.get<boolean>(`seen:${tok.p}`));
    if (isNew && cap === "stop_new") return reject("usage");
    if (!wasAdmitted && this.meta.locked) return reject("locked");
    if (this.meta.endedAt && tok.role !== "host") {
      if (Date.now() - this.meta.endedAt < 60_000) return reject("ended");
    }
    if (tok.role === "host" && this.meta.endedAt) {
      this.meta.endedAt = undefined;
      await this.saveMeta();
    }

    const admittedCount = this.people().filter((p) => p.admitted).length;
    const maxPeople = num(this.env.MAX_PEOPLE, 12);
    const autoAdmit = !this.meta.waiting && tok.role === "guest";
    const admitted = wasAdmitted || autoAdmit;
    if (admitted && admittedCount >= maxPeople) return reject("full");
    if (!admitted && this.people().filter((p) => !p.admitted).length >= 20) return reject("lobby_full");

    const cohost = tok.role !== "host" && admitted && !!this.meta.cohosts?.includes(tok.p);
    const person: Person = {
      pid: tok.p,
      name: (tok.n || "Guest").slice(0, 60),
      role: tok.role === "host" || cohost ? "host" : admitted ? "member" : "guest",
      cohost: cohost || undefined,
      admitted,
      joinedAt: Date.now(),
      mic: false,
      cam: false,
      hand: 0,
      tracks: {},
    };
    server.serializeAttachment({ kind: "person", person } satisfies Attachment);
    await this.ctx.storage.put(`seen:${tok.p}`, true);
    if (admitted) await this.onAdmitted(server, person, autoAdmit);
    else {
      server.send(JSON.stringify({ t: "welcome", you: this.you(person) }));
      this.notifyHosts({ t: "knock", pid: person.pid, name: person.name });
    }
    this.broadcastState();
    await this.markActive(true);
    return new Response(null, { status: 101, webSocket: client });
  }

  private async postChat(m: ChatMsg) {
    this.chat.push(m);
    if (this.chat.length > 200) this.chat = this.chat.slice(-200);
    await this.ctx.storage.put("chat", this.chat);
    this.broadcast({ t: "chat", msg: m }, (p) => p.admitted && (!m.to || p.pid === m.pid || p.pid === m.to));
  }

  private canSee(m: ChatMsg, pid: string) {
    return !m.to || m.pid === pid || m.to === pid;
  }

  private pinnedView() {
    const m = this.meta?.pinned ? this.chat.find((x) => x.id === this.meta?.pinned) : undefined;
    return m ? { id: m.id, name: m.name, text: snippet(m, 140) } : null;
  }

  private allow(): Allow {
    return { ...DEFAULT_ALLOW, ...this.meta?.allow };
  }

  private you(p: Person) {
    return { pid: p.pid, name: p.name, role: p.role, admitted: p.admitted };
  }

  private async onAdmitted(ws: WebSocket, person: Person, issueMemberToken: boolean) {
    await this.ctx.storage.put(`admitted:${person.pid}`, true);
    if (this.meta) {
      this.meta.call ??= { startedAt: Date.now(), names: [], recorded: false };
      if (!this.meta.call.names.includes(person.name) && this.meta.call.names.length < 30) this.meta.call.names.push(person.name);
      await this.saveMeta();
    }
    let memberToken: string | undefined;
    if (person.role !== "host" || issueMemberToken) {
      memberToken = await signToken(this.env.TOKEN_SECRET, {
        r: this.meta!.code,
        p: person.pid,
        n: person.name,
        role: person.role === "host" ? "host" : "member",
        exp: Math.floor(Date.now() / 1000) + 12 * 3600,
      });
    }
    const gifKey = await loadGiphyKey(this.env).catch(() => null);
    const chat = this.chat.filter((m) => !m.to || m.pid === person.pid || m.to === person.pid).slice(-100);
    ws.send(JSON.stringify({ t: "welcome", you: this.you(person), memberToken, chat, captions: this.captions.slice(-50), gifKey, ink: this.ink.strokes, boardInk: this.boardInk, activity: activityFor(this.activity, person.pid), now: Date.now() }));
    if (this.meta?.recording) await this.sendRecToken(ws, person);
  }

  private async sendRecToken(ws: WebSocket, person: Person) {
    if (!this.meta?.recording) return;
    const recToken = await signToken(this.env.TOKEN_SECRET, {
      r: this.meta.code,
      p: person.pid,
      n: person.name,
      role: "member",
      exp: Math.floor(Date.now() / 1000) + 6 * 3600,
      rec: this.meta.recording.id,
      use: "rec",
    });
    ws.send(JSON.stringify({ t: "rec", id: this.meta.recording.id, recToken }));
  }

  // One entry per person. A socket that is closing still shows up here (inside webSocketClose too), so
  // without skipping it people who left stayed on everyone's screen. After a reconnect the old socket can
  // linger until the network notices it is dead, so the newest socket for a person wins.
  private people(gone?: WebSocket): Person[] {
    const byPid = new Map<string, Person>();
    for (const ws of this.ctx.getWebSockets("person")) {
      if (ws === gone || ws.readyState > 1) continue;
      const p = (ws.deserializeAttachment() as Attachment | null)?.person;
      if (!p) continue;
      const seen = byPid.get(p.pid);
      if (!seen || p.joinedAt >= seen.joinedAt) byPid.set(p.pid, p);
    }
    return [...byPid.values()];
  }

  private socketsFor(pid: string): WebSocket[] {
    return this.ctx.getWebSockets("person").filter((ws) => (ws.deserializeAttachment() as Attachment | null)?.person?.pid === pid);
  }

  private update(ws: WebSocket, fn: (p: Person) => void): Person | null {
    const a = ws.deserializeAttachment() as Attachment | null;
    if (!a?.person) return null;
    fn(a.person);
    ws.serializeAttachment(a);
    return a.person;
  }

  private send(ws: WebSocket, msg: unknown) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {}
  }

  private broadcast(msg: unknown, filter: (p: Person) => boolean = (p) => p.admitted) {
    const s = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets("person")) {
      const p = (ws.deserializeAttachment() as Attachment | null)?.person;
      if (p && filter(p)) {
        try {
          ws.send(s);
        } catch {}
      }
    }
  }

  private notifyHosts(msg: unknown) {
    this.broadcast(msg, (p) => p.role === "host" && p.admitted);
  }

  private stateFor(p: Person, people: Person[], cap: string) {
    const admitted = people.filter((x) => x.admitted).sort((a, b) => a.joinedAt - b.joinedAt);
    if (!p.admitted) {
      return { t: "lobby", title: this.meta?.title, hostHere: admitted.some((x) => x.role === "host"), locked: this.meta?.locked };
    }
    return {
      t: "state",
      room: {
        code: this.meta?.code,
        title: this.meta?.title,
        waiting: this.meta?.waiting,
        locked: this.meta?.locked,
        recording: this.meta?.recording ? { startedAt: this.meta.recording.startedAt } : null,
        transcript: this.meta?.transcript,
        cap,
        ink: this.ink.open,
        allow: this.allow(),
        spotlight: this.meta?.spotlight ?? null,
        pinned: this.pinnedView(),
        board: this.meta?.board ?? null,
        localRec: this.meta?.localRec ? { name: this.meta.localRec.name, startedAt: this.meta.localRec.startedAt } : null,
        parent: this.meta?.parent ?? null,
        breakout: this.meta?.breakout ? { rooms: this.meta.breakout.rooms.map((r) => ({ code: r.code, name: r.name, names: p.role === "host" ? r.names : [] })), startedAt: this.meta.breakout.startedAt } : null,
      },
      people: admitted.map((x) => ({ pid: x.pid, name: x.name, role: x.role, cohost: x.cohost, mic: x.mic, cam: x.cam, hand: x.hand, tracks: x.tracks })),
      lobby: p.role === "host" ? people.filter((x) => !x.admitted).map((x) => ({ pid: x.pid, name: x.name, since: x.joinedAt, note: x.note })) : undefined,
    };
  }

  private broadcastState(gone?: WebSocket) {
    const people = this.people(gone);
    this.followShare(people);
    if (this.meta?.spotlight && !people.some((p) => p.admitted && p.pid === this.meta?.spotlight)) {
      this.meta.spotlight = null;
      this.saveMeta().catch(() => undefined);
    }
    currentCap(this.env).then((cap) => {
      for (const ws of this.ctx.getWebSockets("person")) {
        if (ws === gone) continue;
        const p = (ws.deserializeAttachment() as Attachment | null)?.person;
        if (p) this.send(ws, this.stateFor(p, people, cap));
      }
      for (const ws of this.ctx.getWebSockets("tap")) this.send(ws, { t: "speakers", speakers: this.speakers() });
    });
  }

  private sharer(people = this.people()) {
    return people.find((p) => p.admitted && p.tracks.screen);
  }

  // Drawings belong to one share and are dropped when a different share starts. A gap with no share is
  // kept as is: a sharer's reconnect briefly shows no screen, and their drawings should survive it.
  private followShare(people: Person[]) {
    const s = this.sharer(people);
    const key = s?.tracks.screen ? `${s.pid}/${s.tracks.screen.trackName}` : null;
    if (!key || key === this.ink.for) return;
    const had = this.ink.strokes.length > 0;
    this.ink = { for: key, open: false, strokes: [] };
    this.ctx.storage.put("ink", this.ink).catch(() => undefined);
    if (had) this.broadcast({ t: "ink", op: "clear" });
  }

  private async onInk(me: Person, msg: Record<string, unknown>) {
    const sharer = this.sharer();
    if (!sharer) return;
    const canDraw = mayDraw(me, sharer.pid, this.ink.open);
    const save = () => this.ctx.storage.put("ink", this.ink);
    switch (msg.op) {
      case "add": {
        const stroke = canDraw ? cleanStroke(msg.stroke, me) : null;
        if (!stroke || this.ink.strokes.some((x) => x.id === stroke.id)) return;
        this.ink.strokes.push(stroke);
        if (this.ink.strokes.length > MAX_STROKES) this.ink.strokes = this.ink.strokes.slice(-MAX_STROKES);
        await save();
        this.broadcast({ t: "ink", op: "add", stroke });
        return;
      }
      case "remove": {
        const stroke = this.ink.strokes.find((x) => x.id === msg.id);
        if (!stroke || !mayRemove(stroke, me, sharer.pid)) return;
        this.ink.strokes = this.ink.strokes.filter((x) => x !== stroke);
        await save();
        this.broadcast({ t: "ink", op: "remove", id: stroke.id });
        return;
      }
      case "clear": {
        if (me.role !== "host" && me.pid !== sharer.pid) return;
        this.ink.strokes = [];
        await save();
        this.broadcast({ t: "ink", op: "clear" });
        return;
      }
      case "laser": {
        const dot = canDraw ? cleanLaser(msg) : null;
        if (dot) this.broadcast({ t: "ink", op: "laser", pid: me.pid, name: me.name, ...dot }, (p) => p.admitted && p.pid !== me.pid);
        return;
      }
      case "open": {
        if (me.role !== "host" && me.pid !== sharer.pid) return;
        const open = !!msg.on;
        if (open === this.ink.open) return;
        this.ink.open = open;
        await save();
        this.broadcastState();
        this.broadcast({ t: "notice", text: open ? `${me.name} let everyone draw on the shared screen.` : `${me.name} turned off drawing for others.` }, (p) => p.admitted && p.pid !== me.pid);
        return;
      }
    }
  }

  // The whiteboard works like drawing on a shared screen, with the host who opened it in the sharer's place.
  // It starts open (everyone may draw); its strokes are kept until it is closed or the call ends.
  private async onBoardInk(me: Person, msg: Record<string, unknown>) {
    const b = this.meta?.board;
    if (!b) return;
    const canDraw = mayDraw(me, b.by, b.open);
    const save = () => this.ctx.storage.put("boardInk", this.boardInk);
    switch (msg.op) {
      case "add": {
        const stroke = canDraw ? cleanStroke(msg.stroke, me) : null;
        if (!stroke || this.boardInk.some((x) => x.id === stroke.id)) return;
        this.boardInk.push(stroke);
        if (this.boardInk.length > MAX_STROKES) this.boardInk = this.boardInk.slice(-MAX_STROKES);
        await save();
        this.broadcast({ t: "ink", board: true, op: "add", stroke });
        return;
      }
      case "remove": {
        const stroke = this.boardInk.find((x) => x.id === msg.id);
        if (!stroke || !mayRemove(stroke, me, b.by)) return;
        this.boardInk = this.boardInk.filter((x) => x !== stroke);
        await save();
        this.broadcast({ t: "ink", board: true, op: "remove", id: stroke.id });
        return;
      }
      case "clear": {
        if (me.role !== "host" && me.pid !== b.by) return;
        this.boardInk = [];
        await save();
        this.broadcast({ t: "ink", board: true, op: "clear" });
        return;
      }
      case "laser": {
        const dot = canDraw ? cleanLaser(msg) : null;
        if (dot) this.broadcast({ t: "ink", board: true, op: "laser", pid: me.pid, name: me.name, ...dot }, (p) => p.admitted && p.pid !== me.pid);
        return;
      }
      case "open": {
        if (me.role !== "host" || b.open === !!msg.on) return;
        b.open = !!msg.on;
        await this.saveMeta();
        this.broadcastState();
        return;
      }
    }
  }

  private roomStub(code: string) {
    return this.env.ROOM.get(this.env.ROOM.idFromName(code));
  }

  // People who signed in as hosts (not co-hosts) move with a host token and open the host page; everyone else
  // gets a member token, which the breakout room lets straight in.
  private async seatFor(code: string, p: Person) {
    const accessHost = p.role === "host" && !p.cohost;
    const token = await signToken(this.env.TOKEN_SECRET, { r: code, p: p.pid, n: p.name, role: accessHost ? "host" : "member", exp: Math.floor(Date.now() / 1000) + 12 * 3600 });
    return { token, host: accessHost };
  }

  private async onBreakout(ws: WebSocket, me: Person, msg: Record<string, unknown>) {
    const meta = this.meta;
    if (!meta || meta.parent) return; // no rooms inside rooms
    if (msg.op === "open") {
      if (meta.breakout) return;
      const people = this.people().filter((p) => p.admitted);
      const plan = cleanPlan(msg.plan, people.map((p) => p.pid));
      if (!plan) return;
      const owner = await this.env.DB.prepare("SELECT created_by FROM rooms WHERE code = ?").bind(meta.code).first<{ created_by: string | null }>();
      const rooms: NonNullable<Meta["breakout"]>["rooms"] = [];
      for (let i = 0; i < plan.count; i++) {
        let code = newRoomCode();
        for (let t = 0; t < 3; t++) {
          const r = await this.env.DB.prepare("INSERT OR IGNORE INTO rooms (code, title, kind, created_by, created_at, parent) VALUES (?, ?, 'named', ?, ?, ?)")
            .bind(code, `${meta.title} · ${roomName(i)}`.slice(0, 60), owner?.created_by ?? null, Date.now(), meta.code)
            .run();
          if (r.meta.changes === 1) break;
          code = newRoomCode();
        }
        await this.roomStub(code).fetch("https://room/breakout-init", { method: "POST", body: JSON.stringify({ code, title: `${meta.title} · ${roomName(i)}`.slice(0, 120), parent: { code: meta.code, title: meta.title } }) });
        const inRoom = people.filter((p) => plan.assign[p.pid] === i);
        rooms.push({ code, name: roomName(i), pids: inRoom.map((p) => p.pid), names: inRoom.map((p) => p.name) });
      }
      meta.breakout = { rooms, startedAt: Date.now() };
      await this.saveMeta();
      this.broadcastState();
      for (const sock of this.ctx.getWebSockets("person")) {
        const p = (sock.deserializeAttachment() as Attachment | null)?.person;
        const room = p ? rooms.find((r) => r.pids.includes(p.pid)) : undefined;
        if (!p || !room) continue;
        this.send(sock, { t: "breakoutGo", code: room.code, name: room.name, title: `${meta.title} · ${room.name}`, ...(await this.seatFor(room.code, p)) });
      }
      return;
    }
    if (!meta.breakout) return;
    if (msg.op === "visit") {
      const room = meta.breakout.rooms.find((r) => r.code === msg.code);
      if (room) this.send(ws, { t: "breakoutGo", code: room.code, name: room.name, title: `${meta.title} · ${room.name}`, ...(await this.seatFor(room.code, me)) });
      return;
    }
    if (msg.op === "say") {
      const text = cleanNote(msg.text);
      if (!text) return;
      for (const r of meta.breakout.rooms) await this.roomStub(r.code).fetch("https://room/breakout-say", { method: "POST", body: JSON.stringify({ text, by: me.name }) });
      return;
    }
    if (msg.op === "close") {
      const rooms = meta.breakout.rooms;
      meta.breakout = null;
      await this.saveMeta();
      for (const r of rooms) await this.roomStub(r.code).fetch("https://room/breakout-end", { method: "POST" }).catch(() => undefined);
      this.broadcastState();
      this.broadcast({ t: "notice", text: `${me.name} closed the breakout rooms. Everyone is coming back.` });
    }
  }

  private async setBoard(me: Person, on: boolean) {
    if (!this.meta || on === !!this.meta.board) return;
    this.meta.board = on ? { by: me.pid, name: me.name, open: true } : null;
    await this.saveMeta();
    if (!on) {
      this.boardInk = [];
      await this.ctx.storage.delete("boardInk");
      this.broadcast({ t: "ink", board: true, op: "clear" });
    }
    this.broadcastState();
    this.broadcast({ t: "notice", text: on ? `${me.name} opened a whiteboard. Everyone can draw on it.` : `${me.name} closed the whiteboard.` }, (p) => p.admitted && p.pid !== me.pid);
  }

  private async onActivity(me: Person, msg: Record<string, unknown>) {
    const actor = { pid: me.pid, name: me.name, host: me.role === "host", mayAsk: me.role === "host" || this.allow().chat };
    const r = applyActivity(this.activity, actor, msg, Date.now(), () => randomId(10));
    if (!r) return;
    this.activity = r.next;
    await this.ctx.storage.put("activity", this.activity);
    this.sendActivity();
    if (r.notice) this.broadcast({ t: "notice", text: r.notice, act: msg.op === "poll" ? "activities" : undefined }, (p) => p.admitted && p.pid !== me.pid);
  }

  // Each person gets their own copy: it says which option they picked and which questions they upvoted.
  private sendActivity() {
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets("person")) {
      const p = (ws.deserializeAttachment() as Attachment | null)?.person;
      if (p?.admitted) this.send(ws, { t: "activity", activity: activityFor(this.activity, p.pid), now });
    }
  }

  // Polls, questions and the timer belong to one meeting; the next call in this room starts empty.
  private async clearActivity() {
    this.activity = EMPTY_ACTIVITY;
    await this.ctx.storage.delete("activity");
    this.boardInk = [];
    await this.ctx.storage.delete("boardInk");
    if (this.meta?.board) {
      this.meta.board = null;
      await this.saveMeta();
    }
  }

  private closeAll(code: number, reason: string) {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(code, reason);
      } catch {}
    }
  }

  private async markActive(active: boolean) {
    if (!this.meta?.code) return;
    await this.env.DB.prepare("UPDATE rooms SET active = ?, last_used_at = ? WHERE code = ?").bind(active ? 1 : 0, Date.now(), this.meta.code).run();
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const tags = this.ctx.getTags(ws);
    if (tags.includes("adapter")) return this.onAdapterFrame(ws, raw);
    if (tags.includes("tap")) return this.onTapMessage(ws, raw);
    if (typeof raw !== "string" || raw.length > MAX_MSG) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const me = (ws.deserializeAttachment() as Attachment | null)?.person;
    if (!me) return;
    if (msg.t === "ping") return this.send(ws, { t: "pong" });
    if (!me.admitted) {
      // The lobby can only wait, and leave a short note for the host.
      if (msg.t !== "note") return;
      this.update(ws, (p) => {
        p.note = cleanNote(msg.text) || undefined;
      });
      this.broadcastState();
      return;
    }
    const isHost = me.role === "host";

    switch (msg.t) {
      case "tracks": {
        const t = (msg.tracks || {}) as Person["tracks"];
        let clean: Person["tracks"] = {};
        for (const k of ["mic", "cam", "screen", "screenAudio"] as const) {
          const v = t[k];
          if (v && typeof v.sessionId === "string" && typeof v.trackName === "string" && v.sessionId.length < 100 && v.trackName.length < 100) {
            clean[k] = { sessionId: v.sessionId, trackName: v.trackName, location: "remote" };
          }
        }
        const allow = this.allow();
        if (!isHost && !allow.share) clean = withoutTracks(clean, "screen", "screenAudio");
        if (!isHost && !allow.unmute) {
          clean = withoutTracks(clean, "mic");
          msg.mic = false;
        }
        const before = me.tracks.mic?.trackName;
        if (clean.screen && this.replacedScreens.has(clean.screen.trackName)) clean = withoutTracks(clean, "screen", "screenAudio");
        // One presenter at a time: a new share takes over from anyone already sharing, who is told who did.
        if (clean.screen && !me.tracks.screen) {
          for (const sock of this.ctx.getWebSockets("person")) {
            const p = (sock.deserializeAttachment() as Attachment | null)?.person;
            if (!p?.admitted || p.pid === me.pid || !p.tracks.screen) continue;
            this.replacedScreens.add(p.tracks.screen.trackName);
            if (this.replacedScreens.size > 50) this.replacedScreens.delete(this.replacedScreens.values().next().value as string);
            this.update(sock, (x) => {
              x.tracks = withoutTracks(x.tracks, "screen", "screenAudio");
            });
            this.send(sock, { t: "stopShare", by: me.name, takeover: true });
          }
        }
        this.update(ws, (p) => {
          p.tracks = clean;
          p.mic = !!msg.mic;
          p.cam = !!msg.cam;
        });
        this.broadcastState();
        if (this.meta?.transcript && clean.mic && clean.mic.trackName !== before) await this.ensureAdapters();
        return;
      }
      case "diag": {
        // A browser had to pull someone's video or sound again because nothing arrived (stats.ts). Logged so a
        // call's logs show how often it happens; no names, a few per person at most.
        const n = (this.diagCount.get(me.pid) ?? 0) + 1;
        this.diagCount.set(me.pid, n);
        // "unsent": this person's mic or camera is on but its track never went out (useCall.ts).
        if (n <= 10 && (msg.what === "repull" || msg.what === "unsent") && ["video", "screen", "audio"].includes(String(msg.kind))) console.log(`media diag: ${msg.what}`, String(msg.kind), `people=${this.people().filter((p) => p.admitted).length}`);
        return;
      }
      case "chat": {
        if (!isHost && !this.allow().chat) return;
        const to = typeof msg.to === "string" ? this.people().find((p) => p.admitted && p.pid === msg.to && p.pid !== me.pid) : undefined;
        if (typeof msg.to === "string" && !to) return;
        // A reply quotes a message this person can see; a reply to a private message stays private to the same two.
        const parent = typeof msg.replyTo === "string" ? this.chat.find((m) => m.id === msg.replyTo && this.canSee(m, me.pid)) : undefined;
        const replyPriv = parent?.to && !to ? { to: parent.pid === me.pid ? parent.to : parent.pid, toName: parent.pid === me.pid ? parent.toName : parent.name } : {};
        const priv = { ...(to ? { to: to.pid, toName: to.name } : replyPriv), ...(parent ? { reply: { id: parent.id, name: parent.name, text: snippet(parent) } } : {}) };
        if (msg.gif) {
          const gif = cleanGif(msg.gif);
          if (gif) await this.postChat({ id: randomId(10), pid: me.pid, name: me.name, text: "", at: Date.now(), gif, ...priv });
          return;
        }
        const text = String(msg.text || "").trim().slice(0, 2000);
        if (!text) return;
        await this.postChat({ id: randomId(10), pid: me.pid, name: me.name, text, at: Date.now(), ...priv });
        return;
      }
      case "chatReact": {
        if (!isHost && !this.allow().react) return;
        const i = this.chat.findIndex((m) => m.id === msg.id && this.canSee(m, me.pid));
        const next = i >= 0 ? toggleReact(this.chat[i], msg.emoji, me.pid) : null;
        if (!next) return;
        this.chat[i] = next;
        await this.ctx.storage.put("chat", this.chat);
        this.broadcast({ t: "chatUpdate", msg: next }, (p) => p.admitted && this.canSee(next, p.pid));
        return;
      }
      case "hand": {
        this.update(ws, (p) => {
          p.hand = msg.up ? Date.now() : 0;
        });
        this.broadcastState();
        return;
      }
      case "react": {
        const emoji = String(msg.emoji || "");
        if (!REACTIONS.includes(emoji) || (!isHost && !this.allow().react)) return;
        this.broadcast({ t: "react", pid: me.pid, name: me.name, emoji });
        return;
      }
      case "ink":
        if (msg.board === true) await this.onBoardInk(me, msg);
        else await this.onInk(me, msg);
        return;
      case "act":
        await this.onActivity(me, msg);
        return;
      case "stats": {
        const now = Date.now();
        const secs = me.lastStatsAt ? (now - me.lastStatsAt) / 1000 : 30;
        this.update(ws, (p) => {
          p.lastStatsAt = now;
        });
        this.pendingBytes += clampReport(msg.rx, secs);
        await this.scheduleFlush();
        return;
      }
    }

    if (!isHost) return;
    const target = typeof msg.pid === "string" ? msg.pid : "";
    switch (msg.t) {
      case "admit":
      case "admitAll": {
        for (const sock of this.ctx.getWebSockets("person")) {
          const p = (sock.deserializeAttachment() as Attachment | null)?.person;
          if (!p || p.admitted || (msg.t === "admit" && p.pid !== target)) continue;
          if (this.people().filter((x) => x.admitted).length >= num(this.env.MAX_PEOPLE, 12)) {
            this.send(ws, { t: "notice", text: "The call is full." });
            break;
          }
          const updated = this.update(sock, (x) => {
            x.admitted = true;
            x.role = "member";
          });
          if (updated) await this.onAdmitted(sock, updated, true);
        }
        this.broadcastState();
        return;
      }
      case "deny": {
        for (const sock of this.socketsFor(target)) {
          const p = (sock.deserializeAttachment() as Attachment | null)?.person;
          if (p && !p.admitted) {
            this.send(sock, { t: "denied" });
            sock.close(4004, "denied");
          }
        }
        this.broadcastState();
        return;
      }
      case "mute": {
        for (const sock of this.socketsFor(target)) this.send(sock, { t: "muted", by: me.name });
        return;
      }
      case "muteAll": {
        this.broadcast({ t: "muted", by: me.name }, (p) => p.admitted && p.pid !== me.pid);
        return;
      }
      case "lowerHand": {
        for (const sock of this.socketsFor(target)) this.update(sock, lowerHand);
        this.broadcastState();
        return;
      }
      case "remove": {
        // Hosts can't remove each other; take a co-host's role away first.
        if (target === me.pid || this.people().some((p) => p.pid === target && p.role === "host")) return;
        await this.ctx.storage.delete(`admitted:${target}`);
        await this.ctx.storage.put(`removed:${target}`, true);
        for (const sock of this.socketsFor(target)) {
          this.send(sock, { t: "removed", by: me.name });
          sock.close(4005, "removed");
        }
        this.broadcastState();
        return;
      }
      case "board":
        await this.setBoard(me, !!msg.on);
        return;
      case "localRec": {
        // Nothing reaches Rondo: the file stays on the host's computer. The room only tells everyone.
        const on = !!msg.on;
        const cur = this.meta!.localRec;
        if (on && !cur) {
          this.meta!.localRec = { pid: me.pid, name: me.name, startedAt: Date.now() };
          this.broadcast({ t: "notice", text: `${me.name} is recording this call (video and sound) to their computer.` });
        } else if (!on && cur && cur.pid === me.pid) {
          this.meta!.localRec = null;
          this.broadcast({ t: "notice", text: `${me.name} stopped recording to their computer.` });
        } else return;
        await this.saveMeta();
        this.broadcastState();
        return;
      }
      case "breakout":
        await this.onBreakout(ws, me, msg);
        return;
      case "pin": {
        const m = typeof msg.id === "string" ? this.chat.find((x) => x.id === msg.id && !x.to) : undefined;
        if (msg.id !== null && !m) return;
        this.meta!.pinned = m ? m.id : null;
        await this.saveMeta();
        this.broadcastState();
        return;
      }
      case "lowerAll": {
        for (const sock of this.ctx.getWebSockets("person")) this.update(sock, lowerHand);
        this.broadcastState();
        return;
      }
      case "askUnmute": {
        for (const sock of this.socketsFor(target)) this.send(sock, { t: "askUnmute", by: me.name });
        return;
      }
      case "spotlight": {
        const on = typeof msg.pid === "string" && this.people().some((p) => p.admitted && p.pid === msg.pid);
        this.meta!.spotlight = on ? target : null;
        await this.saveMeta();
        this.broadcastState();
        return;
      }
      case "cohost": {
        const p = this.people().find((x) => x.admitted && x.pid === target);
        // Only people who joined as members can be made co-hosts, and only co-hosts can lose it.
        if (!p || p.pid === me.pid || (msg.on ? p.role === "host" : !p.cohost)) return;
        const list = new Set(this.meta!.cohosts ?? []);
        if (msg.on) list.add(p.pid);
        else list.delete(p.pid);
        this.meta!.cohosts = [...list];
        await this.saveMeta();
        for (const sock of this.socketsFor(p.pid)) {
          this.update(sock, (x) => {
            x.role = msg.on ? "host" : "member";
            x.cohost = msg.on ? true : undefined;
          });
          this.send(sock, { t: "notice", text: msg.on ? `${me.name} made you a co-host. You can now manage the meeting.` : `${me.name} removed you as a co-host.` });
          this.send(sock, { t: "role", role: msg.on ? "host" : "member" });
        }
        this.broadcastState();
        return;
      }
      case "allow": {
        const before = this.allow();
        const after = cleanAllow(msg.allow, before);
        this.meta!.allow = after;
        await this.saveMeta();
        // Switching sharing or unmuting off takes effect at once for everyone who isn't a host.
        for (const sock of this.ctx.getWebSockets("person")) {
          const p = (sock.deserializeAttachment() as Attachment | null)?.person;
          if (!p?.admitted || p.role === "host") continue;
          if (before.unmute && !after.unmute && p.tracks.mic) {
            this.update(sock, (x) => {
              x.tracks = withoutTracks(x.tracks, "mic");
              x.mic = false;
            });
            this.send(sock, { t: "muted", by: me.name });
          }
          if (before.share && !after.share && p.tracks.screen) {
            this.update(sock, (x) => {
              x.tracks = withoutTracks(x.tracks, "screen", "screenAudio");
            });
            this.send(sock, { t: "stopShare", by: me.name });
          }
        }
        for (const text of allowNotices(before, after, me.name)) this.broadcast({ t: "notice", text }, (p) => p.admitted && p.role !== "host");
        this.broadcastState();
        return;
      }
      case "lock": {
        this.meta!.locked = !!msg.on;
        await this.saveMeta();
        this.broadcastState();
        return;
      }
      case "waiting": {
        this.meta!.waiting = !!msg.on;
        await this.saveMeta();
        if (!this.meta!.waiting) {
          // Turning the waiting room off lets everyone already waiting in.
          for (const sock of this.ctx.getWebSockets("person")) {
            const p = (sock.deserializeAttachment() as Attachment | null)?.person;
            if (p && !p.admitted) {
              const u = this.update(sock, (x) => {
                x.admitted = true;
                x.role = "member";
              });
              if (u) await this.onAdmitted(sock, u, true);
            }
          }
        }
        this.broadcastState();
        return;
      }
      case "rec": {
        if (msg.on && !this.meta!.recording) await this.startRecording(me);
        else if (!msg.on && this.meta!.recording) await this.stopRecording();
        this.broadcastState();
        return;
      }
      case "transcript": {
        this.meta!.transcript = !!msg.on;
        await this.saveMeta();
        if (this.meta!.transcript) await this.ensureAdapters();
        else await this.closeAdapters();
        this.broadcastState();
        return;
      }
      case "end": {
        if (this.meta!.recording) await this.stopRecording();
        await this.closeAdapters();
        this.meta!.endedAt = Date.now();
        this.meta!.transcript = false;
        await this.saveMeta();
        await this.saveTranscript();
        this.broadcast({ t: "ended", reason: "host" }, () => true);
        this.closeAll(4002, "ended");
        await this.ctx.storage.deleteAlarm();
        await this.flush();
        await this.markActive(false);
        const notes = this.notesNow();
        await this.clearActivity();
        await this.finishCall(notes);
        return;
      }
    }
  }

  async webSocketClose(ws: WebSocket) {
    await this.onGone(ws);
  }

  async webSocketError(ws: WebSocket) {
    await this.onGone(ws);
  }

  private async onGone(ws: WebSocket) {
    const tags = this.ctx.getTags(ws);
    if (tags.includes("tap")) {
      if (this.ctx.getWebSockets("tap").filter((s) => s !== ws).length === 0) await this.closeAdapters();
      return;
    }
    if (tags.includes("adapter")) return;
    const left = (ws.deserializeAttachment() as Attachment | null)?.person;
    const remaining = this.people(ws);
    if (left && !remaining.some((p) => p.pid === left.pid)) {
      if (this.adapters.has(left.pid)) await this.closeAdapters([left.pid]);
      if (this.meta?.localRec?.pid === left.pid) {
        this.meta.localRec = null;
        await this.saveMeta();
      }
    }
    this.broadcastState(ws);
    if (remaining.filter((p) => p.admitted).length === 0) {
      // Everyone may be away in breakout rooms; the meeting isn't over until the rooms close.
      if (this.meta?.breakout) {
        await this.flush();
        return;
      }
      if (this.meta?.recording) await this.stopRecording();
      await this.closeAdapters();
      await this.saveTranscript();
      await this.flush();
      await this.markActive(false);
      const notes = this.notesNow();
      await this.clearActivity();
      await this.finishCall(notes);
    }
  }

  // Taken before the activity is cleared, for the Cairn row (see notes.ts).
  private notesNow(): string {
    const startedAt = this.meta?.call?.startedAt ?? Date.now();
    const pin = this.meta?.pinned ? this.chat.find((m) => m.id === this.meta?.pinned && !m.to && m.at >= startedAt) : undefined;
    return meetingNotes({ activity: this.activity, chat: this.chat, pinned: pin ? { name: pin.name, text: snippet(pin, 300) } : null, startedAt });
  }

  private async finishCall(notes = "") {
    const call = this.meta?.call;
    if (!this.meta || !call) return;
    this.meta.call = undefined;
    await this.saveMeta();
    const room = await this.env.DB.prepare("SELECT kind, created_by, parent FROM rooms WHERE code = ?").bind(this.meta.code).first<{ kind: string; created_by: string | null; parent: string | null }>();
    this.ctx.waitUntil(
      logMeeting(this.env, {
        code: this.meta.code,
        title: this.meta.title,
        kind: room?.kind ?? "instant",
        owner: room?.created_by ?? null,
        startedAt: call.startedAt,
        endedAt: Date.now(),
        names: call.names,
        recorded: call.recorded,
        breakout: !!(room?.parent || this.meta.parent),
        notes,
      }),
    );
  }

  // Usage reports are batched into one D1 write per minute per room.
  private async scheduleFlush() {
    const at = await this.ctx.storage.getAlarm();
    if (!at) await this.ctx.storage.setAlarm(Date.now() + 60_000);
  }

  private async flush() {
    const bytes = this.pendingBytes;
    this.pendingBytes = 0;
    if (bytes > 0) await addEstimate(this.env.DB, bytes);
  }

  async alarm() {
    await this.flush();
    if (this.people().some((p) => p.admitted)) await this.ctx.storage.setAlarm(Date.now() + 60_000);
  }

  // Recording: every browser records its own microphone and uploads it in pieces (see /api/rec).
  // Per-person files keep speaker names exact and cost no Realtime egress.
  private async startRecording(by: Person) {
    const id = randomId(14);
    const days = num(this.env.REC_RETENTION_DAYS, 30);
    const now = Date.now();
    await this.env.DB.prepare("INSERT INTO recordings (id, room_code, title, started_by, started_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, this.meta!.code, this.meta!.title, by.name, now, now + days * 86400_000)
      .run();
    this.meta!.recording = { id, startedAt: now, by: by.name };
    if (this.meta!.call) this.meta!.call.recorded = true;
    await this.saveMeta();
    for (const ws of this.ctx.getWebSockets("person")) {
      const p = (ws.deserializeAttachment() as Attachment | null)?.person;
      if (p?.admitted) await this.sendRecToken(ws, p);
    }
    this.broadcast({ t: "notice", text: `${by.name} started recording. Everyone's audio is being saved.` });
  }

  private async stopRecording() {
    const rec = this.meta!.recording;
    if (!rec) return;
    await this.env.DB.prepare("UPDATE recordings SET ended_at = ? WHERE id = ?").bind(Date.now(), rec.id).run();
    this.meta!.recording = null;
    await this.saveMeta();
    this.broadcast({ t: "recStop", id: rec.id });
  }

  // Live captions through Minuet. When a Minuet tap is connected and the host turned captions on, the
  // SFU streams each person's microphone to /adapter (PCM), this room downsamples it to 16 kHz mono and
  // passes it to the tap tagged with the speaker, and Minuet sends caption lines back.
  private speakers(): Speaker[] {
    return this.people()
      .filter((p) => p.admitted)
      .map((p) => {
        if (!this.speakerIndex.has(p.pid)) this.speakerIndex.set(p.pid, this.speakerIndex.size + 1);
        return { index: this.speakerIndex.get(p.pid)!, pid: p.pid, name: p.name };
      });
  }

  private async ensureAdapters() {
    if (!this.meta?.transcript || this.ctx.getWebSockets("tap").length === 0) return;
    const want = this.people().filter((p) => p.admitted && p.tracks.mic && !this.adapters.has(p.pid));
    if (want.length === 0) return;
    const base = this.env.PUBLIC_URL.replace(/^http/, "ws");
    for (let i = 0; i < want.length; i += 4) {
      const batch = want.slice(i, i + 4);
      const tracks = await Promise.all(
        batch.map(async (p) => {
          const k = await signToken(this.env.TOKEN_SECRET, { r: this.meta!.code, p: p.pid, n: p.name, role: "member", exp: Math.floor(Date.now() / 1000) + 12 * 3600, use: "adapter" });
          return {
            location: "remote",
            sessionId: p.tracks.mic!.sessionId,
            trackName: p.tracks.mic!.trackName,
            endpoint: `${base}/adapter/${this.meta!.code}/${p.pid}?k=${encodeURIComponent(k)}`,
            outputCodec: "pcm",
          };
        }),
      );
      const res = await fetch(`https://rtc.live.cloudflare.com/v1/apps/${this.env.REALTIME_APP_ID}/adapters/websocket/new`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.env.REALTIME_APP_SECRET}`, "Content-Type": "application/json" },
        body: JSON.stringify({ tracks }),
      });
      if (!res.ok) continue;
      const body = (await res.json()) as { tracks?: { adapterId?: string; endpoint?: string }[] };
      body.tracks?.forEach((t, j) => {
        if (t.adapterId) this.adapters.set(batch[j].pid, t.adapterId);
      });
    }
    await this.ctx.storage.put("adapters", [...this.adapters]);
  }

  private async closeAdapters(pids?: string[]) {
    const ids = [...this.adapters].filter(([pid]) => !pids || pids.includes(pid));
    if (ids.length === 0) return;
    await fetch(`https://rtc.live.cloudflare.com/v1/apps/${this.env.REALTIME_APP_ID}/adapters/websocket/close`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.env.REALTIME_APP_SECRET}`, "Content-Type": "application/json" },
      body: JSON.stringify({ tracks: ids.map(([, adapterId]) => ({ adapterId })) }),
    }).catch(() => undefined);
    for (const [pid] of ids) this.adapters.delete(pid);
    await this.ctx.storage.put("adapters", [...this.adapters]);
    for (const ws of this.ctx.getWebSockets("adapter")) {
      const a = ws.deserializeAttachment() as Attachment | null;
      if (a?.adapterPid && ids.some(([pid]) => pid === a.adapterPid)) {
        try {
          ws.close(1000, "closed");
        } catch {}
      }
    }
  }

  private onAdapterFrame(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw === "string") return;
    // Every byte the SFU sends here is billed Realtime egress, so it is metered exactly.
    this.pendingBytes += raw.byteLength;
    const pid = (ws.deserializeAttachment() as Attachment | null)?.adapterPid;
    const taps = this.ctx.getWebSockets("tap");
    if (!pid || taps.length === 0) return;
    const pkt = decodePacket(new Uint8Array(raw));
    if (!pkt?.payload) return;
    if (!this.speakerIndex.has(pid)) this.speakers();
    const idx = this.speakerIndex.get(pid) ?? 0;
    const pcm = downmixTo16k(pkt.payload);
    const out = new Uint8Array(2 + pcm.byteLength);
    out[0] = idx & 0xff;
    out[1] = (idx >> 8) & 0xff;
    out.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), 2);
    for (const t of taps) {
      try {
        t.send(out);
      } catch {}
    }
  }

  private async onTapMessage(_ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== "string" || raw.length > MAX_MSG) return;
    let msg: { t?: string; pid?: string; index?: number; text?: string; final?: boolean };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.t !== "caption") return;
    const sp = this.speakers().find((s) => s.pid === msg.pid || s.index === msg.index);
    const text = String(msg.text || "").trim().slice(0, 1000);
    if (!sp || !text) return;
    this.broadcast({ t: "caption", pid: sp.pid, name: sp.name, text, final: !!msg.final });
    if (msg.final) {
      this.captions.push({ pid: sp.pid, name: sp.name, text, at: Date.now() });
      if (this.captions.length > 5000) this.captions = this.captions.slice(-5000);
      await this.ctx.storage.put("captions", this.captions);
    }
  }

  // When a call with captions ends, the transcript is saved next to the recordings (same retention).
  private async saveTranscript() {
    if (this.captions.length === 0 || !this.meta) return;
    const lines = this.captions.map((c) => `[${new Date(c.at).toISOString().slice(11, 19)}] ${c.name}: ${c.text}`).join("\n");
    const id = `t-${randomId(12)}`;
    const key = `transcripts/${this.meta.code}/${id}.txt`;
    await this.env.REC.put(key, lines, { httpMetadata: { contentType: "text/plain; charset=utf-8" } });
    const days = num(this.env.REC_RETENTION_DAYS, 30);
    const now = Date.now();
    await this.env.DB.prepare(
      "INSERT INTO recordings (id, room_code, title, started_by, started_at, ended_at, expires_at, bytes, transcript_key) VALUES (?, ?, ?, 'Minuet', ?, ?, ?, ?, ?)",
    )
      .bind(id, this.meta.code, `${this.meta.title} (transcript)`, this.captions[0].at, now, now + days * 86400_000, lines.length, key)
      .run();
    this.captions = [];
    await this.ctx.storage.delete("captions");
  }
}

const lowerHand = (p: Person) => {
  p.hand = 0;
};

// A copy of a person's tracks without the named ones (instead of `delete`, which de-optimises the object).
function withoutTracks(t: Person["tracks"], ...drop: (keyof Person["tracks"])[]): Person["tracks"] {
  const out: Person["tracks"] = {};
  for (const k of Object.keys(t) as (keyof Person["tracks"])[]) if (!drop.includes(k)) out[k] = t[k];
  return out;
}
