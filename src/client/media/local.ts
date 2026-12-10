// The browser's own microphone, camera and screen, shared by the join screen and the call.
import { getCamera, getMic, getScreenshare } from "partytracks/client";
import { BehaviorSubject } from "rxjs";
import { pref, setPref } from "../api";
import { backgroundBlur } from "./blur";
import { noiseSuppression } from "./noise";

export type Local = ReturnType<typeof createLocal>;

function createLocal() {
  const camOnAtStart = pref("camOn", true);
  const mic = getMic({ broadcasting: pref("micOn", true), retainIdleTrack: true });
  const camera = getCamera({
    broadcasting: camOnAtStart,
    activateSource: camOnAtStart,
    constraints: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } },
  });
  const screen = getScreenshare({ audio: true, video: { constraints: { frameRate: { ideal: 15, max: 30 } } } });

  const blur$ = new BehaviorSubject<boolean>(pref("blur", false));
  const noise$ = new BehaviorSubject<boolean>(pref("noise", true));

  let blurOn = false;
  blur$.subscribe((on) => {
    setPref("blur", on);
    if (on && !blurOn) camera.addTransform(backgroundBlur);
    if (!on && blurOn) camera.removeTransform(backgroundBlur);
    blurOn = on;
  });
  let noiseOn = false;
  noise$.subscribe((on) => {
    setPref("noise", on);
    if (on && !noiseOn) mic.addTransform(noiseSuppression);
    if (!on && noiseOn) mic.removeTransform(noiseSuppression);
    noiseOn = on;
  });
  mic.isBroadcasting$.subscribe((on) => setPref("micOn", on));
  camera.isBroadcasting$.subscribe((on) => setPref("camOn", on));

  // What the person asked for, as opposed to isBroadcasting$ (true only once frames flow). The join screen
  // uses it to say "Starting camera..." instead of "Camera is off" while the camera warms up.
  const camWant$ = new BehaviorSubject<boolean>(camOnAtStart);
  const { startBroadcasting, stopBroadcasting, toggleBroadcasting } = camera;
  camera.startBroadcasting = () => (camWant$.next(true), startBroadcasting());
  camera.stopBroadcasting = () => (camWant$.next(false), stopBroadcasting());
  camera.toggleBroadcasting = () => (camWant$.next(!camWant$.value), toggleBroadcasting());

  return { mic, camera, screen, blur$, noise$, camWant$ };
}

let local: Local | null = null;
export function getLocal(): Local {
  if (!local) local = createLocal();
  return local;
}
