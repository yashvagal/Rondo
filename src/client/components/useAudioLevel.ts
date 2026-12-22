import { useEffect, useRef, useState } from "react";
import { type SpeakerState, nextSpeaker } from "../room/layout";
import { wakeAudio } from "../media/wake";

let ctx: AudioContext | null = null;
export function audioCtx() {
  if (!ctx) {
    ctx = new AudioContext();
    wakeAudio(ctx);
  }
  return ctx;
}

// True while the track carries speech-level audio (with a short hold so the ring doesn't flicker).
export function useSpeaking(track: MediaStreamTrack | null | undefined, enabled = true): boolean {
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    if (!track || !enabled || track.readyState === "ended") {
      setSpeaking(false);
      return;
    }
    let source: MediaStreamAudioSourceNode | null = null;
    const ac = audioCtx();
    const analyser = ac.createAnalyser();
    analyser.fftSize = 512;
    try {
      source = ac.createMediaStreamSource(new MediaStream([track]));
      source.connect(analyser);
    } catch {
      return;
    }
    const buf = new Float32Array(analyser.fftSize);
    let holdUntil = 0;
    const t = window.setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      const now = Date.now();
      if (rms > 0.025) holdUntil = now + 600;
      setSpeaking(now < holdUntil);
    }, 150);
    return () => {
      clearInterval(t);
      source?.disconnect();
      analyser.disconnect();
    };
  }, [track, enabled]);
  return speaking;
}

// Loudness from 0 to 1, for the microphone meter in settings.
export function useLevel(track: MediaStreamTrack | null | undefined): number {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!track || track.readyState === "ended") {
      setLevel(0);
      return;
    }
    let source: MediaStreamAudioSourceNode | null = null;
    const ac = audioCtx();
    const analyser = ac.createAnalyser();
    analyser.fftSize = 512;
    try {
      source = ac.createMediaStreamSource(new MediaStream([track]));
      source.connect(analyser);
    } catch {
      return;
    }
    const buf = new Float32Array(analyser.fftSize);
    let smooth = 0;
    const t = window.setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      smooth = Math.max(rms, smooth * 0.8);
      setLevel(Math.min(1, smooth * 7));
    }, 80);
    return () => {
      clearInterval(t);
      source?.disconnect();
      analyser.disconnect();
    };
  }, [track]);
  return level;
}

// Who is talking right now, from everyone's audio, with the hand-over rules in room/layout.
// Seconds each person has spoken in this call, counted from the same level checks as the active speaker.
// Kept for the page's lifetime; shown in Meeting details.
const talked = new Map<string, number>();
export const talkTimes = () => new Map(talked);
export const TALK_RMS = 0.025;

export function useActiveSpeaker(tracks: Record<string, MediaStreamTrack | null | undefined>): string | null {
  const [speaker, setSpeaker] = useState<string | null>(null);
  // Kept across joins and leaves so the stage doesn't jump when the list of people changes.
  const state = useRef<SpeakerState>({ current: null, candidate: null, since: 0 });
  const key = Object.entries(tracks)
    .map(([pid, t]) => `${pid}:${t?.id ?? ""}`)
    .sort()
    .join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on `key` (who and which track) so a new tracks object with the same tracks doesn't rebuild the meters
  useEffect(() => {
    const ac = audioCtx();
    const meters: { pid: string; analyser: AnalyserNode | null; source: MediaStreamAudioSourceNode | null }[] = [];
    for (const [pid, track] of Object.entries(tracks)) {
      if (!track || track.readyState === "ended") {
        meters.push({ pid, analyser: null, source: null });
        continue;
      }
      try {
        const analyser = ac.createAnalyser();
        analyser.fftSize = 512;
        const source = ac.createMediaStreamSource(new MediaStream([track]));
        source.connect(analyser);
        meters.push({ pid, analyser, source });
      } catch {
        meters.push({ pid, analyser: null, source: null });
      }
    }
    const buf = new Float32Array(512);
    const t = window.setInterval(() => {
      const levels: Record<string, number> = {};
      for (const m of meters) {
        if (!m.analyser) {
          levels[m.pid] = 0;
          continue;
        }
        m.analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        levels[m.pid] = Math.sqrt(sum / buf.length);
        if (levels[m.pid] > TALK_RMS) talked.set(m.pid, (talked.get(m.pid) ?? 0) + 0.2);
      }
      state.current = nextSpeaker(state.current, levels, Date.now());
      setSpeaker(state.current.current);
    }, 200);
    return () => {
      clearInterval(t);
      for (const m of meters) {
        m.source?.disconnect();
        m.analyser?.disconnect();
      }
    };
  }, [key]);
  return speaker;
}
