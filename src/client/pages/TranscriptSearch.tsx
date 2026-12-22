// Search inside the transcripts saved from calls (home page, Transcripts tab). The server reads each
// transcript the host may see and returns the matching lines.
import { FileText, Search } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { api } from "../api";
import { type TranscriptHit, fold, queryWords } from "../../shared/transcriptSearch";

interface Result {
  id: string;
  title: string;
  started_at: number;
  hits: TranscriptHit[];
  total: number;
}

// Lines carry a UTC clock time; put it on the meeting's UTC day and show it in local time.
function localClock(startedAt: number, at: string): string {
  const d = new Date(startedAt);
  const [h, m, sec] = at.split(":").map(Number);
  let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, sec);
  if (t < startedAt - 3600_000) t += 86400_000;
  return new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function Marked({ text, words }: { text: string; words: string[] }) {
  // Highlight query words by position in the folded text; folding keeps one char per char for most text.
  const folded = fold(text);
  if (folded.length !== text.length || !words.length) return <>{text}</>;
  const on = new Array<boolean>(text.length).fill(false);
  for (const w of words) for (let i = folded.indexOf(w); i >= 0; i = folded.indexOf(w, i + 1)) for (let k = i; k < i + w.length; k++) on[k] = true;
  const out: { s: string; m: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1];
    if (last && last.m === on[i]) last.s += text[i];
    else out.push({ s: text[i], m: on[i] });
  }
  return (
    <>
      {out.map((p, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one line never reorder
        <Fragment key={i}>{p.m ? <mark>{p.s}</mark> : p.s}</Fragment>
      ))}
    </>
  );
}

export function TranscriptSearch({ when }: { when: (t: number) => string }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Result[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const words = queryWords(q);
  const key = words.join(" ");

  useEffect(() => {
    if (!key) return setRes(null);
    let live = true;
    const t = setTimeout(async () => {
      setBusy(true);
      setError("");
      try {
        const r = await api<{ results: Result[] }>(`/api/host/recordings/search?q=${encodeURIComponent(key)}`);
        if (live) setRes(r.results);
      } catch {
        if (live) setError("Search didn't work. Try again in a moment.");
      } finally {
        if (live) setBusy(false);
      }
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key]);

  return (
    <div className="ts">
      <label className="ts-box">
        <Search size={16} aria-hidden="true" />
        <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search what was said" aria-label="Search transcripts" maxLength={80} />
      </label>
      <div aria-live="polite" className="ts-results">
        {busy && <p className="small muted">Searching...</p>}
        {error && <p className="small">{error}</p>}
        {res && !busy && res.length === 0 && <p className="small muted">Nothing in your transcripts matches that.</p>}
        {res?.map((r) => (
          <div className="ts-meeting" key={r.id}>
            <div className="ts-head">
              <span className="h-item-title">{r.title}</span>
              <span className="h-item-sub">
                {when(r.started_at)} · {r.total === 1 ? "1 match" : `${r.total} matches`}
              </span>
              <a className="btn btn-sm" href={`/api/host/recordings/${r.id}/transcript`}>
                <FileText size={16} /> Transcript
              </a>
            </div>
            <ul className="ts-hits">
              {r.hits.map((h, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: one search result's lines, fixed once loaded
                <li key={i}>
                  <span className="ts-at">{localClock(r.started_at, h.at)}</span> <b>{h.name}</b> <Marked text={h.text} words={words} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
