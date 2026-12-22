// The side panel in a call: one card with Chat, People and Settings tabs.
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Download,
  FileText,
  Keyboard,
  Lock,
  MessageSquare,
  MicOff,
  Paperclip,
  Pin,
  PinOff,
  Play,
  Reply,
  Settings,
  Shapes,
  SmilePlus,
  SunMoon,
  Users,
  Video,
  VideoOff,
  Volume2,
  X,
} from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  Fragment,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { pref, setPref } from "../api";
import { applyTheme } from "../components/ThemeToggle";
import { Avatar, VideoEl } from "../components/Tile";
import { useLevel } from "../components/useAudioLevel";
import { chatSound$, dataSaver$, knockSound$, mirror$ } from "../media/callPrefs";
import { playChime } from "../media/chime";
import type { Local } from "../media/local";
import { speakerSupported } from "../media/speaker";
import type { RoomSocket } from "../room/useRoomSocket";
import { groupMessages, splitLinks } from "../room/chatText";
import type { ChatFile, ChatGif, ChatMsg, PersonView } from "../room/types";
import { MSG_REACTIONS } from "../../shared/chatExtras";
import { BackgroundPicker } from "./Backgrounds";
import "./chatx.css";
import { GifPicker } from "./GifPicker";
import { DeviceSelect, SpeakerSelect, Switch, useObs } from "./Join";

export type PanelKind = "chat" | "people" | "activities" | "settings";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const MOD = isMac ? "⌘" : "Ctrl";

// ---------- shell ----------

export function PanelShell({
  active,
  onTab,
  onClose,
  unread,
  people,
  waiting,
  pending = 0,
  children,
  className = "",
  ...rest
}: {
  active: PanelKind;
  onTab: (p: PanelKind) => void;
  onClose: () => void;
  unread: number;
  people: number;
  waiting: number;
  pending?: number; // open polls you haven't answered
  children: ReactNode;
} & Omit<HTMLAttributes<HTMLElement>, "children">) {
  const tabs: { id: PanelKind; label: string; icon: ReactNode; badge?: number; muted?: number }[] = [
    { id: "chat", label: "Chat", icon: <MessageSquare size={16} />, badge: active === "chat" ? 0 : unread },
    { id: "people", label: "People", icon: <Users size={16} />, badge: waiting, muted: waiting ? undefined : people },
    { id: "activities", label: "Activities", icon: <Shapes size={16} />, badge: active === "activities" ? 0 : pending },
    { id: "settings", label: "Settings", icon: <Settings size={16} /> },
  ];
  return (
    <aside className={`panel ${className}`} aria-label={tabs.find((t) => t.id === active)?.label} {...rest}>
      <div className="panel-head">
        <div className="panel-tabs" role="tablist" aria-label="Side panel">
          {tabs.map((t) => (
            <button type="button"
              key={t.id}
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={active === t.id}
              aria-controls={`pane-${t.id}`}
              className="panel-tab"
              title={t.label}
              onClick={() => onTab(t.id)}
            >
              {t.icon}
              <span className={active === t.id ? undefined : "sr-only"}>{t.label}</span>
              {t.badge ? (
                <span className="tab-count" aria-label={t.id === "people" ? `${t.badge} waiting` : t.id === "activities" ? `${t.badge} new` : `${t.badge} unread`}>
                  {t.badge > 99 ? "99+" : t.badge}
                </span>
              ) : t.muted ? (
                <span className="tab-num">{t.muted}</span>
              ) : null}
            </button>
          ))}
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close side panel" title="Close (Esc)">
          <X className="icon" />
        </button>
      </div>
      <div className="panel-pane" role="tabpanel" id={`pane-${active}`} aria-labelledby={`tab-${active}`}>
        {children}
      </div>
    </aside>
  );
}

// ---------- chat ----------

const MAX_FILE = 25 * 1024 * 1024;
const ACCEPT =
  "image/png,image/jpeg,image/gif,image/webp,.heic,video/mp4,video/webm,video/quicktime,.m4v,audio/*,.pdf,.txt,.csv,.md,.rtf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.key,.pages,.numbers,.zip";
const INLINE_IMG = /^image\/(png|jpeg|gif|webp)$/;
const INLINE_VIDEO = /^video\/(mp4|webm)$/;
const INLINE_AUDIO = /^audio\/(mpeg|mp4|wav|ogg)$/;
const size = (b: number) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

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
        {/* biome-ignore lint/a11y/useMediaCaption: a file someone shared in chat; there is no caption track to attach */}
        <video src={file.url} controls preload="metadata" aria-label={file.name} />
      </div>
    );
  }
  return (
    <div className="att att-file">
      <span className="att-icon" aria-hidden="true">
        <FileText size={18} />
      </span>
      <div className="att-meta">
        <div className="att-name" title={file.name}>
          {file.name}
        </div>
        <div className="small muted">{size(file.bytes)}</div>
        {/* biome-ignore lint/a11y/useMediaCaption: a file someone shared in chat; there is no caption track to attach */}
        {INLINE_AUDIO.test(file.mime) && <audio src={file.url} controls preload="none" aria-label={file.name} />}
      </div>
      <a className="icon-btn" href={file.url} download={file.name} aria-label={`Download ${file.name}`} title="Download">
        <Download className="icon" />
      </a>
    </div>
  );
}

function GifMessage({ gif }: { gif: ChatGif }) {
  return (
    <div className="att att-media att-gif">
      <img src={gif.url} width={gif.w} height={gif.h} alt={gif.title} title={gif.title} loading="lazy" referrerPolicy="no-referrer" />
    </div>
  );
}

// React escapes the text, and only http(s) addresses become links.
function linkify(text: string): ReactNode[] {
  return splitLinks(text).map((p, i) =>
    p.url ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one message never reorder
      <a key={i} href={p.url} target="_blank" rel="noopener noreferrer nofollow">
        {p.text}
      </a>
    ) : (
      p.text
    ),
  );
}

export function ChatPane({
  rs,
  selfPid,
  code,
  token,
  to,
  onTo,
  canChat,
  isHost = false,
  canReact = true,
}: {
  rs: RoomSocket;
  selfPid: string;
  code: string;
  token: string | null;
  to: PersonView | null;
  onTo: (p: PersonView | null) => void;
  canChat: boolean;
  isHost?: boolean;
  canReact?: boolean;
}) {
  const [text, setText] = useState("");
  const [replyTo, setReplyTo] = useState<ChatMsg | null>(null);
  const [reactFor, setReactFor] = useState<string | null>(null);
  // On touch screens a tap on a message shows its Reply, React and Pin buttons (there is no hover).
  const [tapped, setTapped] = useState<string | null>(null);
  const [sending, setSending] = useState<{ name: string; pct: number } | null>(null);
  const [fileError, setFileError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [missed, setMissed] = useState(0);
  const [gifs, setGifs] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const seen = useRef(rs.chat.length);

  const toBottom = (smooth = false) => list.current?.scrollTo({ top: list.current.scrollHeight, behavior: smooth ? "smooth" : "auto" });

  // biome-ignore lint/correctness/useExhaustiveDependencies: once on open: jump to the newest message and focus the box
  useLayoutEffect(() => {
    toBottom();
    box.current?.focus({ preventScroll: true });
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs only when a message arrives; it reads this render's values, which are current at that moment
  useEffect(() => {
    rs.markRead();
    const added = rs.chat.slice(seen.current);
    seen.current = rs.chat.length;
    if (!added.length) return;
    if (atBottom.current || added.some((m) => m.pid === selfPid)) {
      toBottom(true);
      setMissed(0);
    } else setMissed((n) => n + added.length);
  }, [rs.chat.length]);

  const onScroll = () => {
    const el = list.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (atBottom.current) setMissed(0);
  };

  const grow = () => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  };

  // A private chat ends if that person leaves.
  useEffect(() => {
    if (to && !rs.people.some((p) => p.pid === to.pid)) onTo(null);
  }, [rs.people, to, onTo]);
  useEffect(() => {
    if (to) box.current?.focus();
  }, [to]);

  const submit = () => {
    if (!text.trim()) return;
    rs.send({ t: "chat", text, ...(to ? { to: to.pid } : {}), ...(replyTo ? { replyTo: replyTo.id } : {}) });
    setText("");
    setReplyTo(null);
    requestAnimationFrame(grow);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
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

  const groups = groupMessages(rs.chat);

  return (
    <div
      className={`chat ${dragging ? "dropping" : ""}`}
      onDragOver={(e) => {
        if (token && e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDragging(false)}
      onDrop={onDrop}
    >
      {rs.room?.pinned && (
        <div className="pinned">
          <Pin size={14} aria-hidden="true" />
          <button type="button" className="pinned-text" onClick={() => document.getElementById(`msg-${rs.room?.pinned?.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" })}>
            <b>{rs.room.pinned.name}</b> {rs.room.pinned.text}
          </button>
          {isHost && (
            <button type="button" className="icon-btn" onClick={() => rs.send({ t: "pin", id: null })} aria-label="Unpin this message" title="Unpin">
              <PinOff size={15} />
            </button>
          )}
        </div>
      )}
      <div className="panel-body chat-list" ref={list} onScroll={onScroll} aria-live="polite">
        {groups.length === 0 ? (
          <div className="panel-empty">
            <span className="empty-ring" aria-hidden="true">
              <MessageSquare size={26} />
            </span>
            <strong>No messages yet</strong>
            <p className="small muted">Messages and files are seen by everyone in the call, unless you message someone privately. Messages disappear when it ends; the host keeps shared files for 30 days.</p>
          </div>
        ) : (
          groups.map((g) => {
            const mine = g.pid === selfPid;
            return (
              <div key={g.msgs[0].id} className={`msg-group ${mine ? "mine" : ""}`}>
                {!mine && <Avatar name={g.name} seed={g.pid} />}
                <div className="msg-stack">
                  <div className="msg-head">
                    {!mine && <b>{g.name}</b>}
                    <time dateTime={new Date(g.at).toISOString()}>{mine ? `You · ${clock(g.at)}` : clock(g.at)}</time>
                  </div>
                  {g.msgs.map((m) => (
                    <Fragment key={m.id}>
                      {m.to && <span className="private-tag">{mine ? `Private to ${m.toName ?? "them"}` : "Private to you"}</span>}
                      {/* biome-ignore lint/a11y/useKeyWithClickEvents: tap to show a message's tools on touch screens; keyboard users reach the same tools by tabbing into the message */}
                      <div className={`msg-line ${tapped === m.id ? "active" : ""}`} id={`msg-${m.id}`} onClick={(e) => !(e.target as HTMLElement).closest("a,button") && setTapped((v) => (v === m.id ? null : m.id))}>
                        {m.reply && (
                          <button type="button" className="msg-quote" onClick={() => document.getElementById(`msg-${m.reply?.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" })}>
                            <Reply size={13} aria-hidden="true" />
                            <span>
                              <b>{m.reply.name}</b> {m.reply.text}
                            </span>
                          </button>
                        )}
                        {m.file ? <Attachment file={m.file} /> : m.gif ? <GifMessage gif={m.gif} /> : <div className={`bubble ${m.to ? "private" : ""}`}>{linkify(m.text)}</div>}
                        {m.reacts && Object.keys(m.reacts).length > 0 && (
                          <div className="msg-reacts">
                            {Object.entries(m.reacts).map(([e, who]) => (
                              <button type="button" key={e} className={`msg-react ${who.includes(selfPid) ? "mine" : ""}`} onClick={() => rs.send({ t: "chatReact", id: m.id, emoji: e })} disabled={!canReact} aria-label={`${e} ${who.length}${who.includes(selfPid) ? ", including you" : ""}`}>
                                {e} <span>{who.length}</span>
                              </button>
                            ))}
                          </div>
                        )}
                        <div className="msg-tools">
                          {canChat && (
                            <button type="button" className="icon-btn" onClick={() => (setReplyTo(m), box.current?.focus())} aria-label="Reply" title="Reply">
                              <Reply size={15} />
                            </button>
                          )}
                          {canReact && (
                            <button type="button" className="icon-btn" onClick={() => setReactFor((v) => (v === m.id ? null : m.id))} aria-label="React" title="React" aria-expanded={reactFor === m.id}>
                              <SmilePlus size={15} />
                            </button>
                          )}
                          {isHost && !m.to && (
                            <button type="button" className="icon-btn" onClick={() => rs.send({ t: "pin", id: rs.room?.pinned?.id === m.id ? null : m.id })} aria-label={rs.room?.pinned?.id === m.id ? "Unpin" : "Pin for everyone"} title={rs.room?.pinned?.id === m.id ? "Unpin" : "Pin for everyone"}>
                              {rs.room?.pinned?.id === m.id ? <PinOff size={15} /> : <Pin size={15} />}
                            </button>
                          )}
                        </div>
                        {reactFor === m.id && (
                          <div className="msg-react-pick" role="group" aria-label="Pick a reaction">
                            {MSG_REACTIONS.map((e) => (
                              <button type="button" key={e} onClick={() => (rs.send({ t: "chatReact", id: m.id, emoji: e }), setReactFor(null))} aria-label={`React ${e}`}>
                                {e}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </Fragment>
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>
      {missed > 0 && (
        <button type="button" className="btn btn-sm jump" onClick={() => (toBottom(true), setMissed(0))}>
          <ArrowDown size={16} /> {missed === 1 ? "1 new message" : `${missed} new messages`}
        </button>
      )}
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
            <button type="button" className="icon-btn" onClick={() => setFileError("")} aria-label="Dismiss">
              <X className="icon" />
            </button>
          </div>
        )}
        {gifs && rs.gifKey && (
          <GifPicker
            apiKey={rs.gifKey}
            onClose={() => (setGifs(false), box.current?.focus())}
            onPick={(g) => {
              rs.send({ t: "chat", gif: { url: g.send.url, w: g.send.w, h: g.send.h, title: g.title }, ...(to ? { to: to.pid } : {}) });
              setGifs(false);
              box.current?.focus();
            }}
          />
        )}
        {replyTo && (
          <div className="private-chip reply-chip">
            <Reply size={14} aria-hidden="true" />
            <span className="grow">
              Replying to <b>{replyTo.name}</b>: {replyTo.file ? replyTo.file.name : replyTo.gif ? "GIF" : replyTo.text.slice(0, 60)}
            </span>
            <button type="button" className="icon-btn" onClick={() => setReplyTo(null)} aria-label="Cancel the reply" title="Cancel reply">
              <X className="icon" />
            </button>
          </div>
        )}
        {to && (
          <div className="private-chip">
            <span className="grow">
              Private message to <b>{to.name}</b>
            </span>
            <button type="button" className="icon-btn" onClick={() => onTo(null)} aria-label="Message everyone instead" title="Message everyone">
              <X className="icon" />
            </button>
          </div>
        )}
        {!canChat ? (
          <p className="small muted chat-off">The host turned off chat for now.</p>
        ) : (
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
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
            <button
              type="button"
              className="icon-btn"
              onClick={() => picker.current?.click()}
              disabled={!token || !!sending || !!to}
              aria-label="Share a file or picture"
              title={to ? "Files go to everyone. Close the private message first." : "Share a file or picture"}
            >
              <Paperclip className="icon" />
            </button>
            {rs.gifKey && (
              <button type="button" className="icon-btn gif-btn" onClick={() => setGifs((v) => !v)} aria-pressed={gifs} aria-label="Send a GIF" title="Send a GIF">
                GIF
              </button>
            )}
            <label htmlFor="chat-input" className="sr-only">
              Message
            </label>
            <textarea
              id="chat-input"
              ref={box}
              rows={1}
              value={text}
              onChange={(e) => (setText(e.target.value), grow())}
              onKeyDown={onKey}
              onPaste={onPaste}
              placeholder={to ? `Message ${to.name} privately` : "Message everyone"}
              maxLength={2000}
              autoComplete="off"
            />
            <button className="send-btn" type="submit" aria-label="Send" title="Send (Enter)" disabled={!text.trim()}>
              <ArrowUp size={18} />
            </button>
          </form>
        )}
        {canChat && <div className="composer-hint">Enter to send · Shift+Enter for a new line</div>}
      </div>
      {dragging && <div className="drop-hint">Drop to share with everyone in the call</div>}
    </div>
  );
}

// ---------- settings ----------

function Row({ title, help, children }: { title: string; help?: ReactNode; children: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-text">
        <div className="set-label">{title}</div>
        {help && <div className="set-help">{help}</div>}
      </div>
      {children}
    </div>
  );
}

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="set-section" aria-label={title}>
      <h3 className="set-title">
        {icon}
        {title}
      </h3>
      {children}
    </section>
  );
}

function MicMeter({ local }: { local: Local }) {
  const track = useObs(local.mic.localMonitorTrack$, null as MediaStreamTrack | null);
  const on = useObs(local.mic.isBroadcasting$, false);
  const level = useLevel(track);
  const lit = Math.round(level * 14);
  return (
    <div className="set-meter">
      <div className="level" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
        {Array.from({ length: 14 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed row of meter bars
          <i key={i} className={i < lit ? "on" : ""} />
        ))}
      </div>
      <span className="set-help">{track ? (on ? "Say something to test it" : "You're muted, but you can still test it here") : "No microphone found"}</span>
    </div>
  );
}

function CameraPreview({ local }: { local: Local }) {
  const on = useObs(local.camera.isBroadcasting$, false);
  const track = useObs(local.camera.broadcastTrack$, null as MediaStreamTrack | null);
  const mirror = useObs(local.selfMirror$, local.selfMirror());
  return (
    <div className="cam-preview">
      {on && track ? (
        <VideoEl track={track} mirror={mirror} />
      ) : (
        <div className="cam-off">
          <VideoOff size={22} aria-hidden="true" />
          <button type="button" className="btn btn-sm" onClick={() => local.camera.startBroadcasting()}>
            Turn camera on
          </button>
        </div>
      )}
    </div>
  );
}

type Theme = "system" | "light" | "dark";

function ThemeChoice() {
  const [theme, setTheme] = useState<Theme>(() => pref<Theme>("theme", "system"));
  const pick = (t: Theme) => {
    setTheme(t);
    setPref("theme", t);
    applyTheme(t);
  };
  return (
    <div className="seg" role="group" aria-label="Theme">
      {(["system", "light", "dark"] as Theme[]).map((t) => (
        <button type="button" key={t} aria-pressed={theme === t} onClick={() => pick(t)}>
          {t === "system" ? "Device" : t === "light" ? "Light" : "Dark"}
        </button>
      ))}
    </div>
  );
}

export function SettingsPane({ local, rs, isHost }: { local: Local; rs: RoomSocket; isHost: boolean }) {
  const noise = useObs(local.noise$, local.noise$.value);
  const mirror = useObs(mirror$, mirror$.value);
  const saver = useObs(dataSaver$, dataSaver$.value);
  const knock = useObs(knockSound$, knockSound$.value);
  const chat = useObs(chatSound$, chatSound$.value);
  const room = rs.room;
  return (
    <div className="panel-body settings">
      <Section icon={<Volume2 size={16} />} title="Audio">
        <DeviceSelect kind="mic" always />
        <MicMeter local={local} />
        <SpeakerSelect />
        <Row title="Test your speaker" help={speakerSupported() ? undefined : "Plays through your device's sound output"}>
          <button type="button" className="btn btn-sm" onClick={() => playChime("test")}>
            <Play size={14} /> Play sound
          </button>
        </Row>
        <Row title="Reduce background noise" help="Keyboards, fans, traffic">
          <Switch id="s-noise" checked={noise} onChange={(v) => local.noise$.next(v)} label="Reduce background noise" />
        </Row>
      </Section>

      <Section icon={<Video size={16} />} title="Video">
        <CameraPreview local={local} />
        <DeviceSelect kind="camera" always />
        <div className="settings-bg">
          <div className="settings-bg-title">Background</div>
          <BackgroundPicker local={local} />
        </div>
        <Row title="Mirror my video" help="Only your view. Others see you normally.">
          <Switch id="s-mirror" checked={mirror} onChange={(v) => mirror$.next(v)} label="Mirror my video" />
        </Row>
        <Row title="Data saver" help="Lower quality video from others on slow connections. Screens stay sharp.">
          <Switch id="s-saver" checked={saver} onChange={(v) => dataSaver$.next(v)} label="Data saver" />
        </Row>
      </Section>

      {isHost && room && (
        <Section icon={<Lock size={16} />} title="Meeting">
          <Row title="Waiting room" help="New people wait for a host">
            <Switch id="s-wait" checked={room.waiting} onChange={(v) => rs.send({ t: "waiting", on: v })} label="Waiting room" />
          </Row>
          <Row title="Lock the meeting" help="No one new can join">
            <Switch id="s-lock" checked={room.locked} onChange={(v) => rs.send({ t: "lock", on: v })} label="Lock the meeting" />
          </Row>
          <Row title="Mute everyone else" help="They can unmute themselves">
            <button type="button" className="btn btn-sm" onClick={() => rs.send({ t: "muteAll" })} disabled={!rs.people.some((p) => p.mic && p.pid !== rs.you?.pid)}>
              <MicOff size={14} /> Mute all
            </button>
          </Row>
        </Section>
      )}

      <Section icon={<Bell size={16} />} title="Sounds">
        {isHost && (
          <Row title="Someone is waiting" help="A knock when someone asks to join">
            <Switch id="s-knock" checked={knock} onChange={(v) => (knockSound$.next(v), v && playChime("knock"))} label="Sound when someone is waiting" />
          </Row>
        )}
        <Row title="New chat message" help="Only when the chat is closed or hidden">
          <Switch id="s-chat" checked={chat} onChange={(v) => (chatSound$.next(v), v && playChime("chat"))} label="Sound for new chat messages" />
        </Row>
      </Section>

      <Section icon={<SunMoon size={16} />} title="Appearance">
        <Row title="Theme">
          <ThemeChoice />
        </Row>
      </Section>

      <Section icon={<Keyboard size={16} />} title="Keyboard shortcuts">
        <dl className="keys">
          <div>
            <dt>Mute or unmute</dt>
            <dd>
              <kbd>{MOD}</kbd> <kbd>D</kbd>
            </dd>
          </div>
          <div>
            <dt>Talk while muted (hold)</dt>
            <dd>
              <kbd>Space</kbd>
            </dd>
          </div>
          <div>
            <dt>Camera on or off</dt>
            <dd>
              <kbd>{MOD}</kbd> <kbd>E</kbd>
            </dd>
          </div>
          <div>
            <dt>Raise or lower hand</dt>
            <dd>
              <kbd>{MOD}</kbd> <kbd>Shift</kbd> <kbd>H</kbd>
            </dd>
          </div>
          <div>
            <dt>Open chat</dt>
            <dd>
              <kbd>{MOD}</kbd> <kbd>Shift</kbd> <kbd>C</kbd>
            </dd>
          </div>
          <div>
            <dt>Close a panel or menu</dt>
            <dd>
              <kbd>Esc</kbd>
            </dd>
          </div>
        </dl>
      </Section>
      <p className="set-note small muted">Saved in this browser{isHost ? ". Meeting settings apply to everyone in the call." : "."}</p>
    </div>
  );
}
