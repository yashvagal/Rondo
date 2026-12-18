import { useEffect, useState } from "react";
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
