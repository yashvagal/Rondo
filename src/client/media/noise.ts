// Noise suppression with RNNoise in an AudioWorklet (free, runs in the browser). The worklet build and
// this graph come from Cloudflare's open-source meeting demo, which adapted it from Jitsi Meet; both are
// Apache 2.0 and RNNoise itself is BSD-3-Clause (see PROVENANCE.md and THIRD_PARTY_NOTICES.md).
import { Observable } from "rxjs";
import { wakeAudio } from "./wake";

// Every browser on iPhone and iPad, and Safari on a Mac, runs WebKit. There the RNNoise graph sent
// silence (seen Dec 18 on a live call), so Apple devices keep the system's own noise reduction, which
// getUserMedia already turns on, and skip ours.
export function isAppleWebKit(ua = typeof navigator === "undefined" ? "" : navigator.userAgent, touchPoints = typeof navigator === "undefined" ? 0 : navigator.maxTouchPoints): boolean {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
  const safari = /Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\/|OPR\/|Firefox\//.test(ua);
  return ios || safari;
}

// True when the microphone clearly has sound but the filter puts out digital silence (every sample zero).
// A working filter turns a fan or traffic into a faint hiss, never into exact zeros, so this only catches
// a broken audio graph, not a noisy room.
export function filterLooksStuck(inputRms: number, outputPeak: number): boolean {
  return inputRms > 0.01 && outputPeak < 1e-7;
}

const rms = (an: AnalyserNode, buf: Float32Array<ArrayBuffer>) => {
  an.getFloatTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / buf.length);
};

const peak = (an: AnalyserNode, buf: Float32Array<ArrayBuffer>) => {
  an.getFloatTimeDomainData(buf);
  let max = 0;
  for (let i = 0; i < buf.length; i++) max = Math.max(max, Math.abs(buf[i]));
  return max;
};

export function noiseSuppression(track: MediaStreamTrack): Observable<MediaStreamTrack> {
  return new Observable<MediaStreamTrack>((subscriber) => {
    if (isAppleWebKit()) {
      subscriber.next(track);
      return;
    }
    const ctx = new AudioContext({ sampleRate: 48000 });
    const sleep = wakeAudio(ctx);
    const source = ctx.createMediaStreamSource(new MediaStream([track]));
    const dest = ctx.createMediaStreamDestination();
    const out = dest.stream.getAudioTracks()[0];
    let node: AudioWorkletNode | null = null;
    let closed = false;
    let bypassed = false;
    let guard = 0;
    const bypass = () => {
      if (bypassed || closed) return;
      bypassed = true;
      clearInterval(guard);
      try {
        node?.disconnect();
      } catch {}
      source.connect(dest);
    };
    ctx.audioWorklet
      .addModule("/vendor/noise/noise-suppressor-worklet.esm.js")
      .then(() => {
        if (closed) return;
        node = new AudioWorkletNode(ctx, "NoiseSuppressorWorklet");
        source.connect(node).connect(dest);
        // Safety net for any browser: if the filter puts out nothing at all while the mic has sound for three
        // seconds in a row, send the microphone through untouched for the rest of the call.
        const inA = ctx.createAnalyser();
        const outA = ctx.createAnalyser();
        inA.fftSize = outA.fftSize = 1024;
        source.connect(inA);
        node.connect(outA);
        const bufIn = new Float32Array(inA.fftSize);
        const bufOut = new Float32Array(outA.fftSize);
        let stuck = 0;
        guard = window.setInterval(() => {
          if (ctx.state !== "running" || !track.enabled) return;
          stuck = filterLooksStuck(rms(inA, bufIn), peak(outA, bufOut)) ? stuck + 1 : 0;
          if (stuck >= 6) bypass();
        }, 500);
      })
      .catch(() => {
        // If the worklet can't load, pass the microphone through untouched rather than going silent.
        bypass();
      });
    out.enabled = track.enabled;
    subscriber.next(out);
    subscriber.add(() => {
      closed = true;
      clearInterval(guard);
      sleep();
      node?.port?.close();
      node?.disconnect();
      source.disconnect();
      dest.disconnect();
      ctx.close().catch(() => undefined);
    });
  });
}
