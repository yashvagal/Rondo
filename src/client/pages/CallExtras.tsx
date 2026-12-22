import { Mic, Signal, SignalLow, SignalMedium } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { TALK_RMS, audioCtx, talkTimes } from "../components/useAudioLevel";
import type { Local } from "../media/local";
import type { Quality } from "../media/stats";
import type { PersonView } from "../room/types";
import { useObs } from "./Join";
import "./extras.css";

const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
};

// Hold Space to talk while muted; letting go mutes again. Ignored while typing, and when the host has
// turned off unmuting for everyone (canUnmute false).
export function usePushToTalk(micOn: boolean, canUnmute: boolean, start: () => void, stop: () => void) {
  const [holding, setHolding] = useState(false);
  const state = useRef({ micOn, holding: false, canUnmute, start, stop });
  state.current.micOn = micOn;
  state.current.canUnmute = canUnmute;
  state.current.start = start;
  state.current.stop = stop;
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const s = state.current;
      if (e.code !== "Space" || e.repeat || typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (s.holding || s.micOn || !s.canUnmute) return;
      e.preventDefault();
      s.holding = true;
      setHolding(true);
      s.start();
    };
    const up = (e: KeyboardEvent) => {
      const s = state.current;
      if (e.code !== "Space" || !s.holding) return;
      e.preventDefault();
      s.holding = false;
      setHolding(false);
      s.stop();
    };
    // Switching tabs mid-hold would leave the mic on; treat it as letting go.
    const blur = () => {
      const s = state.current;
      if (!s.holding) return;
      s.holding = false;
      setHolding(false);
      s.stop();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);
  return holding;
}

// True for a few seconds when you've been talking for over a second with your mic muted. After it shows,
// it waits 45 seconds before showing again, so it never nags.
export function useMutedNudge(local: Local, micOn: boolean) {
  const track = useObs(local.mic.localMonitorTrack$, null as MediaStreamTrack | null);
  const [show, setShow] = useState(false);
  const quietUntil = useRef(0);
  useEffect(() => {
    if (micOn || !track || track.readyState === "ended") {
      setShow(false);
      return;
    }
    const ac = audioCtx();
    const analyser = ac.createAnalyser();
    analyser.fftSize = 512;
    let source: MediaStreamAudioSourceNode | null = null;
    try {
      source = ac.createMediaStreamSource(new MediaStream([track]));
      source.connect(analyser);
    } catch {
      return;
    }
    const buf = new Float32Array(512);
    let talking = 0;
    let hide = 0;
    const t = window.setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      talking = Math.sqrt(sum / buf.length) > TALK_RMS * 1.4 ? talking + 1 : Math.max(0, talking - 1);
      const now = Date.now();
      if (talking >= 6 && now > quietUntil.current) {
        quietUntil.current = now + 45_000;
        setShow(true);
        window.clearTimeout(hide);
        hide = window.setTimeout(() => setShow(false), 7000);
      }
    }, 200);
    return () => {
      clearInterval(t);
      window.clearTimeout(hide);
      source?.disconnect();
      analyser.disconnect();
    };
  }, [track, micOn]);
  return [show, () => setShow(false)] as const;
}

export function MutedNudge({ onUnmute, onClose, canUnmute }: { onUnmute: () => void; onClose: () => void; canUnmute: boolean }) {
  return (
    <div className="nudge" role="status">
      <Mic size={16} aria-hidden="true" />
      <span className="grow">{canUnmute ? "You're muted. Others can't hear you." : "You're muted, and the host has turned off unmuting."}</span>
      {canUnmute && (
        <button type="button" className="btn btn-sm btn-primary" onClick={onUnmute}>
          Unmute
        </button>
      )}
      <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
        Dismiss
      </button>
      {canUnmute && <span className="nudge-tip">Tip: hold Space to talk</span>}
    </div>
  );
}

const QUALITY: Record<Quality, string> = { good: "Your connection is good", fair: "Your connection is unsteady", poor: "Your connection is poor; video may freeze" };

export function SignalIcon({ quality }: { quality: Quality | null }) {
  if (!quality) return null;
  const Icon = quality === "good" ? Signal : quality === "fair" ? SignalMedium : SignalLow;
  return (
    <span className={`signal signal-${quality}`} title={QUALITY[quality]} role="img" aria-label={QUALITY[quality]}>
      <Icon size={16} />
    </span>
  );
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

// Who has talked how long in this call (counted in this browser since you joined).
export function TalkTime({ people }: { people: PersonView[] }) {
  const [times, setTimes] = useState(talkTimes);
  useEffect(() => {
    const t = setInterval(() => setTimes(talkTimes()), 2000);
    return () => clearInterval(t);
  }, []);
  const rows = people.map((p) => ({ p, s: times.get(p.pid) ?? 0 })).sort((a, b) => b.s - a.s);
  const total = rows.reduce((n, r) => n + r.s, 0);
  if (total < 5) return <p className="small muted talk-empty">Talk time shows here once people have spoken.</p>;
  return (
    <div className="talk" aria-label="Talk time">
      <span className="small muted">Talk time since you joined</span>
      {rows.slice(0, 8).map(({ p, s }) => (
        <div className="talk-row" key={p.pid}>
          <span className="talk-name">{p.name}</span>
          <span className="talk-bar" aria-hidden="true">
            <span style={{ width: `${Math.round((s / total) * 100)}%` }} />
          </span>
          <span className="talk-num">{mmss(s)}</span>
        </div>
      ))}
    </div>
  );
}
