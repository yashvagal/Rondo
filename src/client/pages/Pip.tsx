// Picture-in-picture: a small always-on-top window with the speaker, your own view, captions and the main
// buttons. Chrome and Edge get the full mini call (Document Picture-in-Picture); other browsers float the
// main video only.
import { Hand, Mic, MicOff, MonitorUp, PhoneOff, Video, VideoOff } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Avatar, VideoEl, stageVideo$ } from "../components/Tile";
import type { Local } from "../media/local";
import type { StageItem } from "../room/layout";
import type { CaptionLine, PersonView } from "../room/types";
import { useDevice, useObs } from "./Join";

interface DocPip {
  requestWindow(opts: { width: number; height: number }): Promise<Window>;
  window: Window | null;
}
const docPip = (): DocPip | undefined => (window as unknown as { documentPictureInPicture?: DocPip }).documentPictureInPicture;

export const pipSupported = () => typeof window !== "undefined" && (!!docPip() || !!document.pictureInPictureEnabled);

// The new window starts blank: copy the app's styles and theme into it.
function copyStyles(doc: Document) {
  const theme = document.documentElement.getAttribute("data-theme");
  if (theme) doc.documentElement.setAttribute("data-theme", theme);
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const style = doc.createElement("style");
      style.textContent = Array.from(sheet.cssRules)
        .map((r) => r.cssText)
        .join("\n");
      doc.head.append(style);
    } catch {
      // Cross-origin sheets (the web fonts) can't be read; link them instead.
      if (!sheet.href) continue;
      const link = doc.createElement("link");
      link.rel = "stylesheet";
      link.href = sheet.href;
      doc.head.append(link);
    }
  }
  doc.title = "Rondo";
  doc.body.classList.add("pip-body");
}

// The video most worth floating when only the plain video picture-in-picture is available.
function stageVideoEl(): HTMLVideoElement | null {
  const playing = (v: HTMLVideoElement | null) => (v?.srcObject && v.readyState >= 2 ? v : null);
  return playing(document.querySelector(".stage .is-main video")) ?? playing(document.querySelector(".stage .tile:not(.you) video")) ?? playing(document.querySelector(".stage video"));
}

// `live` is false once the call is over: the window closes and Chrome stops opening it on a tab switch.
export function usePip(onNotice: (text: string) => void, live = true) {
  const [win, setWin] = useState<Window | null>(null);

  const open = useCallback(async () => {
    const dp = docPip();
    try {
      if (dp) {
        if (dp.window) return;
        const w = await dp.requestWindow({ width: 380, height: 300 });
        copyStyles(w.document);
        w.addEventListener("pagehide", () => setWin(null), { once: true });
        setWin(w);
        return;
      }
      if (document.pictureInPictureElement) return void (await document.exitPictureInPicture());
      const v = stageVideoEl();
      if (!v) return onNotice("Picture-in-picture needs a video on the stage. Turn a camera on or share a screen first.");
      await v.requestPictureInPicture();
    } catch {
      onNotice("This browser didn't open picture-in-picture. Try again from the More menu.");
    }
  }, [onNotice]);

  const close = useCallback(() => {
    setWin((w) => (w?.close(), null));
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => undefined);
  }, []);

  // Chrome can open it by itself when you switch to another tab during a call.
  useEffect(() => {
    if (!live) return close();
    if (!docPip() || !("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler("enterpictureinpicture" as MediaSessionAction, () => void open());
    } catch {
      return;
    }
    return () => {
      try {
        navigator.mediaSession.setActionHandler("enterpictureinpicture" as MediaSessionAction, null);
      } catch {}
    };
  }, [open, live, close]);

  useEffect(() => () => win?.close(), [win]);
  return { win, open, close };
}

export function PipView(props: {
  main: StageItem | null;
  people: PersonView[];
  selfPid: string;
  local: Local;
  captions: CaptionLine[];
  handUp: boolean;
  onHand: () => void;
  onLeave: () => void;
  // Hosts choose here, in the mini window: the main window's menu can't be seen while you're elsewhere.
  onEndAll?: () => void;
  // Present from the mini window too; left out when this person may not share or the browser can't.
  share?: { sharing: boolean; sharer?: string; onToggle: () => void };
}) {
  const { local } = props;
  const videos = useObs(stageVideo$, stageVideo$.value);
  const micOn = useDevice(local.mic, local.micWant$).on;
  const camDev = useDevice(local.camera, local.camWant$);
  const camOn = camDev.on;
  const selfCam = useObs(local.camera.broadcastTrack$, null as MediaStreamTrack | null);
  const mirror = useObs(local.selfMirror$, local.selfMirror());
  const mainPerson = props.main ? props.people.find((p) => p.pid === props.main!.pid) : undefined;
  const mainVideo = props.main ? videos[`${props.main.kind}:${props.main.pid}`] : undefined;
  const showMain = props.main?.kind === "screen" || !!mainPerson?.cam;
  const self = props.people.find((p) => p.pid === props.selfPid);
  const caption = props.captions[props.captions.length - 1];
  const mainIsSelf = props.main?.kind === "person" && props.main.pid === props.selfPid;
  const [leaving, setLeaving] = useState(false);
  if (leaving) {
    return (
      <div className="pip pip-leave">
        <p className="pip-leave-q">Leave the call?</p>
        <div className="pip-leave-actions">
          <button type="button" className="btn btn-sm" onClick={props.onLeave}>
            Leave, others stay
          </button>
          <button type="button" className="btn btn-sm btn-danger" onClick={props.onEndAll}>
            End for everyone
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setLeaving(false)}>
            Cancel
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="pip">
      <div className="pip-stage">
        {mainPerson && !mainIsSelf ? (
          <div className="tile fill">
            {showMain && mainVideo ? <VideoEl track={mainVideo} contain={props.main?.kind === "screen"} /> : <div className="tile-avatar"><Avatar name={mainPerson.name} seed={mainPerson.pid} /></div>}
            <span className="tile-name">{props.main?.kind === "screen" ? (mainPerson.pid === props.selfPid ? "Your screen" : `${mainPerson.name}'s screen`) : mainPerson.name}</span>
          </div>
        ) : (
          <div className="pip-alone small">You're the only one here</div>
        )}
        {self && (
          <div className="pip-self tile">
            {camDev.live && selfCam ? <VideoEl track={selfCam} mirror={mirror} /> : <div className="tile-avatar"><Avatar name={self.name} seed={self.pid} /></div>}
          </div>
        )}
        {caption && (
          <div className="pip-caption">
            <b>{caption.name}</b> {caption.text}
          </div>
        )}
      </div>
      <div className="pip-bar">
        <button type="button" className={`ctl ${micOn ? "" : "off"}`} onClick={() => local.mic.toggleBroadcasting()} aria-label={micOn ? "Mute microphone" : "Unmute microphone"} aria-pressed={!micOn}>
          {micOn ? <Mic className="icon" /> : <MicOff className="icon" />}
        </button>
        <button type="button" className={`ctl ${camOn ? "" : "off"}`} onClick={() => local.camera.toggleBroadcasting()} aria-label={camOn ? "Turn camera off" : "Turn camera on"} aria-pressed={!camOn}>
          {camOn ? <Video className="icon" /> : <VideoOff className="icon" />}
        </button>
        <button type="button" className={`ctl ${props.handUp ? "on" : ""}`} onClick={props.onHand} aria-label={props.handUp ? "Lower your hand" : "Raise your hand"} aria-pressed={props.handUp}>
          <Hand className="icon" />
        </button>
        {props.share && (
          <button
            type="button"
            className={`ctl ${props.share.sharing ? "on" : ""}`}
            onClick={props.share.onToggle}
            aria-label={props.share.sharing ? "Stop presenting" : props.share.sharer ? `Present instead of ${props.share.sharer}` : "Present your screen"}
            title={props.share.sharing ? "Stop presenting" : props.share.sharer ? `Present instead of ${props.share.sharer}` : "Present your screen"}
            aria-pressed={props.share.sharing}
          >
            <MonitorUp className="icon" />
          </button>
        )}
        <button type="button" className="ctl leave" onClick={() => (props.onEndAll ? setLeaving(true) : props.onLeave())} aria-label="Leave the call">
          <PhoneOff className="icon" />
        </button>
      </div>
    </div>
  );
}
