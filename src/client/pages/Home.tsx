import { CalendarDays, CalendarPlus, Check, Copy, Download, ExternalLink, FileText, KeyRound, Link2, Trash2, Video } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, avatarColor, initials, pref, roomLink, setPref } from "../api";
import { Brand, Rings } from "../components/Brand";
import { ThemeToggle } from "../components/ThemeToggle";
import "./home.css";
import { SwapMeet } from "./SwapMeet";
import { TranscriptSearch } from "./TranscriptSearch";
import { PERSONAL_TITLE, WEEK_PREVIEW, type WeekItem, addToCalendarUrl, firstName, greeting, groupByDay, limitWeek, nextUp, parseJoinCode, startsIn, todayLine, usageWord } from "./homeLogic";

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
  cairn: { studiko: boolean; nightingale: boolean };
  googleReady: boolean;
  gifsReady: boolean;
  googleOrgs?: string[];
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
  series?: string;
  title: string;
  startAt: number;
  endAt: number;
  location: string;
  joinUrl: string | null;
  code?: string; // the Rondo room the invite already points at
}
// A teammate's room on an admin's calendar this week.
interface RelatedRoom {
  code: string;
  title: string;
  by: string;
  nextAt: number;
}
interface Feed {
  owner: string;
  host: string;
  lastOkAt: number | null;
  error: string | null;
  google?: { email: string; org: string; canEdit: boolean } | null;
}

const NIGHTINGALE = "nightingalesolution.com";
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
    // Kept to one quiet line: a big box here read as if the calendar itself had been disconnected.
    return (
      <p className="small muted h-quiet">
        Calla bookings aren't linked yet.{" "}
        <button type="button"
          className="link-btn"
          onClick={() =>
            api<{ url: string; secret: string; events: string[] }>("/api/host/calla/hook")
              .then(setHook)
              .catch((e) => setErr(e instanceof ApiError ? e.message : "Couldn't load the Calla settings."))
          }
        >
          Link Calla
        </button>
        {err && <span> {err}</span>}
      </p>
    );
  }
  return (
    <div className="banner" style={{ display: "grid", gap: 10 }}>
      <strong>Connect Calla (one time)</strong>
      <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6 }}>
        <li>In Calla, open Settings, then Developer, then Webhooks, and tap New.</li>
        <li>
          Subscriber URL: <code style={{ wordBreak: "break-all" }}>{hook.url}</code>{" "}
          <button type="button" className="btn btn-sm" onClick={() => copy("url", hook.url)}>
            {copied === "url" ? <Check size={16} /> : <Copy size={16} />} {copied === "url" ? "Copied" : "Copy"}
          </button>
        </li>
        <li>
          Secret: tap{" "}
          <button type="button" className="btn btn-sm" onClick={() => copy("secret", hook.secret)}>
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

// Admins paste a Cairn API token once to save meeting notes to Cairn. The token is never shown again here.
function CairnSetup({ onDone, org }: { onDone: () => void; org: "studiko" | "nightingale" }) {
  const ws = org === "nightingale" ? "Nightingale" : "Studiko";
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api(`/api/host/cairn?org=${org}`, { method: "PUT", json: { key } });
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
        <span>
          {org === "nightingale"
            ? "Save notes from Nightingale and Curanostics meetings to the Nightingale workspace in Cairn, kept apart from Studiko."
            : "Save notes from your other meetings to the Studiko workspace in Cairn: who came, poll and Q&A results, the pinned message and links from chat."}
        </span>
        <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
          <KeyRound size={16} /> Connect {ws} Cairn
        </button>
      </div>
    );
  }
  return (
    <form className="banner" onSubmit={save} style={{ display: "grid", gap: 10 }}>
      <strong>Save {ws} meeting notes to Cairn (one time)</strong>
      <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6 }}>
        <li>
          Open{" "}
          <a href="https://cairn.studiko.app" target="_blank" rel="noopener noreferrer">
            cairn.studiko.app
          </a>{" "}
          and switch to the {ws} workspace.
        </li>
        <li>Go to Settings, then Connections, then API tokens. Name it Rondo, pick Read and write and This workspace, and create it.</li>
        <li>Copy the token (it starts with ck_) and paste it here.</li>
      </ol>
      <label className="small" htmlFor={`cairn-key-${org}`}>
        {ws} Cairn API token
      </label>
      <input id={`cairn-key-${org}`} className="input" type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} />
      <span className="small muted">
        {org === "nightingale"
          ? `Each call in a Nightingale or Curanostics room with 2 or more people that lasts 2 minutes or more becomes a row in "Rondo meetings" in the Nightingale workspace, never in Studiko. Never private messages, files, recordings or captions; still keep patient and study details out of polls, questions and chat.`
          : `Each call with 2 or more people that lasts 2 minutes or more becomes a row in "Rondo meetings" in the Studiko workspace. Nightingale and Curanostics rooms never go there. Never private messages, files, recordings or captions.`}
      </span>
      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn btn-primary" type="submit" disabled={busy || !key.trim()}>
          {busy ? "Checking..." : "Save"}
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
        <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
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

// Admins paste the Google OAuth client here once per company. The secret goes straight to Rondo and is never shown again.
function GoogleSetup({ onDone, org }: { onDone: () => void; org?: string }) {
  const q = org ? `?org=${encodeURIComponent(org)}` : "";
  const [info, setInfo] = useState<{ configured: boolean; clientId: string | null; redirectUri: string } | null>(null);
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    api<{ configured: boolean; clientId: string | null; redirectUri: string }>(`/api/host/google/setup${q}`)
      .then(setInfo)
      .catch(() => setInfo(null));
  }, [q]);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api(`/api/host/google/setup${q}`, { method: "PUT", json: { clientId: id, clientSecret: secret } });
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
      <strong>{org === NIGHTINGALE ? "Set up Google sign-in for Nightingale (one time)" : "Set up Google sign-in (admins, one time)"}</strong>
      <span className="small">
        In Google Cloud{org === NIGHTINGALE ? ", in a project owned by nightingalesolution.com," : ""} make a Web application client (audience Internal) with this redirect URI:{" "}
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
        <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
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

// Nightingale's Google Workspace turns off the secret iCal address, so its calendar comes in through its own
// Google sign-in client (made once in a Nightingale Cloud project).
function NightingaleCalendar({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const [setup, setSetup] = useState(false);
  if (ready) {
    return (
      <p className="small muted h-quiet">
        Nightingale calendar isn't connected. <a href={`/api/host/google/start?org=${NIGHTINGALE}`}>Connect it</a> while signed in to Google as yash@{NIGHTINGALE}.
      </p>
    );
  }
  if (!setup) {
    return (
      <p className="small muted h-quiet">
        Nightingale calendar needs its own Google sign-in.{" "}
        <button type="button" className="link-btn" onClick={() => setSetup(true)}>
          Set it up
        </button>
      </p>
    );
  }
  return (
    <div className="banner">
      <GoogleSetup org={NIGHTINGALE} onDone={onDone} />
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
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const shortDate = (t: number) => new Date(t).toLocaleDateString([], { month: "short", day: "numeric" });

function CopyLink({ code, icon, label = "Copy link" }: { code: string | (() => Promise<string>); icon?: boolean; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button"
      className={icon ? "icon-btn" : "btn btn-sm"}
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
      aria-label={done ? "Copied" : "Copy the guest link"}
      title={icon ? (done ? "Copied" : "Copy the guest link") : undefined}
    >
      {done ? <Check size={16} /> : <Copy size={16} />}
      {!icon && <span>{done ? "Copied" : label}</span>}
    </button>
  );
}

type Item = WeekItem & ({ kind: "calla"; b: Booking } | { kind: "cal"; e: CalItem });
type Tab = "recordings" | "transcripts" | "files";

export function Home() {
  const [me, setMe] = useState<Me | null>(null);
  const [rooms, setRooms] = useState<RoomRow[] | null>(null);
  const [recs, setRecs] = useState<{ recordings: RecRow[]; tracks: RecTrack[] } | null>(null);
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [calItems, setCalItems] = useState<CalItem[] | null>(null);
  const [related, setRelated] = useState<RelatedRoom[]>([]);
  const [feeds, setFeeds] = useState<Feed[] | null>(null);
  const [files, setFiles] = useState<SharedFile[]>([]);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [joinErr, setJoinErr] = useState("");
  const [tab, setTab] = useState<Tab>("recordings");
  const [allRooms, setAllRooms] = useState(false);
  const [allWeek, setAllWeek] = useState(false);
  const [personal, setPersonal] = useState<string | null>(() => pref<string | null>("personalRoom", null));
  const [now, setNow] = useState(() => Date.now());
  const madePersonal = useRef(false);
  const name = firstName(pref("name", ""));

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
      if (f.feeds.length) {
        const up = await api<{ events: CalItem[]; related?: RelatedRoom[] }>("/api/host/calendar/upcoming");
        setCalItems(up.events);
        setRelated(up.related ?? []);
      } else setCalItems([]);
    } catch {
      setCalItems([]);
    }
  }, []);

  const openCalendarRoom = (e: CalItem) => api<{ code: string; guest?: boolean }>("/api/host/calendar/room", { method: "POST", json: { owner: e.owner, id: e.series ?? e.id, title: e.title, code: e.code } });
  const calendarRoom = async (e: CalItem) => (await openCalendarRoom(e)).code;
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

  // The greeting, "starts in" and the Next up card follow the clock without a reload.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (recs && location.hash === "#recordings") document.getElementById("recordings")?.scrollIntoView();
  }, [recs]);

  // Each host gets one standing room whose link never changes. It is made the first time the home page loads.
  useEffect(() => {
    if (!rooms) return;
    const found = rooms.find((r) => r.kind === "named" && r.title === PERSONAL_TITLE);
    if (found) {
      if (found.code !== personal) {
        setPersonal(found.code);
        setPref("personalRoom", found.code);
      }
      return;
    }
    // The list stops at 50 rooms, so a saved room that fell off the end is still trusted.
    if (personal && rooms.length >= 50) return;
    if (madePersonal.current) return;
    madePersonal.current = true;
    api<{ code: string }>("/api/host/rooms", { method: "POST", json: { kind: "named", title: PERSONAL_TITLE } })
      .then((r) => {
        setPersonal(r.code);
        setPref("personalRoom", r.code);
      })
      .catch(() => setPersonal(null));
  }, [rooms, personal]);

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

  const onJoin = (e: FormEvent) => {
    e.preventDefault();
    const code = parseJoinCode(joinCode);
    if (!code) {
      setJoinErr("That doesn't look like a Rondo code or link.");
      return;
    }
    const mine = code === personal || rooms?.some((r) => r.code === code);
    location.href = `/${mine ? "h" : "r"}/${code}`;
  };

  const laterLink = () => {
    const input = document.getElementById("named-title");
    input?.scrollIntoView({ block: "center", behavior: "smooth" });
    input?.focus({ preventScroll: true });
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

  const startCal = async (e: CalItem) => {
    try {
      const r = await openCalendarRoom(e);
      location.href = `/${r.guest ? "r" : "h"}/${r.code}`;
    } catch {
      setError("Couldn't open a room for that meeting. Try again.");
    }
  };

  const items: Item[] = useMemo(
    () => [
      ...(bookings ?? []).map(
        (b): Item => ({
          kind: "calla",
          b,
          key: `b-${b.uid}`,
          title: b.title,
          startAt: b.startAt,
          endAt: b.endAt,
          who: [b.attendees.length ? `with ${b.attendees.join(", ")}` : "", "booked in Calla"].filter(Boolean).join(" · "),
        }),
      ),
      ...(calItems ?? []).map((e): Item => ({ kind: "cal", e, key: `e-${e.owner}-${e.id}`, title: e.title, startAt: e.startAt, endAt: e.endAt, who: `${e.location} · from your calendar` })),
    ],
    [bookings, calItems],
  );
  const week = groupByDay(items, now);
  // The week can run long; show the next dozen meetings and keep the rest one tap away.
  const weekCount = week.reduce((n, g) => n + g.items.length, 0);
  const shownWeek = allWeek ? week : limitWeek(week, WEEK_PREVIEW);
  const next = nextUp(items, now);
  const weekLoading = bookings === null || calItems === null;

  const usage = me?.usage;
  const pct = usage ? Math.min(100, (usage.usedGb / 1000) * 100) : 0;
  const usageState = usage ? usageWord(usage.state) : null;
  const otherRooms = (rooms ?? []).filter((r) => r.code !== personal);
  const teamRooms = related.filter((t) => t.code !== personal && !(rooms ?? []).some((r) => r.code === t.code));
  const shownRooms = allRooms ? otherRooms : otherRooms.slice(0, 6);
  const recordings = recs?.recordings ?? [];
  const transcripts = recordings.filter((r) => r.transcript_key);
  const who = name || me?.email || "";

  const startButton = (it: Item, dark = false) => {
    const live = it.startAt <= now && it.endAt > now;
    const cls = `btn btn-sm ${live || dark ? "btn-primary" : ""}`;
    // "Start in Rondo" shortens to "Start" on phones so a meeting fits on one line.
    const label =
      it.kind === "calla" || live ? (
        live ? "Join now" : "Start"
      ) : (
        <>
          <span className="hide-sm">Start in Rondo</span>
          <span className="h-short">Start</span>
        </>
      );
    return it.kind === "calla" ? (
      <a className={cls} href={`/h/${it.b.code}`}>
        {label}
      </a>
    ) : (
      <button type="button" className={cls} onClick={() => startCal(it.e)}>
        {label}
      </button>
    );
  };
  const outside = (it: Item) => {
    const url = it.kind === "calla" ? it.b.joinUrl : it.e.joinUrl;
    const where = it.kind === "calla" ? it.b.location : it.e.location;
    return url ? (
      <a className="icon-btn h-out" href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open the ${where} link`} title={`Open the ${where} link`}>
        <ExternalLink size={16} />
      </a>
    ) : null;
  };
  const copyFor = (it: Item, icon: boolean) => (it.kind === "calla" ? <CopyLink icon={icon} code={it.b.code} label="Copy guest link" /> : <CopyLink icon={icon} code={() => calendarRoom(it.e)} label="Copy guest link" />);

  return (
    <div className="home">
      <header className="h-top">
        <Brand href="/" />
        <nav className="h-nav hide-sm" aria-label="On this page">
          <a href="#week">This week</a>
          <a href="#rooms">Rooms</a>
          <a href="#recordings">Recordings</a>
        </nav>
        <ThemeToggle />
        {me && (
          <span className="h-me">
            <span className="h-avatar" style={{ background: avatarColor(who) }} aria-hidden="true">
              {initials(pref("name", "") || me.email.split("@")[0])}
            </span>
            <span className="hide-sm">{me.email}</span>
          </span>
        )}
      </header>
      <main className="h-main">

      {error && (
        <div className="banner banner-stop" role="alert" style={{ marginBottom: 16 }}>
          {error}
        </div>
      )}

      <div className="h-row-top">
        <section className="h-card h-hero" aria-labelledby="h-greet">
          <Rings className="h-rings" />
          <div className="h-greet">
            <h1 id="h-greet">
              {greeting(new Date(now).getHours())}
              {name ? (
                <>
                  , <span className="serif">{name}</span>
                </>
              ) : null}
            </h1>
            <p>{weekLoading ? "Checking your calendar..." : items.length || feeds?.length || me?.callaLinked ? todayLine(items, now) : "Start a call and send the link. Guests join from any phone or computer, no account needed."}</p>
          </div>
          <div className="h-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={() => create("instant")} disabled={busy || usage?.state === "halt"}>
              <Video size={18} /> Start a meeting now
            </button>
            <form className="h-join" onSubmit={onJoin}>
              <label className="sr-only" htmlFor="join-code">
                Meeting code or link
              </label>
              <input
                id="join-code"
                placeholder="Code or link"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={joinCode}
                onChange={(e) => {
                  setJoinCode(e.target.value);
                  setJoinErr("");
                }}
                aria-invalid={!!joinErr}
                aria-describedby={joinErr ? "join-err" : undefined}
              />
              <button className="btn btn-sm" type="submit" disabled={!joinCode.trim()}>
                Join
              </button>
            </form>
            <button type="button" className="btn btn-lg" onClick={laterLink}>
              <Link2 size={16} /> Make a link for later
            </button>
          </div>
          {joinErr && (
            <p id="join-err" className="small h-err" role="alert">
              {joinErr}
            </p>
          )}
          <div className="h-myroom">
            <span className="small muted">Your room</span>
            <span className="h-myroom-link">{personal ? roomLink(personal).replace(/^https?:\/\//, "") : "Setting up..."}</span>
            <span className="h-myroom-gap" />
            {personal && (
              <>
                <CopyLink code={personal} />
                <a className="btn btn-sm btn-dark" href={`/h/${personal}`}>
                  Open room
                </a>
              </>
            )}
          </div>
        </section>

        <section className="h-next" aria-label="Next meeting">
          {next ? (
            <>
              <div className="h-next-when">
                <span className="h-dot" aria-hidden="true" /> Next up, {startsIn(next.startAt, next.endAt, now)}
              </div>
              <div className="h-next-time">{clock(next.startAt)}</div>
              <div className="h-next-title">
                {next.title} {next.kind === "calla" && next.b.pending ? <span className="chip">Needs your OK</span> : null}
              </div>
              <div className="h-next-who">{next.who}</div>
              <div className="h-next-gap" />
              <div className="h-next-actions">
                {startButton(next, true)}
                {copyFor(next, false)}
                {outside(next)}
              </div>
            </>
          ) : (
            <>
              <div className="h-next-when">
                <span className="h-dot h-dot-off" aria-hidden="true" /> Next up
              </div>
              <div className="h-next-title">{weekLoading ? "Checking your calendar..." : "Nothing booked in the next 7 days."}</div>
              <div className="h-next-who">Calla bookings and your connected calendar show up here with a Rondo room ready for each one.</div>
            </>
          )}
        </section>
      </div>

      <div className="h-row-main">
        <section className="h-card" id="week" aria-labelledby="h-week">
          <div className="h-card-head">
            <h2 id="h-week">This week</h2>
            <span className="small muted">Next 7 days</span>
          </div>
          {feeds?.map((f) => (
            <p key={f.owner} className={`h-sync ${f.error ? "bad" : ""}`}>
              <span className="h-sync-dot" aria-hidden="true" />
              <span>
                {f.error ? `${f.host}: ${f.error}` : `Synced with ${f.host}`}
                {f.lastOkAt && !f.error ? <span className="muted"> · updated {clock(f.lastOkAt)}</span> : null}
              </span>
              {f.google && !f.google.canEdit && <a href={`/api/host/google/start?org=${encodeURIComponent(f.google.org)}`}>Allow edits</a>}
              <button type="button" className="link-btn h-sync-off" onClick={() => disconnectCalendar(f.owner)}>
                Disconnect
              </button>
            </p>
          ))}
          {me?.admin && feeds && !feeds.some((f) => f.google?.org === NIGHTINGALE) && (
            <NightingaleCalendar ready={!!me.googleOrgs?.includes(NIGHTINGALE)} onDone={load} />
          )}
          {feeds?.some((f) => f.google) && <SwapMeet admin={!!me?.admin} />}
          {notice && (
            <p className="small" role="status">
              {notice}
            </p>
          )}
          {weekLoading && <p className="small muted">Loading...</p>}
          {!weekLoading && week.length === 0 && (feeds?.length || me?.callaLinked) ? <p className="small muted h-quiet">Nothing in the next 7 days.</p> : null}
          {shownWeek.map((g) => (
            <div className="h-day" key={g.label}>
              <h3>{g.label}</h3>
              {g.items.map((it) => {
                const live = it.startAt <= now && it.endAt > now;
                return (
                  <div className="h-item" key={it.key}>
                    <span className="h-time">{live ? "Now" : clock(it.startAt)}</span>
                    <span className={`h-bar ${it.kind === "calla" ? "h-bar-calla" : ""}`} aria-hidden="true" />
                    <div className="h-item-main">
                      <span className="h-item-title">
                        {it.title} {it.kind === "calla" && it.b.pending ? <span className="chip">Needs your OK</span> : null}
                      </span>
                      <span className="h-item-sub">{it.who}</span>
                    </div>
                    <div className="h-item-actions">
                      {outside(it)}
                      {copyFor(it, true)}
                      {startButton(it)}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
          {weekCount > WEEK_PREVIEW && (
            <button type="button" className="link-btn h-more" onClick={() => setAllWeek((v) => !v)}>
              {allWeek ? "Show fewer" : `Show all ${weekCount} meetings`}
            </button>
          )}
          <div className="h-setup">
            {feeds && feeds.length === 0 && <ConnectCalendar me={me} onDone={load} />}
            {me?.admin && !me.callaLinked && <ConnectCalla />}
          </div>
        </section>

        <div className="h-side">
          <section className="h-card" aria-labelledby="h-usage">
            <div className="h-card-head">
              <h2 id="h-usage">Free video this month</h2>
              {usageState && <span className={`h-state h-state-${usageState.tone}`}>{usageState.word}</span>}
            </div>
            {usage ? (
              <>
                <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={1000} aria-valuenow={usage.usedGb} aria-label="Video used this month in GB">
                  <span style={{ width: `${Math.max(pct, 1)}%` }} />
                </div>
                <div className="meter-marks">
                  <span>
                    {usage.usedGb} GB used{usage.exact ? "" : " (estimate)"}
                  </span>
                  <span>1,000 GB free</span>
                </div>
                {usage.state === "ok" && <p className="small muted h-note">New calls stop at {usage.thresholds.stopNew} GB and calls end at {usage.thresholds.halt} GB, so Rondo never runs past the free amount.</p>}
                {usage.state === "warn" && <div className="banner banner-warn">Past {usage.thresholds.warn} GB this month. New calls stop at {usage.thresholds.stopNew} GB.</div>}
                {usage.state === "stop_new" && <div className="banner banner-stop">New calls are paused until next month to stay free. Calls in progress can finish.</div>}
                {usage.state === "halt" && <div className="banner banner-stop">Calls are paused until next month to stay inside the free amount.</div>}
              </>
            ) : (
              <p className="small muted">Loading...</p>
            )}
          </section>

          <section className="h-card" id="rooms" aria-labelledby="h-rooms">
            <div className="h-card-head">
              <h2 id="h-rooms">Rooms</h2>
              <span className="small muted">Links that keep working</span>
            </div>
            <form className="h-make" onSubmit={onNamed} aria-label="Make a meeting link for later">
              <label className="sr-only" htmlFor="named-title">
                Meeting name
              </label>
              <input id="named-title" className="input" placeholder="Meeting name" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} />
              <button className="btn" type="submit" disabled={busy || !title.trim()}>
                <Link2 size={16} /> Make link
              </button>
            </form>
            {rooms === null && <p className="small muted">Loading...</p>}
            {rooms && otherRooms.length === 0 && <p className="small muted h-quiet">No other rooms yet. Name one above to get a link you can send ahead of time.</p>}
            {shownRooms.map((r) => (
              <div className="h-item h-room" key={r.code}>
                <div className="h-item-main">
                  <span className="h-item-title">
                    {r.title} {r.active ? <span className="chip chip-live">Live</span> : null} {r.kind === "calla" ? <span className="chip">Calla</span> : null}
                  </span>
                  <span className="h-item-sub">
                    {r.code} · {when(r.last_used_at ?? r.created_at)}
                  </span>
                </div>
                <div className="h-item-actions">
                  <a className="icon-btn" href={addToCalendarUrl(r.title, roomLink(r.code))} target="_blank" rel="noopener noreferrer" aria-label={`Add ${r.title} to Google Calendar`} title="Add to Google Calendar">
                    <CalendarPlus size={16} />
                  </a>
                  <CopyLink icon code={r.code} />
                  <a className="btn btn-sm" href={`/h/${r.code}`}>
                    Join
                  </a>
                  <button type="button" className="icon-btn icon-btn-ghost" onClick={() => archive(r.code)} aria-label={`Remove ${r.title} from this list`} title="Remove from list">
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            ))}
            {otherRooms.length > 6 && (
              <button type="button" className="link-btn h-more" onClick={() => setAllRooms((v) => !v)}>
                {allRooms ? "Show fewer" : `Show all ${otherRooms.length}`}
              </button>
            )}
            {teamRooms.length > 0 && (
              <>
                <h3 className="h-sub">From your teammates</h3>
                {teamRooms.map((t) => (
                  <div className="h-item h-room" key={t.code}>
                    <div className="h-item-main">
                      <span className="h-item-title">{t.title}</span>
                      <span className="h-item-sub">
                        {when(t.nextAt)} · {t.by}
                      </span>
                    </div>
                    <div className="h-item-actions">
                      <CopyLink icon code={t.code} />
                      <a className="btn btn-sm" href={`/h/${t.code}`} aria-label={`Join ${t.title} as host`}>
                        Join
                      </a>
                    </div>
                  </div>
                ))}
              </>
            )}
          </section>

          <section className="h-card h-files" id="recordings" aria-label="Recordings, transcripts and files">
            <div className="h-card-head">
              <div className="h-tabs" role="tablist" aria-label="Saved from calls">
                {(
                  [
                    ["recordings", "Recordings", recordings.length],
                    ["transcripts", "Transcripts", transcripts.length],
                    ["files", "Files", files.length],
                  ] as const
                ).map(([id, label, n]) => (
                  <button type="button" key={id} role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls="h-tabpanel" className="h-tab" onClick={() => setTab(id)}>
                    {label} {n ? <span className="h-count">{n}</span> : null}
                  </button>
                ))}
              </div>
              <span className="small muted">Kept 30 days</span>
            </div>
            {me?.privateDomain && (
              <p className="banner">
                You're signed in with a Nightingale address, so meeting notes go only to the Nightingale workspace in Cairn, never to Studiko. Don't record, caption or share files about patient or study data: recordings and shared files are stored with Cloudflare and aren't covered by a BAA.
              </p>
            )}
            <div id="h-tabpanel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
              {recs === null && <p className="small muted">Loading...</p>}
              {tab === "recordings" && recs && recordings.length === 0 && <p className="small muted h-quiet">Nothing recorded yet. Press Record in a call; everyone's audio is saved as its own file.</p>}
              {tab === "transcripts" && recs && transcripts.length === 0 && <p className="small muted h-quiet">No transcripts yet. Turn on Live captions (Minuet) in a call and the transcript is saved here when the call ends.</p>}
              {tab === "transcripts" && transcripts.length > 0 && <TranscriptSearch when={when} />}
              {tab === "files" && files.length === 0 && <p className="small muted h-quiet">No files shared in chat in the last 30 days.</p>}
              {(tab === "recordings" ? recordings : tab === "transcripts" ? transcripts : []).map((r) => {
                const tracks = recs?.tracks.filter((t) => t.rec_id === r.id) ?? [];
                return (
                  <div className="h-item" key={r.id}>
                    <div className="h-item-main">
                      <span className="h-item-title">{r.title}</span>
                      <span className="h-item-sub">
                        {when(r.started_at)} · {mb(r.bytes)} · removed {shortDate(r.expires_at)}
                      </span>
                    </div>
                    <div className="h-item-actions">
                      {r.transcript_key && (
                        <a className="btn btn-sm" href={`/api/host/recordings/${r.id}/transcript`}>
                          <FileText size={16} /> Transcript
                        </a>
                      )}
                      {tab === "recordings" &&
                        tracks.map((t) => (
                          <a className="btn btn-sm" key={t.pid} href={`/api/host/recordings/${r.id}/${t.pid}`} title={`${t.name}, ${mb(t.bytes)}`}>
                            <Download size={16} /> {t.name}
                          </a>
                        ))}
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => removeRec(r.id)} aria-label={pendingDelete === r.id ? "Tap again to delete for good" : `Delete ${r.title}`}>
                        <Trash2 size={16} /> {pendingDelete === r.id ? "Tap again to delete" : ""}
                      </button>
                    </div>
                  </div>
                );
              })}
              {tab === "files" &&
                files.map((f) => (
                  <div className="h-item" key={f.id}>
                    <div className="h-item-main">
                      <span className="h-item-title">{f.name}</span>
                      <span className="h-item-sub">
                        {f.roomTitle} · {f.by} · {mb(f.bytes)} · removed {shortDate(f.expiresAt)}
                      </span>
                    </div>
                    <div className="h-item-actions">
                      <a className="btn btn-sm" href={f.url} download={f.name}>
                        <Download size={16} /> Download
                      </a>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => removeFile(f.id)} aria-label={pendingDelete === `f-${f.id}` ? "Tap again to delete for good" : `Delete ${f.name}`}>
                        <Trash2 size={16} /> {pendingDelete === `f-${f.id}` ? "Tap again to delete" : ""}
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          </section>

          {me?.admin && me.gifsReady === false && (
            <section className="h-card">
              <GifSetup onDone={load} />
            </section>
          )}
          {me?.admin && me.cairn && !me.cairn.studiko && (
            <section className="h-card">
              <CairnSetup org="studiko" onDone={load} />
            </section>
          )}
          {me?.admin && me.cairn && !me.cairn.nightingale && (
            <section className="h-card">
              <CairnSetup org="nightingale" onDone={load} />
            </section>
          )}
        </div>
      </div>
      </main>
    </div>
  );
}
