import { Check, Repeat, Users } from "lucide-react";
import { useState } from "react";
import { ApiError, api } from "../api";

interface Candidate {
  owner: string;
  id: string;
  title: string;
  start: number;
  recurring: boolean;
  guests: number;
}
interface Account {
  owner: string;
  email: string;
  org: string;
  canEdit: boolean;
  error: string | null;
  auto?: boolean | null; // automatic swap: null until the first run, which turns it on for admins
}
type Result = { id: string; ok: boolean; error?: string };

const when = (t: number) => new Date(t).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const WHY: Record<string, string> = {
  no_edit: "Google said no edit access. Tap Allow edits and try again.",
  not_organizer: "Someone else organizes it.",
  not_found: "It was moved or deleted.",
  google_revoked: "Google access was removed. Reconnect the calendar.",
  google_api_off: "The Calendar API is off in that Google Cloud project.",
};

// Swap Google Meet for a Rondo link on invites you organize. You pick which; changes are quiet (no emails).
export function SwapMeet({ admin }: { admin: boolean }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ accounts: Account[]; events: Candidate[] } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<Record<string, Result>>({});

  const load = async () => {
    setOpen(true);
    setErr("");
    try {
      setData(await api<{ accounts: Account[]; events: Candidate[] }>("/api/host/google/swap"));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Couldn't read your invites.");
    }
  };
  const setAuto = async (owner: string, on: boolean) => {
    setErr("");
    try {
      await api("/api/host/google/swap/auto", { method: "PUT", json: { owner, on } });
      setData((d) => (d ? { ...d, accounts: d.accounts.map((a) => (a.owner === owner ? { ...a, auto: on } : a)) } : d));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Couldn't change that.");
    }
  };
  const key = (c: Candidate) => `${c.owner}|${c.id}`;
  const toggle = (c: Candidate) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(key(c))) n.delete(key(c));
      else n.add(key(c));
      return n;
    });
  const swap = async () => {
    if (!data) return;
    setBusy(true);
    setErr("");
    const byOwner = new Map<string, string[]>();
    for (const c of data.events) if (picked.has(key(c)) && !done[key(c)]?.ok) byOwner.set(c.owner, [...(byOwner.get(c.owner) ?? []), c.id]);
    const next = { ...done };
    try {
      for (const [owner, ids] of byOwner) {
        for (let i = 0; i < ids.length; i += 40) {
          const r = await api<{ results: Result[] }>("/api/host/google/swap", { method: "POST", json: { owner, ids: ids.slice(i, i + 40) } });
          for (const x of r.results) next[`${owner}|${x.id}`] = x;
        }
      }
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Couldn't finish. Some invites may have changed; reload to see.");
    }
    setDone(next);
    setPicked(new Set());
    setBusy(false);
  };

  if (!open) {
    return (
      <button type="button" className="btn btn-sm swap-open" onClick={load}>
        <Repeat size={14} /> Swap Google Meet for Rondo
      </button>
    );
  }
  const events = data?.events ?? [];
  const withGuests = events.filter((c) => c.guests > 0);
  const okCount = Object.values(done).filter((r) => r.ok).length;
  return (
    <section className="swap" aria-labelledby="swap-h">
      <div className="swap-head">
        <h3 id="swap-h">Swap Google Meet for Rondo</h3>
        <button type="button" className="link-btn" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      <p className="small muted swap-note">Invites you organize in the next 4 months that have a Meet link. Pick the ones to change. Guests get no email; their Google Calendar shows the Rondo link. A repeating meeting changes once and keeps one link.</p>
      {!data && !err && <p className="small muted">Reading your invites...</p>}
      {data?.accounts
        .filter((a) => !a.canEdit)
        .map((a) => (
          <p key={a.owner} className="small swap-warn">
            {a.email}: Rondo can only read this calendar.{" "}
            <a href={`/api/host/google/start?org=${encodeURIComponent(a.org)}`}>Allow edits</a> (Google asks once).
          </p>
        ))}
      {admin &&
        data?.accounts
          .filter((a) => a.canEdit)
          .map((a) => (
            <label key={`auto-${a.owner}`} className="swap-auto">
              <input type="checkbox" checked={a.auto !== false} onChange={(e) => setAuto(a.owner, e.target.checked)} />
              <span className="small">
                Swap new invites automatically on {a.email}
                <span className="muted"> · checked every 15 minutes, quietly. Invites made before this was on stay as they are; if you put Meet back on one, it stays.</span>
              </span>
            </label>
          ))}
      {data && events.length === 0 && <p className="small muted">No upcoming invites of yours with a Meet link.</p>}
      {events.length > 0 && (
        <div className="swap-tools">
          <button type="button" className="link-btn" onClick={() => setPicked(new Set(withGuests.map(key)))}>
            Pick the {withGuests.length} with guests
          </button>
          <button type="button" className="link-btn" onClick={() => setPicked(new Set(events.map(key)))}>
            Pick all {events.length}
          </button>
          <button type="button" className="link-btn" onClick={() => setPicked(new Set())}>
            Clear
          </button>
        </div>
      )}
      <div className="swap-list">
        {events.map((c) => {
          const r = done[key(c)];
          return (
            <label key={key(c)} className={`swap-row ${r?.ok ? "ok" : ""}`}>
              <input type="checkbox" checked={picked.has(key(c))} disabled={busy || r?.ok} onChange={() => toggle(c)} />
              <span className="swap-main">
                <span className="swap-title">{c.title}</span>
                <span className="small muted">
                  {c.recurring ? "Repeats" : when(c.start)}
                  {c.guests ? ` · ${c.guests} guest${c.guests === 1 ? "" : "s"}` : " · only you"}
                  {data && data.accounts.length > 1 ? ` · ${c.owner}` : ""}
                </span>
                {r && !r.ok && <span className="small swap-warn">{WHY[r.error ?? ""] ?? "Couldn't change this one."}</span>}
              </span>
              {r?.ok ? (
                <Check size={16} className="swap-done" aria-label="Swapped" />
              ) : c.recurring ? (
                <Repeat size={14} className="muted" aria-label="Repeating" />
              ) : c.guests ? (
                <Users size={14} className="muted" aria-hidden="true" />
              ) : null}
            </label>
          );
        })}
      </div>
      {err && (
        <p className="small swap-warn" role="alert">
          {err}
        </p>
      )}
      {events.length > 0 && (
        <div className="swap-foot">
          <span className="small muted">{okCount ? `${okCount} swapped` : `${picked.size} picked`}</span>
          <button type="button" className="btn btn-sm btn-primary" onClick={swap} disabled={busy || picked.size === 0}>
            {busy ? "Swapping..." : `Swap ${picked.size || ""} quietly`}
          </button>
        </div>
      )}
    </section>
  );
}
