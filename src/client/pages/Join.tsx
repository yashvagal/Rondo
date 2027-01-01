import { Mic, MicOff, Video, VideoOff } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import type { BehaviorSubject, Observable } from "rxjs";
import { ApiError, type Seat, api, loadSeat, pref, saveSeat, setPref } from "../api";
import { Brand } from "../components/Brand";
import { Picker } from "../components/Picker";
import { ThemeToggle } from "../components/ThemeToggle";
import { VideoEl } from "../components/Tile";
import { type Brand as RoomBrand, roomBrand$ } from "../media/backgrounds";
import { getLocal } from "../media/local";
import { useSpeakers } from "../media/speaker";
import { BackgroundPicker } from "./Backgrounds";
import { Call } from "./Call";

export function useObs<T>(obs$: Observable<T>, initial: T): T {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    const s = obs$.subscribe(setV);
    return () => s.unsubscribe();
  }, [obs$]);
  return v;
}

// What a mic or camera button shows: the person's choice (`want`), not whether frames flow yet. A slow camera
// used to read "Turn camera on" while it was starting, so a click to turn it on switched it off instead.
// `stalled` turns true when the device was wanted but hasn't started within 10 seconds (another app or tab is
// holding it, or the browser is stuck), so the page can say so instead of "Starting camera..." forever.
export function useDevice(dev: { isBroadcasting$: Observable<boolean> }, want$: BehaviorSubject<boolean>) {
  const live = useObs(dev.isBroadcasting$, false);
  const want = useObs(want$, want$.value);
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    setStalled(false);
    if (!want || live) return;
    const t = setTimeout(() => setStalled(true), 10_000);
    return () => clearTimeout(t);
  }, [want, live]);
  return { on: want, live, stalled };
}

export const stallText = (cam: boolean, mic: boolean, joining = true) => {
  const them = cam && mic ? "them" : "it";
  const what = cam && mic ? "camera and microphone haven't" : cam ? "camera hasn't" : "microphone hasn't";
  return `Your ${what} started. Another app or browser tab may be using ${them}: close it, or reload this page.${joining ? ` You can still join without ${them}.` : ""}`;
};

export function Switch({ id, checked, onChange, label }: { id: string; checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="switch" htmlFor={id}>
      <input id={id} type="checkbox" role="switch" checked={checked} aria-checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      <span />
    </label>
  );
}

// Device names often repeat the same words ("Default - MacBook Pro Microphone (Built-in)"); keep them short.
const deviceLabel = (d: MediaDeviceInfo, i: number, fallback: string) => (d.label || `${fallback} ${i + 1}`).replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, "");

export function DeviceSelect({ kind, always }: { kind: "mic" | "camera"; always?: boolean }) {
  const local = getLocal();
  const dev = kind === "mic" ? local.mic : local.camera;
  const devices = useObs(dev.devices$, [] as MediaDeviceInfo[]);
  const active = useObs(dev.activeDevice$, null as MediaDeviceInfo | null);
  const name = kind === "mic" ? "Microphone" : "Camera";
  if (devices.length < (always ? 1 : 2)) return null;
  return (
    <Picker
      label={name}
      value={active?.deviceId ?? ""}
      options={devices.map((d, i) => ({ id: d.deviceId, label: deviceLabel(d, i, name) }))}
      onChange={(id) => {
        const d = devices.find((x) => x.deviceId === id);
        if (d) dev.setPreferredDevice(d);
      }}
    />
  );
}

export function SpeakerSelect() {
  const { list, value, set } = useSpeakers();
  if (list.length < 2) return null;
  const options = list.map((d, i) => ({ id: d.deviceId === "default" ? "" : d.deviceId, label: deviceLabel(d, i, "Speaker") }));
  return <Picker label="Speaker" value={value} options={options} onChange={set} />;
}

export function NoiseToggle() {
  const local = getLocal();
  const noise = useObs(local.noise$, local.noise$.value);
  return (
    <div className="toggle-row join-noise">
      <div>
        <div style={{ fontWeight: 600 }}>Reduce background noise</div>
        <div className="small muted">Keyboards, fans, traffic</div>
      </div>
      <Switch id="t-noise" checked={noise} onChange={(v) => local.noise$.next(v)} label="Reduce background noise" />
    </div>
  );
}

// Also shown in the waiting room: watching the camera and mic keeps them running while a guest waits, so being
// let in doesn't restart them cold (a slow camera restart left guests with no video or sound until they rejoined).
export function Preview() {
  const local = getLocal();
  const cam = useDevice(local.camera, local.camWant$);
  const mic = useDevice(local.mic, local.micWant$);
  const camOn = cam.live;
  const camTrack = useObs(local.camera.broadcastTrack$, null as MediaStreamTrack | null);
  // Watching the mic here makes its on/off state real before joining. Without it the button showed "off"
  // while Rondo still meant to start the mic, and joining turned it on.
  useObs(local.mic.broadcastTrack$, null as MediaStreamTrack | null);
  const camError = useObs(local.camera.error$, null as Error | null);
  const micError = useObs(local.mic.error$, null as Error | null);
  const mirror = useObs(local.selfMirror$, local.selfMirror());
  const blocked = (e: Error | null) => !!e && /NotAllowed|Permission/i.test(e.name + e.message);
  return (
    <div className="join-preview">
      <div className="preview">
        {camOn && camTrack ? <VideoEl track={camTrack} mirror={mirror} /> : null}
        {!camOn && (
          <div className="preview-off">
            <span>{cam.on ? "Starting camera..." : "Camera is off"}</span>
          </div>
        )}
        <div className="preview-bar">
          <button type="button" className={`ctl ${mic.on ? "" : "off"}`} onClick={() => local.mic.toggleBroadcasting()} aria-pressed={mic.on} aria-label={mic.on ? "Turn microphone off" : "Turn microphone on"}>
            {mic.on ? <Mic className="icon" /> : <MicOff className="icon" />}
          </button>
          <button type="button"
            className={`ctl ${cam.on ? "" : "off"}`}
            onClick={() => local.camera.toggleBroadcasting()}
            aria-pressed={cam.on}
            aria-label={cam.on ? "Turn camera off" : "Turn camera on"}
          >
            {cam.on ? <Video className="icon" /> : <VideoOff className="icon" />}
          </button>
        </div>
      </div>
      {(blocked(camError) || blocked(micError)) && (
        <p className="banner" role="alert" style={{ marginTop: 12 }}>
          Your browser is blocking the {blocked(camError) && blocked(micError) ? "camera and microphone" : blocked(camError) ? "camera" : "microphone"}. Allow it in the address bar, then reload. You can still join without it.
        </p>
      )}
      {!blocked(camError) && !blocked(micError) && (cam.stalled || mic.stalled) && (
        <p className="banner" role="status" style={{ marginTop: 12 }}>
          {stallText(cam.stalled, mic.stalled)}
        </p>
      )}
    </div>
  );
}

export function Join({ code, asHost }: { code: string; asHost: boolean }) {
  const [seat, setSeat] = useState<Seat | null>(() => {
    const s = loadSeat(code);
    return s && s.host === asHost ? s : null;
  });
  const [title, setTitle] = useState<string>("");
  const [missing, setMissing] = useState("");
  const [name, setName] = useState<string>(() => pref("name", ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const local = useMemo(() => getLocal(), []);

  useEffect(() => {
    if (seat) return;
    if (asHost) return;
    api<{ title: string; host?: boolean }>(`/api/guest/rooms/${code}`)
      .then((r) => {
        // Already signed in as a host who may run this meeting: go straight to the host page.
        if (r.host) location.replace(`/h/${code}`);
        else setTitle(r.title);
      })
      .catch((e) => setMissing(e instanceof ApiError ? e.message : "This meeting couldn't be found."));
  }, [code, asHost, seat]);

  useEffect(() => {
    document.title = title ? `${title} · Rondo` : "Rondo";
  }, [title]);

  // Which company background this room may use: the same one for hosts and guests.
  useEffect(() => {
    let live = true;
    api<{ brand: RoomBrand }>(asHost ? `/api/host/rooms/${code}/brand` : `/api/guest/rooms/${code}`)
      .then((r) => live && roomBrand$.next(r.brand === "nightingale" ? "nightingale" : "studiko"))
      .catch(() => live && roomBrand$.next(null));
    return () => {
      live = false;
    };
  }, [code, asHost]);

  // Hosts see the guest link (/r/) in the address bar, so a link copied from the browser works for anyone.
  // The host page (/h/) sits behind the Cloudflare sign-in. A host who reloads /r/ is sent back to /h/ above.
  useEffect(() => {
    if (asHost && location.pathname !== `/r/${code}`) history.replaceState(history.state, "", `/r/${code}${location.search}${location.hash}`);
  }, [asHost, code]);

  if (seat) return <Call seat={seat} onLeave={() => setSeat(null)} local={local} />;

  if (missing) {
    return (
      <main className="center-note">
        <div>
          <Brand />
          <h1>{missing}</h1>
          <p className="muted">Check the link with whoever sent it.</p>
        </div>
      </main>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    setBusy(true);
    setError("");
    setPref("name", n);
    try {
      const r = asHost
        ? await api<{ token: string; pid: string; name: string; title: string }>(`/api/host/rooms/${code}/token`, { method: "POST", json: { name: n } })
        : await api<{ token: string; pid: string; name: string; title: string }>(`/api/guest/rooms/${code}/knock`, { method: "POST", json: { name: n } });
      const s: Seat = { code, token: r.token, pid: r.pid, name: r.name, host: asHost, title: r.title };
      saveSeat(s);
      local.holdForHandover();
      setSeat(s);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && asHost) setError("Your host sign-in expired. Reload the page to sign in again.");
      else setError(err instanceof ApiError ? err.message : "Couldn't join. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="join">
      <header className="join-top">
        <Brand href={asHost ? "/" : undefined} />
        <ThemeToggle />
      </header>
      <main className="join-main">
        <div className="join-left">
          <Preview />
          <div className="join-devices">
            <DeviceSelect kind="mic" />
            <SpeakerSelect />
            <DeviceSelect kind="camera" />
          </div>
          <NoiseToggle />
        </div>
        <div className="join-card">
          <h1>{asHost ? "Ready when you are" : title || "Rondo meeting"}</h1>
          <p className="muted join-sub">
            {asHost ? "You're the host. Guests wait in the lobby until you let them in." : "You're invited. Add your name and the host lets you in. No account needed."}
          </p>
          <form onSubmit={submit}>
            <div className="field">
              <label htmlFor="name">Your name</label>
              <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="name" required placeholder="How you'll appear" />
            </div>
            <div className="join-bg">
              <div className="join-bg-title">Background</div>
              <BackgroundPicker local={local} />
            </div>
            {error && (
              <p className="banner banner-stop" role="alert" style={{ margin: 0 }}>
                {error}
              </p>
            )}
            <button className="btn btn-primary" type="submit" disabled={busy || !name.trim()}>
              {busy ? "Joining..." : asHost ? "Join as host" : "Ask to join"}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
