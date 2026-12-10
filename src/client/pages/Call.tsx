import {
  Captions,
  Check,
  Copy,
  Hand,
  Lock,
  LockOpen,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  MoreHorizontal,
  PhoneOff,
  Send,
  Smile,
  Sparkles,
  UserMinus,
  Users,
  Video,
  VideoOff,
  Wand2,
  X,
  Circle,
  DoorOpen,
  Download,
  FileText,
  Paperclip,
} from "lucide-react";
import { type ClipboardEvent, type DragEvent, type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type Seat, api, clearSeat, roomLink } from "../api";
import { unlockAudio, useRemoteAudio } from "../components/AudioOut";
import { BrandMark } from "../components/Brand";
import { type Rid, Tile, usePulledVideo } from "../components/Tile";
import { blurSupported } from "../media/blur";
import type { Local } from "../media/local";
import { useCall } from "../room/useCall";
import { type RoomSocket, useRoomSocket } from "../room/useRoomSocket";
import type { ChatFile, PersonView } from "../room/types";
import { DeviceSelect, EffectToggles, SpeakerSelect, useObs } from "./Join";
import type { PartyTracks } from "partytracks/client";

const REACTIONS = ["👏", "😂", "❤️", "👍", "🎉", "😮", "🤔", "🙌"];

function Ctl(props: { label: string; onClick: () => void; state?: "on" | "off"; children: ReactNode; count?: number; pressed?: boolean; className?: string }) {
  return (
    <button className={`ctl ${props.state ?? ""} ${props.className ?? ""}`} onClick={props.onClick} aria-label={props.label} title={props.label} aria-pressed={props.pressed}>
      {props.children}
      {props.count ? <span className="count">{props.count}</span> : null}
    </button>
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

function gridFor(n: number, w: number, h: number, gap = 10) {
  let best = { cols: 1, tileW: 0 };
  for (let cols = 1; cols <= Math.min(n, 4); cols++) {
    const rows = Math.ceil(n / cols);
    const tileW = Math.min((w - gap * (cols - 1)) / cols, ((h - gap * (rows - 1)) / rows) * 1.6);
    if (tileW > best.tileW) best = { cols, tileW };
  }
  return { cols: best.cols, tileW: Math.max(120, Math.floor(best.tileW)) };
}

const ridFor = (w: number): Rid => (w >= 560 ? "h" : w >= 260 ? "m" : "l");

function RemoteTile(props: {
  p: PersonView;
  pt: PartyTracks | null;
  audio: MediaStreamTrack | null;
  width: number;
  screen?: boolean;
  isHost: boolean;
  send: RoomSocket["send"];
  pinned: boolean;
  onPin: () => void;
}) {
  const { p, pt, screen } = props;
  const meta = screen ? p.tracks.screen : p.tracks.cam;
  const video = usePulledVideo(pt, screen || p.cam ? meta : undefined, ridFor(props.width), !screen);
  const [menu, setMenu] = useState(false);
  const hostMenu =
    props.isHost && !screen ? (
      <span style={{ position: "relative", display: "inline-block" }}>
        <button className="icon-btn" style={{ background: "var(--overlay)", color: "var(--tile-text)" }} onClick={() => setMenu((m) => !m)} aria-label={`Host actions for ${p.name}`} aria-expanded={menu}>
          <MoreHorizontal className="icon" />
        </button>
        {menu && (
          <div className="menu" style={{ bottom: "auto", top: 42, left: 0, transform: "none", minWidth: 200 }} onMouseLeave={() => setMenu(false)}>
            <button onClick={() => (props.send({ t: "mute", pid: p.pid }), setMenu(false))} disabled={!p.mic}>
              <MicOff size={18} /> Mute
            </button>
            {p.hand ? (
              <button onClick={() => (props.send({ t: "lowerHand", pid: p.pid }), setMenu(false))}>
                <Hand size={18} /> Lower hand
              </button>
            ) : null}
            {p.role !== "host" && (
              <button onClick={() => (props.send({ t: "remove", pid: p.pid }), setMenu(false))}>
                <UserMinus size={18} /> Remove from call
              </button>
            )}
          </div>
        )}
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
      menu={hostMenu}
    />
  );
}

function SelfTile(props: { local: Local; name: string; pid: string; hand: boolean; screen?: boolean }) {
  const { local } = props;
  const camOn = useObs(local.camera.isBroadcasting$, false);
  const micOn = useObs(local.mic.isBroadcasting$, false);
  const cam = useObs(local.camera.broadcastTrack$, null as MediaStreamTrack | null);
  const screen = useObs(local.screen.video.broadcastTrack$, null as MediaStreamTrack | null);
  const mic = useObs(local.mic.localMonitorTrack$, null as MediaStreamTrack | null);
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
      mirror={!props.screen}
      screen={props.screen}
    />
  );
}

const MAX_FILE = 25 * 1024 * 1024;
const ACCEPT =
  "image/png,image/jpeg,image/gif,image/webp,.heic,video/mp4,video/webm,video/quicktime,.m4v,audio/*,.pdf,.txt,.csv,.md,.rtf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.key,.pages,.numbers,.zip";
const INLINE_IMG = /^image\/(png|jpeg|gif|webp)$/;
const INLINE_VIDEO = /^video\/(mp4|webm)$/;
const INLINE_AUDIO = /^audio\/(mpeg|mp4|wav|ogg)$/;
const size = (b: number) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

function uploadFile(code: string, token: string, file: File, onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/files/${code}?t=${encodeURIComponent(token)}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-File-Name", encodeURIComponent(file.name || "pasted-image.png"));
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let msg = "Couldn't send that file.";
      try {
        msg = (JSON.parse(xhr.responseText) as { message?: string }).message || msg;
      } catch {}
      reject(new Error(msg));
    };
    xhr.onerror = () => reject(new Error("Couldn't send that file. Check your connection."));
    xhr.send(file);
  });
}

function Attachment({ file }: { file: ChatFile }) {
  if (INLINE_IMG.test(file.mime)) {
    return (
      <a className="att att-media" href={file.url} target="_blank" rel="noopener noreferrer" title={`Open ${file.name}`}>
        <img src={file.url} alt={file.name} loading="lazy" />
      </a>
    );
  }
  if (INLINE_VIDEO.test(file.mime)) {
    return (
      <div className="att att-media">
        <video src={file.url} controls preload="metadata" aria-label={file.name} />
      </div>
    );
  }
  return (
    <div className="att att-file">
      <FileText size={20} aria-hidden="true" />
      <div className="att-meta">
        <div className="att-name" title={file.name}>
          {file.name}
        </div>
        <div className="small muted">{size(file.bytes)}</div>
        {INLINE_AUDIO.test(file.mime) && <audio src={file.url} controls preload="none" aria-label={file.name} />}
      </div>
      <a className="icon-btn" href={file.url} download={file.name} aria-label={`Download ${file.name}`} title="Download">
        <Download className="icon" />
      </a>
    </div>
  );
}

function ChatPanel({ rs, selfPid, code, token, onClose }: { rs: RoomSocket; selfPid: string; code: string; token: string | null; onClose: () => void }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState<{ name: string; pct: number } | null>(null);
  const [fileError, setFileError] = useState("");
  const [dragging, setDragging] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    rs.markRead();
    end.current?.scrollIntoView({ block: "end" });
  }, [rs.chat.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    rs.send({ t: "chat", text });
    setText("");
  };
  const sendFiles = async (files: File[]) => {
    if (!token || !files.length) return;
    setFileError("");
    for (const f of files.slice(0, 5)) {
      if (f.size > MAX_FILE) {
        setFileError(`${f.name} is over 25 MB.`);
        continue;
      }
      setSending({ name: f.name || "Picture", pct: 0 });
      try {
        await uploadFile(code, token, f, (pct) => setSending({ name: f.name || "Picture", pct }));
      } catch (e) {
        setFileError(e instanceof Error ? e.message : "Couldn't send that file.");
      }
    }
    setSending(null);
  };
  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    if (files.length) {
      e.preventDefault();
      sendFiles(files);
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    sendFiles([...e.dataTransfer.files]);
  };
  return (
    <aside
      className={`panel ${dragging ? "dropping" : ""}`}
      aria-label="Chat"
      onDragOver={(e) => {
        if (token && e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={onDrop}
    >
      <div className="panel-head">
        <h2>Chat</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close chat">
          <X className="icon" />
        </button>
      </div>
      <div className="panel-body" aria-live="polite">
        {rs.chat.length === 0 && <p className="small muted">Messages and files are seen by everyone in the call. Messages disappear when it ends; the host keeps shared files for 30 days.</p>}
        {rs.chat.map((m) => (
          <div key={m.id} className={`msg ${m.pid === selfPid ? "mine" : ""}`}>
            <div className="msg-who">
              {m.pid === selfPid ? "You" : m.name} · {new Date(m.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
            </div>
            {m.file ? <Attachment file={m.file} /> : <div className="msg-text">{m.text}</div>}
          </div>
        ))}
        <div ref={end} />
      </div>
      <div className="panel-foot chat-foot">
        {sending && (
          <div className="upload" role="status">
            <span className="att-name">Sending {sending.name}</span>
            <span className="small muted">{sending.pct}%</span>
            <span className="upload-bar">
              <span style={{ width: `${sending.pct}%` }} />
            </span>
          </div>
        )}
        {fileError && (
          <div className="upload upload-error" role="alert">
            <span className="grow">{fileError}</span>
            <button className="icon-btn" onClick={() => setFileError("")} aria-label="Dismiss">
              <X className="icon" />
            </button>
          </div>
        )}
        <form className="chat-form" onSubmit={submit}>
          <input
            ref={picker}
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            onChange={(e) => {
              sendFiles([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
          <button type="button" className="icon-btn attach" onClick={() => picker.current?.click()} disabled={!token || !!sending} aria-label="Share a file or picture" title="Share a file or picture">
            <Paperclip className="icon" />
          </button>
          <label htmlFor="chat-input" className="sr-only">
            Message
          </label>
          <input id="chat-input" className="input" value={text} onChange={(e) => setText(e.target.value)} onPaste={onPaste} placeholder="Send a message" maxLength={2000} autoComplete="off" />
          <button className="btn btn-primary btn-sm" type="submit" aria-label="Send" disabled={!text.trim()}>
            <Send size={16} />
          </button>
        </form>
      </div>
      {dragging && <div className="drop-hint">Drop to share with everyone in the call</div>}
    </aside>
  );
}

function PeoplePanel({ rs, isHost, onClose }: { rs: RoomSocket; isHost: boolean; onClose: () => void }) {
  const hands = rs.people.filter((p) => p.hand).sort((a, b) => a.hand - b.hand);
  return (
    <aside className="panel" aria-label="People">
      <div className="panel-head">
        <h2>People ({rs.people.length})</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close people">
          <X className="icon" />
        </button>
      </div>
      <div className="panel-body">
        {isHost && rs.lobby.length > 0 && (
          <>
            <div className="group-label" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>Waiting to join ({rs.lobby.length})</span>
              {rs.lobby.length > 1 && (
                <button className="btn btn-sm" onClick={() => rs.send({ t: "admitAll" })}>
                  Let everyone in
                </button>
              )}
            </div>
            {rs.lobby.map((l) => (
              <div className="person" key={l.pid}>
                <span className="person-name">{l.name}</span>
                <button className="btn btn-sm btn-primary" onClick={() => rs.send({ t: "admit", pid: l.pid })}>
                  Let in
                </button>
                <button className="btn btn-sm btn-ghost" onClick={() => rs.send({ t: "deny", pid: l.pid })} aria-label={`Don't let ${l.name} in`}>
                  <X size={16} />
                </button>
              </div>
            ))}
          </>
        )}
        {hands.length > 0 && (
          <>
            <div className="group-label">Hands raised</div>
            {hands.map((p, i) => (
              <div className="person" key={p.pid}>
                <span className="badge badge-hand" aria-hidden="true">
                  {i + 1}
                </span>
                <span className="person-name">{p.name}</span>
                {isHost && (
                  <button className="btn btn-sm btn-ghost" onClick={() => rs.send({ t: "lowerHand", pid: p.pid })}>
                    Lower
                  </button>
                )}
              </div>
            ))}
          </>
        )}
        <div className="group-label">In the call</div>
        {rs.people.map((p) => (
          <div className="person" key={p.pid}>
            <span className="person-name">
              {p.name}
              {p.pid === rs.you?.pid ? " (you)" : ""}
              {p.role === "host" ? <span className="chip" style={{ marginLeft: 6 }}>Host</span> : null}
            </span>
            {p.mic ? <Mic size={16} aria-label="Mic on" /> : <MicOff size={16} aria-label="Muted" className="muted" />}
            {isHost && p.pid !== rs.you?.pid && (
              <span className="person-actions">
                <button className="icon-btn" onClick={() => rs.send({ t: "mute", pid: p.pid })} disabled={!p.mic} aria-label={`Mute ${p.name}`} title="Mute">
                  <MicOff className="icon" />
                </button>
                {p.role !== "host" && (
                  <button className="icon-btn" onClick={() => rs.send({ t: "remove", pid: p.pid })} aria-label={`Remove ${p.name}`} title="Remove">
                    <UserMinus className="icon" />
                  </button>
                )}
              </span>
            )}
          </div>
        ))}
      </div>
      <div className="panel-foot">
        <CopyRoomLink code={rs.room?.code ?? ""} full />
      </div>
    </aside>
  );
}

function CopyRoomLink({ code, full }: { code: string; full?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className={`btn btn-sm ${full ? "" : "btn-ghost"}`}
      style={full ? { width: "100%" } : undefined}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(roomLink(code));
          setDone(true);
          setTimeout(() => setDone(false), 1800);
        } catch {}
      }}
    >
      {done ? <Check size={16} /> : <Copy size={16} />} {done ? "Copied" : full ? "Copy the invite link" : <span className="hide-sm">Invite</span>}
    </button>
  );
}

function SettingsPanel({ onClose }: { onClose: () => void }) {
  return (
    <aside className="panel" aria-label="Settings">
      <div className="panel-head">
        <h2>Audio and video</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close settings">
          <X className="icon" />
        </button>
      </div>
      <div className="panel-body">
        <div className="group-label">Devices</div>
        <DeviceSelect kind="mic" />
        <DeviceSelect kind="camera" />
        <SpeakerSelect />
        <div className="group-label">Effects</div>
        <EffectToggles />
      </div>
      <div />
    </aside>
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
        <button className="icon-btn" onClick={onClose} aria-label="Close live captions">
          <X className="icon" />
        </button>
      </div>
      <p className="small muted">
        Minuet on your computer listens to each person's own audio, so every line has the right name. Nobody else installs anything. Captions show for everyone and the transcript is saved with your recordings.
      </p>
      <p className="small popover-note">Minuet's Rondo connection is still being built, so captions won't start yet.</p>
      <div className="popover-actions">
        {link ? (
          <a className="btn btn-primary" href={link} onClick={() => send({ t: "transcript", on: true })}>
            <Captions size={18} /> Open in Minuet
          </a>
        ) : (
          <span className="small muted">{link === "" ? "Couldn't make a Minuet link." : "Preparing..."}</span>
        )}
        {tap && (
          <button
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
            <button className="btn btn-sm btn-outline-danger" onClick={() => (send({ t: "transcript", on: false }), onClose())}>
              Turn captions off
            </button>
          )}
          <button className="btn btn-sm" onClick={onClose}>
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
    <div className="center-note">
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
          <button className="btn btn-primary" onClick={onRejoin}>
            Rejoin
          </button>
        )}
        <p className="small muted" style={{ margin: 0 }}>
          Rondo meetings run in the browser. Nothing to install.
        </p>
      </div>
    </div>
  );
}

export function Call({ seat, onLeave, local }: { seat: Seat; onLeave: () => void; local: Local }) {
  const rs = useRoomSocket(seat);
  const [left, setLeft] = useState(false);
  const active = rs.phase === "in" && !left;
  const notice = useCallback((text: string) => setLocalNotices((n) => [...n.slice(-2), text]), []);
  const [localNotices, setLocalNotices] = useState<string[]>([]);
  const call = useCall({ mediaToken: rs.mediaToken, active, local, send: rs.send, rec: rs.rec, onNotice: notice });
  const remoteAudio = useRemoteAudio(active ? call.partyTracks : null, rs.people, rs.you?.pid);
  const [panel, setPanel] = useState<null | "chat" | "people" | "settings">(null);
  const [menu, setMenu] = useState<null | "more" | "react" | "leave" | "captions">(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const startedAt = useRef(Date.now());
  const maxPeople = useRef(1);
  const isHost = rs.you?.role === "host";
  const micOn = useObs(local.mic.isBroadcasting$, false);
  const camOn = useObs(local.camera.isBroadcasting$, false);
  const sharing = useObs(local.screen.video.isBroadcasting$, false);
  const blur = useObs(local.blur$, local.blur$.value);
  const noise = useObs(local.noise$, local.noise$.value);
  const [stageRef, box] = useBox<HTMLDivElement>();
  const canShare = typeof navigator !== "undefined" && !!navigator.mediaDevices && "getDisplayMedia" in navigator.mediaDevices;
  maxPeople.current = Math.max(maxPeople.current, rs.people.length);

  const me = rs.people.find((p) => p.pid === rs.you?.pid);
  const handUp = !!me?.hand;

  useEffect(() => {
    if (rs.mutedBy) {
      local.mic.stopBroadcasting();
      notice(`${rs.mutedBy.by} muted you. Unmute when you're ready to talk.`);
    }
  }, [rs.mutedBy, local, notice]);

  useEffect(() => {
    document.title = `${rs.lobby.length && isHost ? `(${rs.lobby.length}) ` : ""}${rs.room?.title ?? seat.title} · Rondo`;
  }, [rs.lobby.length, isHost, rs.room?.title, seat.title]);

  // Stop camera, screen and pushing when the call is over for us.
  const over = left || ["ended", "removed", "denied", "rejected"].includes(rs.phase);
  useEffect(() => {
    if (!over) return;
    local.screen.stopBroadcasting();
    local.camera.stopBroadcasting();
    clearSeat(seat.code);
  }, [over, local, seat.code]);

  const leave = () => {
    setLeft(true);
    setMenu(null);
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
      <div className="center-note">
        <div>
          <BrandMark />
          <h1>{msg}</h1>
          <button className="btn" onClick={() => (clearSeat(seat.code), onLeave())}>
            Back
          </button>
        </div>
      </div>
    );
  }
  if (rs.phase === "connecting" && !rs.you) {
    return (
      <div className="center-note">
        <div>
          <div className="pulse" aria-hidden="true">
            <i />
            <i />
            <i />
            <b />
          </div>
          <h1>Connecting...</h1>
        </div>
      </div>
    );
  }
  if (rs.phase === "lobby") {
    return (
      <div className="center-note">
        <div className="lobby-wait">
          <div className="pulse" aria-hidden="true">
            <i />
            <i />
            <i />
            <b />
          </div>
          <h1>{rs.lobbyInfo?.hostHere ? "The host will let you in soon" : "Waiting for the host to join"}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {rs.lobbyInfo?.title ?? seat.title}. Stay on this page; it moves you in by itself.
          </p>
          <button className="btn" onClick={leave}>
            Leave
          </button>
        </div>
      </div>
    );
  }

  // ---------- in the call ----------
  const screenSharer = rs.people.find((p) => p.tracks.screen);
  const focus: null | { kind: "screen" | "person"; pid: string } = screenSharer
    ? { kind: "screen", pid: screenSharer.pid }
    : pinned && rs.people.some((p) => p.pid === pinned)
      ? { kind: "person", pid: pinned }
      : null;
  const tiles = rs.people.filter((p) => !(focus?.kind === "person" && p.pid === focus.pid));
  const filmH = 120;
  const g = focus ? { cols: 0, tileW: 180 } : gridFor(Math.max(1, rs.people.length), box.w - 24, box.h - 12);
  const focusW = focus ? Math.min(box.w - 24, (box.h - filmH - 20) * 1.6) : 0;

  const renderPerson = (p: PersonView, width: number) =>
    p.pid === rs.you?.pid ? (
      <SelfTile key={p.pid} local={local} name={p.name} pid={p.pid} hand={!!p.hand} />
    ) : (
      <RemoteTile
        key={p.pid}
        p={p}
        pt={call.partyTracks}
        audio={remoteAudio[p.pid] ?? null}
        width={width}
        isHost={isHost}
        send={rs.send}
        pinned={pinned === p.pid}
        onPin={() => setPinned((x) => (x === p.pid ? null : p.pid))}
      />
    );

  const focusTile = () => {
    if (!focus) return null;
    const p = rs.people.find((x) => x.pid === focus.pid)!;
    if (focus.kind === "screen") {
      return p.pid === rs.you?.pid ? (
        <SelfTile local={local} name={p.name} pid={p.pid} hand={false} screen />
      ) : (
        <RemoteTile p={p} pt={call.partyTracks} audio={null} width={focusW} screen isHost={isHost} send={rs.send} pinned={false} onPin={() => undefined} />
      );
    }
    return renderPerson(p, focusW);
  };

  const lobbyNames = new Set(rs.lobby.map((l) => l.name));
  const notices = [...rs.notices.filter((n) => !n.text.endsWith("is waiting to join.") || lobbyNames.has(n.text.replace(" is waiting to join.", ""))).map((n) => ({ key: `r${n.id}`, text: n.text, dismiss: () => rs.dismissNotice(n.id) })), ...localNotices.map((t, i) => ({ key: `l${i}`, text: t, dismiss: () => setLocalNotices((n) => n.filter((x) => x !== t)) }))];
  const room = rs.room;

  return (
    <div className="call" onPointerDown={unlockAudio}>
      <header className="call-top">
        <div className="call-title">
          <BrandMark />
          <strong>{room?.title ?? seat.title}</strong>
          {room?.recording && <span className="rec-dot">REC</span>}
          {room?.locked && <Lock size={16} aria-label="Locked" />}
          {call.connection === "connecting" || call.connection === "disconnected" ? <span className="chip">Reconnecting...</span> : null}
        </div>
        <CopyRoomLink code={room?.code ?? seat.code} />
      </header>

      <div className="call-body">
        <div className={`stage ${focus ? "has-focus" : ""}`} ref={stageRef}>
          {focus ? (
            <>
              <div style={{ display: "grid", placeItems: "center", minHeight: 0 }}>
                <div style={{ width: focusW, maxWidth: "100%" }}>{focusTile()}</div>
              </div>
              <div className="film">{tiles.map((p) => renderPerson(p, 180))}</div>
            </>
          ) : (
            <div className="grid" style={{ gridTemplateColumns: `repeat(${g.cols}, ${g.tileW}px)` }}>
              {rs.people.map((p) => renderPerson(p, g.tileW))}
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

          {notices.length > 0 && (
            <div className="toasts" role="status">
              {notices.map((n) => (
                <div className="toast" key={n.key}>
                  <span className="grow">{n.text}</span>
                  {isHost && rs.lobby.length > 0 && n.text.includes("waiting") && (
                    <button className="btn btn-sm btn-primary" onClick={() => (setPanel("people"), n.dismiss())}>
                      See
                    </button>
                  )}
                  <button className="icon-btn" onClick={n.dismiss} aria-label="Dismiss">
                    <X className="icon" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {call.error && (
            <div className="toasts">
              <div className="toast">{call.error}</div>
            </div>
          )}
        </div>
        {panel === "chat" && <ChatPanel rs={rs} selfPid={rs.you?.pid ?? ""} code={room?.code ?? seat.code} token={rs.mediaToken} onClose={() => setPanel(null)} />}
        {panel === "people" && <PeoplePanel rs={rs} isHost={isHost} onClose={() => setPanel(null)} />}
        {panel === "settings" && <SettingsPanel onClose={() => setPanel(null)} />}
      </div>

      <div className="controls-wrap">
      <nav className="controls" aria-label="Call controls">
        <Ctl label={micOn ? "Mute microphone" : "Unmute microphone"} state={micOn ? undefined : "off"} pressed={!micOn} onClick={() => local.mic.toggleBroadcasting()}>
          {micOn ? <Mic className="icon" /> : <MicOff className="icon" />}
        </Ctl>
        <Ctl label={camOn ? "Turn camera off" : "Turn camera on"} state={camOn ? undefined : "off"} pressed={!camOn} onClick={() => (camOn ? local.camera.stopBroadcasting() : local.camera.startBroadcasting())}>
          {camOn ? <Video className="icon" /> : <VideoOff className="icon" />}
        </Ctl>
        {canShare && (
          <Ctl
            className="hide-sm"
            label={sharing ? "Stop sharing your screen" : screenSharer ? `${screenSharer.name} is sharing` : "Share your screen"}
            state={sharing ? "on" : undefined}
            pressed={sharing}
            onClick={() => (sharing ? local.screen.stopBroadcasting() : !screenSharer && local.screen.startBroadcasting())}
          >
            <MonitorUp className="icon" />
          </Ctl>
        )}
        <Ctl className="hide-sm" label={handUp ? "Lower your hand" : "Raise your hand"} state={handUp ? "on" : undefined} pressed={handUp} onClick={() => rs.send({ t: "hand", up: !handUp })}>
          <Hand className="icon" />
        </Ctl>
        <Ctl label="Reactions and raise hand" state={handUp ? "on" : undefined} onClick={() => setMenu((m) => (m === "react" ? null : "react"))} pressed={menu === "react"}>
          <Smile className="icon" />
        </Ctl>
        <span className="ctl-sep" />
        <Ctl label="Chat" state={panel === "chat" ? "on" : undefined} count={panel === "chat" ? 0 : rs.unread} onClick={() => setPanel((p) => (p === "chat" ? null : "chat"))}>
          <MessageSquare className="icon" />
        </Ctl>
        <Ctl label="People" state={panel === "people" ? "on" : undefined} count={isHost ? rs.lobby.length : 0} onClick={() => setPanel((p) => (p === "people" ? null : "people"))}>
          <Users className="icon" />
        </Ctl>
        <Ctl label="More options" onClick={() => setMenu((m) => (m === "more" ? null : "more"))} pressed={menu === "more"}>
          <MoreHorizontal className="icon" />
        </Ctl>
        <Ctl label="Leave the call" className="leave" onClick={() => (isHost ? setMenu((m) => (m === "leave" ? null : "leave")) : leave())}>
          <PhoneOff className="icon" />
        </Ctl>
      </nav>

        {menu === "react" && (
          <div className="menu">
            <button onClick={() => (rs.send({ t: "hand", up: !handUp }), setMenu(null))}>
              <Hand size={18} /> {handUp ? "Lower your hand" : "Raise your hand"}
            </button>
            <div className="react-bar">
              {REACTIONS.map((e) => (
                <button key={e} onClick={() => rs.send({ t: "react", emoji: e })} aria-label={`React ${e}`}>
                  {e}
                </button>
              ))}
            </div>
          </div>
        )}
        {menu === "leave" && (
          <div className="menu">
            <button onClick={leave}>
              <DoorOpen size={18} /> Leave, others stay
            </button>
            <button onClick={() => (rs.send({ t: "end" }), setMenu(null))} style={{ color: "var(--danger)" }}>
              <PhoneOff size={18} /> End the meeting for everyone
            </button>
          </div>
        )}
        {menu === "captions" && room && <CaptionsDialog code={room.code} on={room.transcript} send={rs.send} onClose={() => setMenu(null)} />}
        {menu === "more" && (
          <div className="menu" role="menu">
            {blurSupported() && (
              <button onClick={() => local.blur$.next(!blur)} role="menuitemcheckbox" aria-checked={blur}>
                <Wand2 size={18} /> Blur background <span className="menu-state">{blur ? "On" : "Off"}</span>
              </button>
            )}
            {canShare && (
              <button className="show-sm" onClick={() => (sharing ? local.screen.stopBroadcasting() : !screenSharer && local.screen.startBroadcasting(), setMenu(null))}>
                <MonitorUp size={18} /> {sharing ? "Stop sharing" : "Share your screen"}
              </button>
            )}
            <button onClick={() => local.noise$.next(!noise)} role="menuitemcheckbox" aria-checked={noise}>
              <Sparkles size={18} /> Reduce noise <span className="menu-state">{noise ? "On" : "Off"}</span>
            </button>
            {isHost && room && (
              <>
                <button onClick={() => (rs.send({ t: "rec", on: !room.recording }), setMenu(null))}>
                  <Circle size={18} fill={room.recording ? "currentColor" : "none"} /> {room.recording ? "Stop recording" : "Record audio"}
                  <span className="menu-state">{room.recording ? "On" : ""}</span>
                </button>
                <button onClick={() => setMenu("captions")}>
                  <Captions size={18} /> Live captions (Minuet) <span className="menu-state">{room.transcript ? "On" : ""}</span>
                </button>
                <button onClick={() => rs.send({ t: "lock", on: !room.locked })} role="menuitemcheckbox" aria-checked={room.locked}>
                  {room.locked ? <LockOpen size={18} /> : <Lock size={18} />} {room.locked ? "Unlock meeting" : "Lock meeting"} <span className="menu-state">{room.locked ? "Locked" : ""}</span>
                </button>
                <button onClick={() => rs.send({ t: "waiting", on: !room.waiting })} role="menuitemcheckbox" aria-checked={room.waiting}>
                  <DoorOpen size={18} /> Waiting room <span className="menu-state">{room.waiting ? "On" : "Off"}</span>
                </button>
                <button onClick={() => (rs.send({ t: "muteAll" }), setMenu(null))}>
                  <MicOff size={18} /> Mute everyone else
                </button>
              </>
            )}
            <button onClick={() => (setPanel("settings"), setMenu(null))}>
              <Video size={18} /> Audio and video settings
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
