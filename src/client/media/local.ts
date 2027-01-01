// The browser's own microphone, camera and screen, shared by the join screen and the call.
import { getCamera, getMic, getScreenshare } from "partytracks/client";
import { BehaviorSubject, type Observable, combineLatest, map } from "rxjs";
import { pref, setPref } from "../api";
import { type BgChoice, PICTURES, brandAllowed, isBgChoice, loadCustom, loadPicture, roomBrand$ } from "./backgrounds";
import { backgroundEffect, setBackground } from "./blur";
import { mirror$ } from "./callPrefs";
import { noiseSuppression } from "./noise";

export type Local = ReturnType<typeof createLocal>;

interface Switchable {
  startBroadcasting(): void;
  stopBroadcasting(): void;
  toggleBroadcasting(): void;
  isSourceEnabled$: Observable<boolean>;
}

// Keeps what the person chose (want$) and saves it for next time. isBroadcasting$ is true only while
// frames flow, so it reads false while a device warms up, after leaving a call and when a device fails;
// saving that made the next meeting start muted with the camera off.
function remember(dev: Switchable, want$: BehaviorSubject<boolean>, key: string) {
  const { startBroadcasting, stopBroadcasting } = dev;
  const apply = (on: boolean) => (on ? startBroadcasting() : stopBroadcasting());
  const choose = (on: boolean) => {
    want$.next(on);
    setPref(key, on);
    setTabChoice(key, on);
    apply(on);
  };
  dev.startBroadcasting = () => choose(true);
  dev.stopBroadcasting = () => choose(false);
  dev.toggleBroadcasting = () => choose(!want$.value);
  // A device that fails or is unplugged switches itself off; follow it so the next click turns it back on.
  let enabled: boolean | null = null;
  dev.isSourceEnabled$.subscribe((on) => {
    if (enabled && !on) want$.next(false);
    enabled = on;
  });
  // Off without changing the saved choice: leaving the call, or the host muting you.
  return () => {
    want$.next(false);
    stopBroadcasting();
  };
}

// This tab's own mic and camera choice (sessionStorage: kept across reloads in this tab, not shared with new tabs).
function tabChoice(key: string): boolean | null {
  try {
    const v = sessionStorage.getItem(`rondo-${key}`);
    return v === null ? null : v === "true";
  } catch {
    return null;
  }
}
function setTabChoice(key: string, on: boolean) {
  try {
    sessionStorage.setItem(`rondo-${key}`, String(on));
  } catch {}
}

function createLocal() {
  // Every meeting starts with the mic and camera on (Yash, Jan 1); turn them off on the join screen if needed.
  // Within one tab the last choice holds (tabChoice), so a reload or a rejoin in the middle of a call never
  // switches on a mic or camera you had turned off.
  const micOnAtStart = tabChoice("micOn") ?? true;
  const camOnAtStart = tabChoice("camOn") ?? true;
  const mic = getMic({ broadcasting: micOnAtStart, retainIdleTrack: true });
  const camera = getCamera({
    broadcasting: camOnAtStart,
    activateSource: camOnAtStart,
    constraints: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } },
  });
  const screen = getScreenshare({ audio: true, video: { constraints: { frameRate: { ideal: 15, max: 30 } } } });

  const saved = pref<unknown>("bg", pref("blur", false) ? "blur" : "none");
  const bg$ = new BehaviorSubject<BgChoice>(isBgChoice(saved) ? saved : "none");
  const noise$ = new BehaviorSubject<boolean>(pref("noise", true));

  let fxOn = false;
  let forced = false;
  bg$.subscribe((next) => {
    if (!forced) setPref("bg", next);
    setBackground(next);
    const on = next !== "none";
    if (on && !fxOn) camera.addTransform(backgroundEffect);
    if (!on && fxOn) camera.removeTransform(backgroundEffect);
    fxOn = on;
    if (PICTURES.some((p) => p.id === next)) void loadPicture(next);
  });
  // Another company's background never shows: in a Studiko room a saved Nightingale background falls back to
  // blur (and the other way round), without changing the saved choice.
  roomBrand$.subscribe((brand) => {
    if (brandAllowed(bg$.value, brand)) return;
    forced = true;
    bg$.next("blur");
    forced = false;
  });
  // A saved picture decodes after start-up; until then the camera shows blurred.
  if (bg$.value === "custom") loadCustom().then((ok) => ok || bg$.next("blur"));
  let noiseOn = false;
  noise$.subscribe((on) => {
    setPref("noise", on);
    if (on && !noiseOn) mic.addTransform(noiseSuppression);
    if (!on && noiseOn) mic.removeTransform(noiseSuppression);
    noiseOn = on;
  });

  const micWant$ = new BehaviorSubject<boolean>(micOnAtStart);
  const camWant$ = new BehaviorSubject<boolean>(camOnAtStart);
  const muteMic = remember(mic, micWant$, "micOn");
  const stopCamera = remember(camera, camWant$, "camOn");

  // Leaving the call: camera and screen off, saved choices untouched.
  const release = () => {
    screen.stopBroadcasting();
    stopCamera();
  };

  // The call is over: let go of the microphone and camera completely. The mic is normally kept open between
  // uses (retainIdleTrack), so the browser still showed it in use after a call and note takers (Granola,
  // Minuet) kept recording. Saved choices stay as they were; rejoining reloads the page and starts fresh.
  const endCall = () => {
    release();
    muteMic();
    mic.disableSource();
    camera.disableSource();
  };

  // Joining swaps the preview for the call in one render: the preview lets go of the camera and mic
  // before the call picks them up, so the camera switched off and on (a black flash and a flicker of the
  // camera light). Holding them for a few seconds covers the handover.
  const holdForHandover = (ms = 4000) => {
    const subs = [mic.broadcastTrack$.subscribe(), camera.broadcastTrack$.subscribe()];
    setTimeout(() => {
      for (const s of subs) s.unsubscribe();
    }, ms);
  };

  // Your own view is mirrored like a mirror, except with a picture behind you: then it shows the way others
  // see it, so a company name or a sign in the picture reads the right way round.
  const selfMirror$ = combineLatest([mirror$, bg$]).pipe(map(([m, b]) => m && (b === "none" || b === "blur")));
  const selfMirror = () => mirror$.value && (bg$.value === "none" || bg$.value === "blur");

  return { mic, camera, screen, bg$, selfMirror$, selfMirror, noise$, micWant$, camWant$, muteMic, release, endCall, holdForHandover };
}

let local: Local | null = null;
export function getLocal(): Local {
  if (!local) local = createLocal();
  return local;
}
