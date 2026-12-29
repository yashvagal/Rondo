import { Hand, MicOff, Pin, PinOff } from "lucide-react";
import type { PartyTracks } from "partytracks/client";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { BehaviorSubject, of } from "rxjs";
import { avatarColor, initials } from "../api";
import type { TrackMeta } from "../room/types";
import { MAX_REPULLS, REPULL_AFTER_MS, mediaDiag$, receivesNothing } from "../media/stats";
import { useSpeaking } from "./useAudioLevel";

export type Rid = "h" | "m" | "l";

export function usePulledVideo(pt: PartyTracks | null, meta: TrackMeta | undefined, rid: Rid, simulcast: boolean) {
  const [track, setTrack] = useState<MediaStreamTrack | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: made once; later changes of `rid` are pushed into it by the effect below
  const rid$ = useMemo(() => new BehaviorSubject<string | undefined>(rid), []);
  useEffect(() => {
    if (rid$.value !== rid) rid$.next(rid);
  }, [rid, rid$]);
  const key = meta ? `${meta.sessionId}/${meta.trackName}` : "";
  // A pull that stays silent is made again (stats.ts, receivesNothing): `attempt` re-runs the effect below.
  const [attempt, setAttempt] = useState(0);
  const tries = useRef(new Map<string, number>());
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on `key` (session/track name) so a new meta object for the same track doesn't re-pull; `rid$` never changes; `attempt` is the re-pull
  useEffect(() => {
    if (!pt || !meta) {
      setTrack(null);
      return;
    }
    let pc: RTCPeerConnection | null = null;
    let timer = 0;
    const pcSub = pt.peerConnection$.subscribe((x) => {
      pc = x;
    });
    const sub = pt.pull(of({ sessionId: meta.sessionId, trackName: meta.trackName, location: "remote" as const }), simulcast ? { simulcast: { preferredRid$: rid$ } } : undefined).subscribe((t) => {
      setTrack(t);
      clearTimeout(timer);
      timer = window.setTimeout(async () => {
        const n = tries.current.get(key) ?? 0;
        if (n >= MAX_REPULLS || !(await receivesNothing(pc, t))) return;
        tries.current.set(key, n + 1);
        mediaDiag$.next({ what: "repull", kind: simulcast ? "video" : "screen" });
        setAttempt((a) => a + 1);
      }, REPULL_AFTER_MS);
    });
    return () => {
      clearTimeout(timer);
      pcSub.unsubscribe();
      sub.unsubscribe();
      setTrack(null);
    };
  }, [pt, key, simulcast, attempt]);
  return track;
}

// Video already pulled for the stage, keyed "person:<pid>" or "screen:<pid>". The picture-in-picture
// window shows these instead of pulling the same video a second time.
export const stageVideo$ = new BehaviorSubject<Record<string, MediaStreamTrack>>({});

export function useStageVideo(key: string, track: MediaStreamTrack | null) {
  useEffect(() => {
    if (!track) return;
    stageVideo$.next({ ...stageVideo$.value, [key]: track });
    return () => {
      const { [key]: current, ...rest } = stageVideo$.value;
      if (current === track) stageVideo$.next(rest);
    };
  }, [key, track]);
}

export function VideoEl({ track, mirror, contain }: { track: MediaStreamTrack | null; mirror?: boolean; contain?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    v.srcObject = track ? new MediaStream([track]) : null;
    if (track) v.play().catch(() => undefined);
  }, [track]);
  return <video ref={ref} autoPlay playsInline muted className={`${mirror ? "mirror" : ""} ${contain ? "contain" : ""}`} />;
}

export function Avatar({ name, seed }: { name: string; seed: string }) {
  return (
    <div className="avatar" style={{ background: avatarColor(seed) }} aria-hidden="true">
      {initials(name)}
    </div>
  );
}

export function Tile(props: {
  name: string;
  pid: string;
  video: MediaStreamTrack | null;
  showVideo: boolean;
  audio: MediaStreamTrack | null;
  micOn: boolean;
  hand: boolean;
  mirror?: boolean;
  screen?: boolean;
  pinned?: boolean;
  onPin?: () => void;
  menu?: ReactNode;
  you?: boolean;
  fill?: boolean;
}) {
  const speaking = useSpeaking(props.audio, props.micOn && !props.screen);
  const label = props.screen ? (props.you ? "Your screen" : `${props.name}'s screen`) : `${props.name}${props.you ? " (you)" : ""}`;
  return (
    <div className={`tile ${speaking ? "speaking" : ""} ${props.you ? "you" : ""} ${props.screen ? "screen" : ""} ${props.fill ? "fill" : ""}`} aria-label={label}>
      {props.showVideo && props.video ? (
        <VideoEl track={props.video} mirror={props.mirror} contain={props.screen} />
      ) : (
        <div className="tile-avatar">
          <Avatar name={props.name} seed={props.pid} />
        </div>
      )}
      <div className="tile-badges">
        {props.hand && (
          <span className="badge badge-hand" title="Hand raised">
            <Hand size={16} aria-label="Hand raised" />
          </span>
        )}
        {!props.micOn && !props.screen && (
          <span className="badge" title="Muted">
            <MicOff size={15} aria-label="Muted" />
          </span>
        )}
      </div>
      {(props.onPin || props.menu) && (
        <div className="tile-menu">
          {props.onPin && (
            <button type="button" className="icon-btn" style={{ background: "var(--overlay)", color: "var(--tile-text)" }} onClick={props.onPin} aria-label={props.pinned ? "Unpin" : "Pin to the stage"} title={props.pinned ? "Unpin" : "Pin"}>
              {props.pinned ? <PinOff className="icon" /> : <Pin className="icon" />}
            </button>
          )}
          {props.menu}
        </div>
      )}
      <span className="tile-name">{label}</span>
    </div>
  );
}
