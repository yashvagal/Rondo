// Noise suppression with RNNoise in an AudioWorklet (free, runs in the browser). The worklet build and
// this graph come from Cloudflare's open-source meeting demo, which adapted it from Jitsi Meet; both are
// Apache 2.0 and RNNoise itself is BSD-3-Clause (see PROVENANCE.md and THIRD_PARTY_NOTICES.md).
import { Observable } from "rxjs";
import { wakeAudio } from "./wake";

export function noiseSuppression(track: MediaStreamTrack): Observable<MediaStreamTrack> {
  return new Observable<MediaStreamTrack>((subscriber) => {
    const ctx = new AudioContext({ sampleRate: 48000 });
    const sleep = wakeAudio(ctx);
    const source = ctx.createMediaStreamSource(new MediaStream([track]));
    const dest = ctx.createMediaStreamDestination();
    const out = dest.stream.getAudioTracks()[0];
    let node: AudioWorkletNode | null = null;
    let closed = false;
    ctx.audioWorklet
      .addModule("/vendor/noise/noise-suppressor-worklet.esm.js")
      .then(() => {
        if (closed) return;
        node = new AudioWorkletNode(ctx, "NoiseSuppressorWorklet");
        source.connect(node).connect(dest);
      })
      .catch(() => {
        // If the worklet can't load, pass the microphone through untouched rather than going silent.
        if (!closed) source.connect(dest);
      });
    out.enabled = track.enabled;
    subscriber.next(out);
    subscriber.add(() => {
      closed = true;
      sleep();
      node?.port?.close();
      node?.disconnect();
      source.disconnect();
      dest.disconnect();
      ctx.close().catch(() => undefined);
    });
  });
}
