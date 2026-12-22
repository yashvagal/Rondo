import type { PartyTracks } from "partytracks/client";
import { useEffect, useRef, useState } from "react";
import { of } from "rxjs";
import { applySpeaker } from "../media/speaker";
import type { PersonView } from "../room/types";

// Pulls every other person's microphone (and screen audio) once, plays them, and shares the tracks so
// tiles can show who is speaking without pulling the audio a second time.
export function useRemoteAudio(pt: PartyTracks | null, people: PersonView[], selfPid: string | undefined) {
  const [tracks, setTracks] = useState<Record<string, MediaStreamTrack>>({});
  const subs = useRef(new Map<string, { unsubscribe(): void }>());
  const els = useRef(new Map<string, HTMLAudioElement>());
  const owner = useRef<PartyTracks | null>(null);

  const drop = (k: string) => {
    subs.current.get(k)?.unsubscribe();
    subs.current.delete(k);
    const el = els.current.get(k);
    if (el) {
      el.srcObject = null;
      el.remove();
      els.current.delete(k);
    }
  };

  const wanted = new Map<string, { pid: string; sessionId: string; trackName: string }>();
  for (const p of people) {
    if (p.pid === selfPid) continue;
    for (const kind of ["mic", "screenAudio"] as const) {
      const m = p.tracks[kind];
      if (m) wanted.set(`${p.pid}:${kind}:${m.sessionId}/${m.trackName}`, { pid: kind === "mic" ? p.pid : `${p.pid}:screen`, sessionId: m.sessionId, trackName: m.trackName });
    }
  }
  const key = [...wanted.keys()].sort().join("|");

  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on `key`, a sorted summary of `wanted`, so a re-render with the same people doesn't re-pull audio; `drop` only touches refs
  useEffect(() => {
    // A new media session means every pull has to start again on it. Keeping the old pulls left us
    // hearing nobody (and held the old connection open) after the call reconnected.
    if (owner.current !== pt) {
      for (const k of [...subs.current.keys()]) drop(k);
      setTracks({});
      owner.current = pt;
    }
    if (!pt) return;
    for (const k of [...subs.current.keys()]) if (!wanted.has(k)) drop(k);
    for (const [k, w] of wanted) {
      if (subs.current.has(k)) continue;
      const el = document.createElement("audio");
      el.autoplay = true;
      applySpeaker(el);
      document.body.appendChild(el);
      els.current.set(k, el);
      const sub = pt.pull(of({ sessionId: w.sessionId, trackName: w.trackName, location: "remote" as const })).subscribe((track) => {
        el.srcObject = new MediaStream([track]);
        el.play().catch(() => undefined);
        setTracks((t) => ({ ...t, [w.pid]: track }));
      });
      subs.current.set(k, sub);
    }
  }, [pt, key]);

  useEffect(
    () => () => {
      for (const s of subs.current.values()) s.unsubscribe();
      for (const el of els.current.values()) {
        el.srcObject = null;
        el.remove();
      }
      subs.current.clear();
      els.current.clear();
    },
    [],
  );

  return tracks;
}

// Browsers block sound until the page has been clicked; this resumes playback on the first tap.
export function unlockAudio() {
  for (const el of document.querySelectorAll("audio")) (el as HTMLAudioElement).play().catch(() => undefined);
}
