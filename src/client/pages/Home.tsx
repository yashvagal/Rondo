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

const mb = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0.1, b / 1e6).toFixed(1)} MB`);

function CopyLink({ code }: { code: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn btn-sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(roomLink(code));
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
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't load your meetings.");
    }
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
        <h2>Coming up from Calla</h2>
        <span className="small muted">Next 7 days</span>
      </div>
      <div className="list">
        {bookings === null && <div className="empty">Loading...</div>}
        {bookings?.length === 0 && me && !me.callaLinked && (me.admin ? <ConnectCalla /> : <div className="empty">Calla bookings you organize show up here once Calla is connected.</div>)}
        {bookings?.length === 0 && me?.callaLinked && <div className="empty">Nothing booked in the next 7 days.</div>}
        {bookings?.map((b) => (
          <div className="row" key={b.uid}>
            <div style={{ minWidth: 0 }}>
              <div className="row-title">
                {b.title} {b.pending ? <span className="chip">Needs your OK</span> : null}
              </div>
              <div className="row-sub" style={{ whiteSpace: "normal" }}>
                {slot(b.startAt, b.endAt)}
                {b.attendees.length ? ` · with ${b.attendees.join(", ")}` : ""} · {b.location}
              </div>
            </div>
            <div className="row-actions">
              {b.joinUrl && (
                <a className="btn btn-sm btn-ghost" href={b.joinUrl} target="_blank" rel="noopener noreferrer" title={`Open the ${b.location} link`}>
                  <ExternalLink size={16} /> <span className="hide-sm">{b.location}</span>
                </a>
              )}
              <CopyLink code={b.code} />
              <a className="btn btn-sm btn-primary" href={`/h/${b.code}`}>
                Start
              </a>
            </div>
          </div>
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
          You're signed in with a Nightingale address, so these meetings stay out of Cairn. Don't record or caption calls about patient or study data: recordings are stored with Cloudflare and aren't covered by a BAA.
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
    </div>
  );
}
