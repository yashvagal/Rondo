import { CalendarDays, Check, Copy, Download, ExternalLink, FileText, KeyRound, Link2, Trash2, Video } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { ApiError, api, roomLink } from "../api";
import { Brand, Rings } from "../components/Brand";
import { ThemeToggle } from "../components/ThemeToggle";

interface RoomRow {
  code: string;
  title: string;
  kind: string;
  created_at: number;
  last_used_at: number | null;
  active: number;
}
interface Me {
  email: string;
  admin: boolean;
  privateDomain: boolean;
  callaLinked: boolean;
  cairnLog: boolean;
  googleReady: boolean;
  gifsReady: boolean;
  usage: { state: string; usedGb: number; thresholds: { warn: number; stopNew: number; halt: number }; exact: boolean };
}
interface RecRow {
  id: string;
  room_code: string;
  title: string;
  started_by: string;
  started_at: number;
  ended_at: number | null;
  expires_at: number;
  bytes: number;
  transcript_key: string | null;
}
interface SharedFile {
  id: string;
  name: string;
  mime: string;
  bytes: number;
  by: string;
  roomTitle: string;
  createdAt: number;
  expiresAt: number;
  url: string;
}
interface RecTrack {
  rec_id: string;
  pid: string;
  name: string;
  bytes: number;
}

const when = (t: number | null) => {
  if (!t) return "Not used yet";
  const d = new Date(t);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay ? `Today, ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : d.toLocaleDateString([], { month: "short", day: "numeric" });
};
interface Booking {
  uid: string;
  code: string;
  title: string;
  startAt: number;
  endAt: number;
  pending: boolean;
  attendees: string[];
  location: string;
  joinUrl: string | null;
}

interface CalItem {
  owner: string;
  id: string;
  title: string;
  startAt: number;
  endAt: number;
  location: string;
  joinUrl: string | null;
}
interface Feed {
  owner: string;
  host: string;
  lastOkAt: number | null;
  error: string | null;
}
type Upcoming = { kind: "calla"; b: Booking; at: number } | { kind: "cal"; e: CalItem; at: number };

const slot = (start: number, end: number) => {
  const s = new Date(start);
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 86400_000);
  const time = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (start <= now.getTime() && end > now.getTime()) return `Now, until ${time(new Date(end))}`;
  const day =
    s.toDateString() === now.toDateString() ? "Today" : s.toDateString() === tomorrow.toDateString() ? "Tomorrow" : s.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  return `${day}, ${time(s)}`;
};

function ConnectCalla() {
  const [hook, setHook] = useState<{ url: string; secret: string; events: string[] } | null>(null);
  const [copied, setCopied] = useState<"" | "url" | "secret">("");
  const [err, setErr] = useState("");
  const copy = async (what: "url" | "secret", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(""), 1800);
    } catch {}
  };
  if (!hook) {
    return (
      <div className="empty" style={{ display: "grid", gap: 10, justifyItems: "center" }}>
        <span>Connect your Calla calendar to see bookings here with a Rondo room ready for each one.</span>
        <button
          className="btn btn-sm"
          onClick={() =>
            api<{ url: string; secret: string; events: string[] }>("/api/host/calla/hook")
              .then(setHook)
              .catch((e) => setErr(e instanceof ApiError ? e.message : "Couldn't load the Calla settings."))
          }
        >
          <CalendarDays size={16} /> Connect Calla
        </button>
        {err && <span className="small">{err}</span>}
      </div>
    );
  }
  return (
    <div className="banner" style={{ display: "grid", gap: 10 }}>
      <strong>Connect Calla (one time)</strong>
      <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6 }}>
        <li>In Calla, open Settings, then Developer, then Webhooks, and tap New.</li>
        <li>
          Subscriber URL: <code style={{ wordBreak: "break-all" }}>{hook.url}</code>{" "}
          <button className="btn btn-sm" onClick={() => copy("url", hook.url)}>
            {copied === "url" ? <Check size={16} /> : <Copy size={16} />} {copied === "url" ? "Copied" : "Copy"}
          </button>
        </li>
        <li>
          Secret: tap{" "}
          <button className="btn btn-sm" onClick={() => copy("secret", hook.secret)}>
            {copied === "secret" ? <Check size={16} /> : <KeyRound size={16} />} {copied === "secret" ? "Copied" : "Copy secret"}
          </button>{" "}
          and paste it into Calla's secret box. Keep it to yourself.
        </li>
        <li>Events: {hook.events.join(", ")}. Leave the payload template empty, then save.</li>
        <li>Your next booking or change shows up here within seconds. Earlier bookings appear once they change.</li>
      </ol>
    </div>
  );
}

// Admins paste a GIPHY key once to turn on GIF search in call chat. The key is never shown again here.
function GifSetup({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api("/api/host/gifs", { method: "PUT", json: { key } });
      setKey("");
      onDone();
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : "Couldn't save that.");
    } finally {
      setBusy(false);
    }
  };
  if (!open) {
    return (
      <div className="empty" style={{ display: "grid", gap: 10, justifyItems: "center" }}>
        <span>Turn on GIF search in call chat with a free GIPHY key.</span>
        <button className="btn btn-sm" onClick={() => setOpen(true)}>
          <KeyRound size={16} /> Add GIPHY key
        </button>
      </div>
    );
  }
  return (
    <form className="banner" onSubmit={save} style={{ display: "grid", gap: 10 }}>
      <strong>Turn on GIF search (one time)</strong>
      <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6 }}>
        <li>
          Open{" "}
          <a href="https://developers.giphy.com/dashboard/" target="_blank" rel="noopener noreferrer">
            developers.giphy.com/dashboard
          </a>{" "}
          and sign in or make a free account.
        </li>
        <li>Tap Create an API Key, pick API (not SDK), name the app Rondo and choose the free key.</li>
        <li>Copy the key and paste it here.</li>
      </ol>
      <label className="small" htmlFor="giphy-key">
        GIPHY API key
      </label>
      <input id="giphy-key" className="input" type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} />
      <span className="small muted">People in a call can see this key in their browser; that's how GIPHY's free keys work. The free key allows 100 searches an hour for everyone together.</span>
      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn btn-primary" type="submit" disabled={busy || !key.trim()}>
          {busy ? "Saving..." : "Save"}
        </button>
        <button className="btn btn-ghost" type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {err && (
        <span className="small" role="alert">
          {err}
        </span>
      )}
    </form>
  );
}

// Admins paste the Google OAuth client here once. The secret goes straight to Rondo and is never shown again.
function GoogleSetup({ onDone }: { onDone: () => void }) {
  const [info, setInfo] = useState<{ configured: boolean; clientId: string | null; redirectUri: string } | null>(null);
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    api<{ configured: boolean; clientId: string | null; redirectUri: string }>("/api/host/google/setup")
      .then(setInfo)
      .catch(() => setInfo(null));
  }, []);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api("/api/host/google/setup", { method: "PUT", json: { clientId: id, clientSecret: secret } });
      setId("");
      setSecret("");
      onDone();
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : "Couldn't save that.");
    } finally {
      setBusy(false);
    }
  };
  if (!info) return null;
  return (
    <form onSubmit={save} style={{ display: "grid", gap: 8, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
      <strong>Set up Google sign-in (admins, one time)</strong>
      <span className="small">
        In Google Cloud, make a Web application client (audience Internal) with this redirect URI:{" "}
        <code style={{ wordBreak: "break-all" }}>{info.redirectUri}</code>{" "}
        <button
          type="button"
          className="btn btn-sm"
          onClick={() =>
            navigator.clipboard
              .writeText(info.redirectUri)
              .then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              })
              .catch(() => undefined)
          }
        >
          {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? "Copied" : "Copy"}
        </button>
      </span>
      <label className="small" htmlFor="g-id">
        Client ID
      </label>
      <input id="g-id" className="input" autoComplete="off" spellCheck={false} placeholder="1234-abc.apps.googleusercontent.com" value={id} onChange={(e) => setId(e.target.value)} />
      <label className="small" htmlFor="g-secret">
        Client secret
      </label>
      <input id="g-secret" className="input" type="password" autoComplete="new-password" spellCheck={false} value={secret} onChange={(e) => setSecret(e.target.value)} />
      <div>
        <button className="btn btn-primary" type="submit" disabled={busy || !id.trim() || !secret.trim()}>
          {busy ? "Saving..." : "Save"}
        </button>
      </div>
      {err && (
        <span className="small" role="alert">
          {err}
        </span>
      )}
    </form>
  );
}

function ConnectCalendar({ me, onDone }: { me: Me | null; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api("/api/host/calendar", { method: "PUT", json: { url } });
      setUrl("");
      onDone();
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : "Couldn't connect that calendar.");
    } finally {
      setBusy(false);
    }
  };
  if (!open) {
    return (
      <div className="empty" style={{ display: "grid", gap: 10, justifyItems: "center" }}>
        <span>Show your real calendar here, with a Rondo room one tap away for every meeting.</span>
        <button className="btn btn-sm" onClick={() => setOpen(true)}>
          <CalendarDays size={16} /> Connect your calendar
        </button>
      </div>
    );
  }
  return (
    // Two separate forms: the Google setup box must not sit inside the address form, or its Save button
    // submits the page natively and reloads it.
    <div className="banner" style={{ display: "grid", gap: 10 }}>
      <strong>Connect your calendar</strong>
      {me?.googleReady && (
        <div style={{ display: "grid", gap: 6 }}>
          <a className="btn btn-primary" href="/api/host/google/start" style={{ justifySelf: "start" }}>
            <CalendarDays size={16} /> Connect Google Calendar
          </a>
          <span className="small muted">Read-only. Works for Curanostics accounts. You can remove it anytime in your Google account.</span>
        </div>
      )}
      {me?.admin && !me.googleReady && <GoogleSetup onDone={onDone} />}
      <form style={{ display: "grid", gap: 10 }} onSubmit={save}>
        <span className="small muted">{me?.googleReady ? "Or paste a private calendar address:" : "Paste a private calendar address:"}</span>
        <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6 }}>
          <li>
            Google Calendar: open calendar.google.com in a browser (on a phone, switch to the desktop site), then Settings, pick your calendar under Settings for my calendars, then Integrate calendar.
            Copy <em>Secret address in iCal format</em>.
          </li>
          <li>Outlook: Settings, Calendar, Shared calendars, Publish a calendar, then copy the ICS link.</li>
          <li>Paste it below. It works like a password: Rondo stores it encrypted and only shows which service it's from.</li>
        </ol>
        <label className="sr-only" htmlFor="feed-url">
          Calendar address
        </label>
        <div className="home-form">
          <input
            id="feed-url"
            className="input"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://calendar.google.com/calendar/ical/..."
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button className="btn btn-primary" type="submit" disabled={busy || !url.trim()}>
            {busy ? "Checking..." : "Connect"}
          </button>
        </div>
        {err && (
          <span className="small" role="alert">
            {err}
          </span>
        )}
      </form>
    </div>
  );
}

const GOOGLE_ERRORS: Record<string, string> = {
  google_denied: "Google sign-in was cancelled, so nothing was connected.",
  google_state: "That Google sign-in expired or came from another window. Try Connect Google Calendar again.",
  google_client: "The Google setup in Rondo is wrong. An admin can paste the Client ID and secret again.",
  google_scope: "Rondo needs to see your calendar. Try again and leave the calendar box ticked.",
  google_not_ready: "Google sign-in isn't set up in Rondo yet.",
  google_unreachable: "Couldn't reach Google. Try again.",
  google_exchange: "Google didn't finish the sign-in. Try again.",
};

const mb = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0.1, b / 1e6).toFixed(1)} MB`);

function CopyLink({ code }: { code: string | (() => Promise<string>) }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn btn-sm"
      onClick={async () => {
        try {
          if (typeof code === "string") await navigator.clipboard.writeText(roomLink(code));
          else if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
            // Safari only allows a clipboard write inside the tap, so the link is handed over as a promise.
            const text = code().then((c) => new Blob([roomLink(c)], { type: "text/plain" }));
            await navigator.clipboard.write([new ClipboardItem({ "text/plain": text })]);
          } else await navigator.clipboard.writeText(roomLink(await code()));
          setDone(true);
          setTimeout(() => setDone(false), 1800);
        } catch {}
      }}
      aria-label="Copy the guest link"
    >
      {done ? <Check size={16} /> : <Copy size={16} />}
      <span className="hide-sm">{done ? "Copied" : "Copy link"}</span>
    </button>
  );
}

export function Home() {
  const [me, setMe] = useState<Me | null>(null);
  const [rooms, setRooms] = useState<RoomRow[] | null>(null);
  const [recs, setRecs] = useState<{ recordings: RecRow[]; tracks: RecTrack[] } | null>(null);
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [calItems, setCalItems] = useState<CalItem[] | null>(null);
  const [feeds, setFeeds] = useState<Feed[] | null>(null);
  const [files, setFiles] = useState<SharedFile[]>([]);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const [m, r, rc, b] = await Promise.all([
        api<Me>("/api/host/me"),
        api<{ rooms: RoomRow[] }>("/api/host/rooms"),
        api<{ recordings: RecRow[]; tracks: RecTrack[] }>("/api/host/recordings"),
        api<{ bookings: Booking[] }>("/api/host/calla/upcoming"),
      ]);
      setMe(m);
      setRooms(r.rooms);
      setRecs(rc);
      setBookings(b.bookings);
      api<{ files: SharedFile[] }>("/api/host/files")
        .then((f) => setFiles(f.files))
        .catch(() => setFiles([]));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't load your meetings.");
    }
    // The calendar can be slow (it is fetched from Google or Outlook), so it loads on its own.
    try {
      const f = await api<{ feeds: Feed[] }>("/api/host/calendar");
      setFeeds(f.feeds);
      if (f.feeds.length) setCalItems((await api<{ events: CalItem[] }>("/api/host/calendar/upcoming")).events);
      else setCalItems([]);
    } catch {
      setCalItems([]);
    }
  }, []);

  const calendarRoom = async (e: CalItem) => {
    const r = await api<{ code: string }>("/api/host/calendar/room", { method: "POST", json: { owner: e.owner, id: e.id, title: e.title } });
    return r.code;
  };
  const disconnectCalendar = async (owner: string) => {
    await api(`/api/host/calendar?owner=${encodeURIComponent(owner)}`, { method: "DELETE" }).catch(() => undefined);
    load();
  };
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const ok = q.get("calendar");
    const bad = q.get("calendar_error");
    if (!ok && !bad) return;
    setNotice(ok === "google" ? "Google Calendar connected." : (GOOGLE_ERRORS[bad || ""] ?? GOOGLE_ERRORS.google_exchange));
    history.replaceState(null, "", location.pathname + location.hash);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (recs && location.hash === "#recordings") document.getElementById("recordings")?.scrollIntoView();
  }, [recs]);

  const create = async (kind: "instant" | "named", t?: string) => {
    setBusy(true);
    setError("");
    try {
      const r = await api<{ code: string }>("/api/host/rooms", { method: "POST", json: { kind, title: t } });
      if (kind === "instant") location.href = `/h/${r.code}`;
      else {
        setTitle("");
        await load();
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't make the meeting.");
    } finally {
      setBusy(false);
    }
  };

  const onNamed = (e: FormEvent) => {
    e.preventDefault();
    if (title.trim()) create("named", title.trim());
  };

  const archive = async (code: string) => {
    await api(`/api/host/rooms/${code}`, { method: "PATCH", json: { archived: true } }).catch(() => undefined);
    load();
  };

  const removeRec = async (id: string) => {
    if (!confirmDelete(id)) return;
    await api(`/api/host/recordings/${id}`, { method: "DELETE" }).catch(() => undefined);
    load();
  };
  const removeFile = async (id: string) => {
    if (!confirmDelete(`f-${id}`)) return;
    await api(`/api/host/files/${id}`, { method: "DELETE" }).catch(() => undefined);
    load();
  };
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const confirmDelete = (id: string) => {
    if (pendingDelete === id) {
      setPendingDelete(null);
      return true;
    }
    setPendingDelete(id);
    setTimeout(() => setPendingDelete((p) => (p === id ? null : p)), 4000);
    return false;
  };

  const usage = me?.usage;
  const pct = usage ? Math.min(100, (usage.usedGb / 1000) * 100) : 0;

  return (
    <div className="home">
      <header className="home-top">
        <Brand href="/" />
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className="small muted hide-sm">{me?.email}</span>
          <ThemeToggle />
        </div>
      </header>

      {error && (
        <div className="banner banner-stop" role="alert" style={{ marginBottom: 16 }}>
          {error}
        </div>
      )}

      <section className="home-hero">
        <div className="hero-card">
          <Rings className="hero-rings" />
          <h1>
            Meet in a <span className="serif">browser tab.</span>
          </h1>
          <p>Start a call and send the link. Guests join from any phone or computer without an account, and you let them in.</p>
          <div className="hero-actions">
            <button className="btn btn-primary" onClick={() => create("instant")} disabled={busy || usage?.state === "halt"}>
              <Video size={18} /> Start a meeting now
            </button>
          </div>
        </div>
        <aside className="side-card" aria-label="Free video this month">
          <h2>Free video this month</h2>
          {usage ? (
            <>
              <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={1000} aria-valuenow={usage.usedGb} aria-label="Video used this month in GB">
                <span style={{ width: `${pct}%` }} />
              </div>
              <div className="meter-marks">
                <span>
                  {usage.usedGb} GB used{usage.exact ? "" : " (estimate)"}
                </span>
                <span>1,000 GB free</span>
              </div>
              {usage.state === "ok" && <p className="small muted" style={{ margin: 0 }}>Rondo stops new calls at {usage.thresholds.stopNew} GB and ends calls at {usage.thresholds.halt} GB, so it never runs past the free amount.</p>}
              {usage.state === "warn" && <div className="banner banner-warn">Past {usage.thresholds.warn} GB this month. New calls stop at {usage.thresholds.stopNew} GB.</div>}
              {usage.state === "stop_new" && <div className="banner banner-stop">New calls are paused until next month to stay free. Calls in progress can finish.</div>}
              {usage.state === "halt" && <div className="banner banner-stop">Calls are paused until next month to stay inside the free amount.</div>}
            </>
          ) : (
            <p className="small muted">Loading...</p>
          )}
          <form className="home-form" onSubmit={onNamed} aria-label="Make a meeting link for later">
            <label className="sr-only" htmlFor="named-title">
              Meeting name
            </label>
            <input id="named-title" className="input" placeholder="Name a meeting for later" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} />
            <button className="btn" type="submit" disabled={busy || !title.trim()}>
              <Link2 size={16} /> Make link
            </button>
          </form>
        </aside>
      </section>

      <div className="section-head">
        <h2>Coming up</h2>
        <span className="small muted">Next 7 days</span>
      </div>
      {notice && (
        <p className="small" role="status" style={{ margin: "-4px 0 10px" }}>
          {notice}
        </p>
      )}
      {feeds &&
        feeds.map((f) => (
          <p key={f.owner} className="small muted" style={{ margin: "-4px 0 10px" }}>
            Calendar: {f.host}
            {f.error ? ` · ${f.error}` : ""} ·{" "}
            <button onClick={() => disconnectCalendar(f.owner)} style={{ background: "none", border: 0, padding: 0, color: "var(--accent-ink)", textDecoration: "underline", cursor: "pointer", font: "inherit" }}>
              Disconnect
            </button>
          </p>
        ))}
      <div className="list">
        {(bookings === null || calItems === null) && <div className="empty">Loading...</div>}
        {feeds && feeds.length === 0 && <ConnectCalendar me={me} onDone={load} />}
        {me?.admin && !me.callaLinked && <ConnectCalla />}
        {me?.admin && me.gifsReady === false && <GifSetup onDone={load} />}
        {bookings && calItems && bookings.length + calItems.length === 0 && (feeds?.length || me?.callaLinked) ? <div className="empty">Nothing in the next 7 days.</div> : null}
        {bookings &&
          calItems &&
          ([...bookings.map((b) => ({ kind: "calla", b, at: b.startAt }) as Upcoming), ...calItems.map((e) => ({ kind: "cal", e, at: e.startAt }) as Upcoming)]
            .sort((x, y) => x.at - y.at)
            .map((u) =>
              u.kind === "calla" ? (
                <div className="row" key={`b-${u.b.uid}`}>
                  <div style={{ minWidth: 0 }}>
                    <div className="row-title">
                      {u.b.title} <span className="chip">Calla</span> {u.b.pending ? <span className="chip">Needs your OK</span> : null}
                    </div>
                    <div className="row-sub" style={{ whiteSpace: "normal" }}>
                      {slot(u.b.startAt, u.b.endAt)}
                      {u.b.attendees.length ? ` · with ${u.b.attendees.join(", ")}` : ""} · {u.b.location}
                    </div>
                  </div>
                  <div className="row-actions">
                    {u.b.joinUrl && (
                      <a className="btn btn-sm btn-ghost" href={u.b.joinUrl} target="_blank" rel="noopener noreferrer" title={`Open the ${u.b.location} link`}>
                        <ExternalLink size={16} /> <span className="hide-sm">{u.b.location}</span>
                      </a>
                    )}
                    <CopyLink code={u.b.code} />
                    <a className="btn btn-sm btn-primary" href={`/h/${u.b.code}`}>
                      Start
                    </a>
                  </div>
                </div>
              ) : (
                <div className="row" key={`e-${u.e.owner}-${u.e.id}`}>
                  <div style={{ minWidth: 0 }}>
                    <div className="row-title">{u.e.title}</div>
                    <div className="row-sub" style={{ whiteSpace: "normal" }}>
                      {slot(u.e.startAt, u.e.endAt)} · {u.e.location}
                    </div>
                  </div>
                  <div className="row-actions">
                    {u.e.joinUrl && (
                      <a className="btn btn-sm btn-ghost" href={u.e.joinUrl} target="_blank" rel="noopener noreferrer" title={`Open the ${u.e.location} link`}>
                        <ExternalLink size={16} /> <span className="hide-sm">{u.e.location}</span>
                      </a>
                    )}
                    <CopyLink code={() => calendarRoom(u.e)} />
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={async () => {
                        try {
                          location.href = `/h/${await calendarRoom(u.e)}`;
                        } catch {
                          setError("Couldn't open a room for that meeting. Try again.");
                        }
                      }}
                    >
                      Start in Rondo
                    </button>
                  </div>
                </div>
              ),
            ))}
      </div>

      <div className="section-head">
        <h2>Your meetings</h2>
      </div>
      <div className="list">
        {rooms === null && <div className="empty">Loading...</div>}
        {rooms?.length === 0 && <div className="empty">No meetings yet. Start one above, or Calla bookings with Rondo video show up here after the first join.</div>}
        {rooms?.map((r) => (
          <div className="row" key={r.code}>
            <div style={{ minWidth: 0 }}>
              <div className="row-title">
                {r.title} {r.active ? <span className="chip chip-live">Live</span> : null} {r.kind === "calla" ? <span className="chip">Calla</span> : null}
              </div>
              <div className="row-sub">
                {roomLink(r.code).replace(/^https?:\/\//, "")} · {when(r.last_used_at ?? r.created_at)}
              </div>
            </div>
            <div className="row-actions">
              <CopyLink code={r.code} />
              <a className="btn btn-sm btn-primary" href={`/h/${r.code}`}>
                Join
              </a>
              <button className="btn btn-sm btn-ghost" onClick={() => archive(r.code)} aria-label={`Remove ${r.title} from this list`} title="Remove from list">
                <Trash2 size={16} />
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="section-head" id="recordings">
        <h2>Recordings and transcripts</h2>
        <span className="small muted">Kept 30 days</span>
      </div>
      {me?.privateDomain && (
        <p className="banner" style={{ marginTop: 0 }}>
          You're signed in with a Nightingale address, so these meetings stay out of Cairn. Don't record, caption or share files about patient or study data: recordings and shared files are stored with Cloudflare and aren't covered by a BAA.
        </p>
      )}
      <div className="list">
        {recs?.recordings.length === 0 && <div className="empty">Nothing recorded yet. Press Record in a call; everyone's audio is saved as its own file.</div>}
        {recs?.recordings.map((r) => {
          const tracks = recs.tracks.filter((t) => t.rec_id === r.id);
          return (
            <div className="row" key={r.id}>
              <div style={{ minWidth: 0 }}>
                <div className="row-title">{r.title}</div>
                <div className="row-sub">
                  {when(r.started_at)} · {mb(r.bytes)} · removed {new Date(r.expires_at).toLocaleDateString([], { month: "short", day: "numeric" })}
                </div>
              </div>
              <div className="row-actions">
                {r.transcript_key && (
                  <a className="btn btn-sm" href={`/api/host/recordings/${r.id}/transcript`}>
                    <FileText size={16} /> Transcript
                  </a>
                )}
                {tracks.map((t) => (
                  <a className="btn btn-sm" key={t.pid} href={`/api/host/recordings/${r.id}/${t.pid}`} title={`${t.name}, ${mb(t.bytes)}`}>
                    <Download size={16} /> {t.name}
                  </a>
                ))}
                <button className="btn btn-sm btn-ghost" onClick={() => removeRec(r.id)} aria-label={pendingDelete === r.id ? "Tap again to delete for good" : `Delete ${r.title}`}>
                  <Trash2 size={16} /> {pendingDelete === r.id ? "Tap again to delete" : ""}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {files.length > 0 && (
        <>
          <div className="section-head">
            <h2>Files shared in chat</h2>
            <span className="small muted">Kept 30 days</span>
          </div>
          <div className="list">
            {files.map((f) => (
              <div className="row" key={f.id}>
                <div style={{ minWidth: 0 }}>
                  <div className="row-title">{f.name}</div>
                  <div className="row-sub">
                    {f.roomTitle} · {f.by} · {mb(f.bytes)} · removed {new Date(f.expiresAt).toLocaleDateString([], { month: "short", day: "numeric" })}
                  </div>
                </div>
                <div className="row-actions">
                  <a className="btn btn-sm" href={f.url} download={f.name}>
                    <Download size={16} /> Download
                  </a>
                  <button className="btn btn-sm btn-ghost" onClick={() => removeFile(f.id)} aria-label={pendingDelete === `f-${f.id}` ? "Tap again to delete for good" : `Delete ${f.name}`}>
                    <Trash2 size={16} /> {pendingDelete === `f-${f.id}` ? "Tap again to delete" : ""}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
