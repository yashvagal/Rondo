import { PartyTracks } from "partytracks/client";
import { useEffect, useRef, useState } from "react";
import { combineLatest, filter, of, startWith, switchMap, take, timer as after } from "rxjs";
import type { Local } from "../media/local";
import { SelfRecorder } from "../media/recorder";
import { type Quality, bytesReceived, linkTotals, mediaDiag$, rateLink } from "../media/stats";
import { wakeAudio } from "../media/wake";
import type { TrackMeta } from "./types";

// Video goes up in three layers so each viewer pulls only the size it shows (small tiles take the
// smallest one). Uploading is free on Realtime; what people pull is what counts toward the cap.
const CAMERA_LAYERS: RTCRtpEncodingParameters[] = [
  { rid: "h", maxBitrate: 850_000, maxFramerate: 24 },
  { rid: "m", maxBitrate: 300_000, maxFramerate: 24, scaleResolutionDownBy: 2 },
  { rid: "l", maxBitrate: 110_000, maxFramerate: 15, scaleResolutionDownBy: 4 },
];

export interface CallState {
  partyTracks: PartyTracks | null;
  connection: RTCPeerConnectionState | "idle";
  error: string;
  quality: Quality | null; // our own link to Cloudflare, rated every 5 seconds
}

export function useCall(opts: {
  mediaToken: string | null;
  active: boolean;
  local: Local;
  send: (m: Record<string, unknown>) => void;
  rec: { id: string; recToken: string } | null;
  onNotice: (text: string) => void;
}): CallState {
  const { mediaToken, active, local, send, rec, onNotice } = opts;
  const [partyTracks, setPartyTracks] = useState<PartyTracks | null>(null);
  const [connection, setConnection] = useState<CallState["connection"]>("idle");
  const [quality, setQuality] = useState<Quality | null>(null);
  const [error, setError] = useState("");
  const [generation, setGeneration] = useState(0);
  const sendRef = useRef(send);
  sendRef.current = send;
  // The room hands out a fresh token on every reconnect. Keying the session on the token itself tore
  // down and rebuilt the whole media connection each time, so video dropped for everyone; tokens last
  // 12 hours, so the first one carries the call.
  const tokenRef = useRef(mediaToken);
  if (!tokenRef.current) tokenRef.current = mediaToken;
  const hasToken = !!mediaToken;

  // One PartyTracks session per call, created once we're let in.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `generation` is the reconnect button: bumping it must rebuild the session
  useEffect(() => {
    const mediaToken = tokenRef.current;
    if (!hasToken || !mediaToken || !active) return;
    let cancelled = false;
    let pt: PartyTracks | null = null;
    const subs: { unsubscribe(): void }[] = [];
    (async () => {
      let iceServers: RTCIceServer[] | undefined;
      try {
        const res = await fetch("/pt/generate-ice-servers", { headers: { "X-Rondo-Token": mediaToken } });
        if (res.status === 503) {
          setError("Meetings are paused for the rest of the month (free video limit).");
          return;
        }
        if (res.ok) iceServers = ((await res.json()) as { iceServers: RTCIceServer[] }).iceServers;
      } catch {}
      if (cancelled) return;
      pt = new PartyTracks({ prefix: "/pt", headers: new Headers({ "X-Rondo-Token": mediaToken }), iceServers });
      setPartyTracks(pt);
      // A Realtime session that isn't connected soon after it is made is closed by Cloudflare, and every
      // later request on it fails (410). partytracks keeps retrying the dead session, so the call stayed
      // blank both ways (seen Dec 18 when the laptop's camera was slow to start). If the connection isn't
      // up for 20 seconds, start over with a fresh session.
      let downSince = Date.now();
      subs.push(
        pt.peerConnectionState$.subscribe((s) => {
          setConnection(s === "new" || s === "failed" ? "connecting" : s);
          if (s === "connected") downSince = 0;
          else if (!downSince) downSince = Date.now();
        }),
      );
      const watchdog = window.setInterval(() => {
        if (downSince && Date.now() - downSince > 20_000) setGeneration((g) => g + 1);
      }, 5_000);
      subs.push({ unsubscribe: () => clearInterval(watchdog) });

      // What the last announcement held, for the unsent-track check below.
      const sent = { mic: false, cam: false, micOn: false, camOn: false };
      const mic$ = pt.push(local.mic.broadcastTrack$);
      const cam$ = pt.push(local.camera.broadcastTrack$, { sendEncodings$: of(CAMERA_LAYERS) });
      const screen$ = local.screen.video.isBroadcasting$.pipe(switchMap((on) => (on ? pt!.push(local.screen.video.broadcastTrack$) : of(null))));
      const screenAudio$ = local.screen.audio.isBroadcasting$.pipe(switchMap((on) => (on ? pt!.push(local.screen.audio.broadcastTrack$) : of(null))));
      subs.push(
        // Tell the room about our tracks only once our own connection to Cloudflare is up. Announced earlier,
        // others pulled a new person's video and sound before it could flow, and those pulls could stay silent
        // until the person rejoined (Dec 29).
        // Each track is announced as soon as it is ready (startWith null): a mic that never started sending
        // used to hold back the camera too, so a new person's video never reached anyone (seen Jan 1 with a
        // phone whose camera showed locally while everyone else saw "camera off").
        combineLatest([
          mic$.pipe(startWith(null)),
          cam$.pipe(startWith(null)),
          screen$,
          screenAudio$,
          local.mic.isBroadcasting$,
          local.camera.isBroadcasting$,
          pt.peerConnectionState$.pipe(
            filter((s) => s === "connected"),
            take(1),
          ),
        ]).subscribe(([mic, cam, screen, screenAudio, micOn, camOn]) => {
          const tracks: Record<string, TrackMeta> = {};
          const put = (k: string, m: { sessionId?: string; trackName?: string } | null) => {
            if (m?.sessionId && m.trackName) tracks[k] = { sessionId: m.sessionId, trackName: m.trackName, location: "remote" };
          };
          put("mic", mic);
          put("cam", cam);
          put("screen", screen);
          put("screenAudio", screenAudio);
          sendRef.current({ t: "tracks", tracks, mic: micOn, cam: camOn });
          Object.assign(sent, { mic: !!tracks.mic, cam: !!tracks.cam, micOn, camOn });
        }),
      );

      // A mic or camera that is on but whose track still isn't going out 15 seconds after the connection is up:
      // report it (no names) so the room's logs show it, since nobody else can see or hear that person.
      subs.push(
        pt.peerConnectionState$
          .pipe(
            filter((s) => s === "connected"),
            take(1),
            switchMap(() => after(15_000)),
          )
          .subscribe(() => {
            if (sent.micOn && !sent.mic) mediaDiag$.next({ what: "unsent", kind: "audio" });
            if (sent.camOn && !sent.cam) mediaDiag$.next({ what: "unsent", kind: "video" });
          }),
      );

      // Usage report every 30 seconds: bytes received since the last report.
      let currentPc: RTCPeerConnection | null = null;
      let lastPc: RTCPeerConnection | null = null;
      let last = 0;
      subs.push(
        pt.peerConnection$.subscribe((pc) => {
          currentPc = pc;
        }),
      );
      const timer = window.setInterval(async () => {
        const pc = currentPc;
        if (!pc) return;
        try {
          const total = await bytesReceived(pc);
          if (pc !== lastPc) {
            lastPc = pc;
            last = 0;
          }
          const delta = total - last;
          last = total;
          if (delta > 0) sendRef.current({ t: "stats", rx: delta });
        } catch {}
      }, 30_000);
      subs.push({ unsubscribe: () => clearInterval(timer) });

      // Connection quality for the signal icon, every 5 seconds from the same connection's stats.
      let prev: { pc: RTCPeerConnection; lost: number; received: number } | null = null;
      const q = window.setInterval(async () => {
        const pc = currentPc;
        if (!pc) return;
        try {
          const t = await linkTotals(pc);
          const base = prev && prev.pc === pc ? prev : { lost: t.lost, received: t.received };
          prev = { pc, lost: t.lost, received: t.received };
          setQuality(rateLink({ rttMs: t.rttMs, lost: t.lost - base.lost, received: t.received - base.received }));
        } catch {}
      }, 5_000);
      subs.push({ unsubscribe: () => clearInterval(q) });
    })();
    return () => {
      cancelled = true;
      for (const s of subs) s.unsubscribe();
      setPartyTracks(null);
      setConnection("idle");
    };
  }, [hasToken, active, local, generation]);

  // Recording: record our own microphone while the host has recording on. A Web Audio bridge keeps
  // one steady track for the recorder even when the mic is muted or switched.
  useEffect(() => {
    if (!rec || !active) return;
    const ctx = new AudioContext();
    const sleep = wakeAudio(ctx);
    const dest = ctx.createMediaStreamDestination();
    let source: MediaStreamAudioSourceNode | null = null;
    const sub = local.mic.broadcastTrack$.subscribe((track) => {
      source?.disconnect();
      try {
        source = ctx.createMediaStreamSource(new MediaStream([track]));
        source.connect(dest);
      } catch {
        source = null;
      }
    });
    const recorder = new SelfRecorder(rec.id, rec.recToken, onNotice);
    recorder.start(dest.stream.getAudioTracks()[0]);
    return () => {
      recorder.stop();
      sub.unsubscribe();
      sleep();
      setTimeout(() => ctx.close().catch(() => undefined), 1500);
    };
  }, [rec, active, local, onNotice]);

  return { partyTracks, connection, error, quality };
}
