import { useEffect, useState } from "react";

let ctx: AudioContext | null = null;
function audioCtx() {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === "suspended") ctx.resume().catch(() => undefined);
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
