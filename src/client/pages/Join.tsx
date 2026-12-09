import { Mic, MicOff, Video, VideoOff } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import type { Observable } from "rxjs";
import { ApiError, type Seat, api, loadSeat, pref, saveSeat, setPref } from "../api";
import { Brand } from "../components/Brand";
import { ThemeToggle } from "../components/ThemeToggle";
import { VideoEl } from "../components/Tile";
import { blurSupported } from "../media/blur";
import { getLocal } from "../media/local";
import { Call } from "./Call";

export function useObs<T>(obs$: Observable<T>, initial: T): T {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    const s = obs$.subscribe(setV);
    return () => s.unsubscribe();
  }, [obs$]);
  return v;
}

function Switch({ id, checked, onChange, label }: { id: string; checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="switch" htmlFor={id}>
      <input id={id} type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      <span />
    </label>
  );
}

export function DeviceSelect({ kind }: { kind: "mic" | "camera" }) {
  const local = getLocal();
  const dev = kind === "mic" ? local.mic : local.camera;
  const devices = useObs(dev.devices$, [] as MediaDeviceInfo[]);
  const active = useObs(dev.activeDevice$, null as MediaDeviceInfo | null);
  const id = `dev-${kind}`;
  if (devices.length < 2) return null;
  return (
    <div className="field">
      <label htmlFor={id}>{kind === "mic" ? "Microphone" : "Camera"}</label>
      <select
        id={id}
        className="select"
        value={active?.deviceId ?? ""}
        onChange={(e) => {
          const d = devices.find((x) => x.deviceId === e.target.value);
          if (d) dev.setPreferredDevice(d);
        }}
      >
        {devices.map((d, i) => (
          <option key={d.deviceId || i} value={d.deviceId}>
            {d.label || `${kind === "mic" ? "Microphone" : "Camera"} ${i + 1}`}
          </option>
        ))}
      </select>
    </div>
  );
}

export function EffectToggles() {
  const local = getLocal();
  const blur = useObs(local.blur$, local.blur$.value);
  const noise = useObs(local.noise$, local.noise$.value);
  return (
    <div>
      {blurSupported() && (
        <div className="toggle-row">
          <div>
            <div style={{ fontWeight: 600 }}>Blur my background</div>
            <div className="small muted">Done on this device</div>
          </div>
          <Switch id="t-blur" checked={blur} onChange={(v) => local.blur$.next(v)} label="Blur my background" />
        </div>
      )}
      <div className="toggle-row">
        <div>
          <div style={{ fontWeight: 600 }}>Reduce background noise</div>
          <div className="small muted">Keyboards, fans, traffic</div>
        </div>
        <Switch id="t-noise" checked={noise} onChange={(v) => local.noise$.next(v)} label="Reduce background noise" />
      </div>
    </div>
  );
}

function Preview() {
  const local = getLocal();
  const camOn = useObs(local.camera.isBroadcasting$, false);
  const micOn = useObs(local.mic.isBroadcasting$, false);
  const camTrack = useObs(local.camera.broadcastTrack$, null as MediaStreamTrack | null);
  const camError = useObs(local.camera.error$, null as Error | null);
  const micError = useObs(local.mic.error$, null as Error | null);
  const blocked = (e: Error | null) => !!e && /NotAllowed|Permission/i.test(e.name + e.message);
  return (
    <div>
      <div className="preview">
        {camOn && camTrack ? <VideoEl track={camTrack} mirror /> : null}
        {!camOn && (
          <div className="preview-off">
            <span>Camera is off</span>
          </div>
        )}
        <div className="preview-bar">
          <button className={`ctl ${micOn ? "" : "off"}`} onClick={() => local.mic.toggleBroadcasting()} aria-pressed={micOn} aria-label={micOn ? "Turn microphone off" : "Turn microphone on"}>
            {micOn ? <Mic className="icon" /> : <MicOff className="icon" />}
          </button>
          <button
            className={`ctl ${camOn ? "" : "off"}`}
            onClick={() => (camOn ? local.camera.stopBroadcasting() : local.camera.startBroadcasting())}
            aria-pressed={camOn}
            aria-label={camOn ? "Turn camera off" : "Turn camera on"}
          >
            {camOn ? <Video className="icon" /> : <VideoOff className="icon" />}
          </button>
        </div>
      </div>
      {(blocked(camError) || blocked(micError)) && (
        <p className="banner" role="alert" style={{ marginTop: 12 }}>
          Your browser is blocking the {blocked(camError) && blocked(micError) ? "camera and microphone" : blocked(camError) ? "camera" : "microphone"}. Allow it in the address bar, then reload. You can still join without it.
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
    api<{ title: string }>(`/api/guest/rooms/${code}`)
      .then((r) => setTitle(r.title))
      .catch((e) => setMissing(e instanceof ApiError ? e.message : "This meeting couldn't be found."));
  }, [code, asHost, seat]);

  useEffect(() => {
    document.title = title ? `${title} · Rondo` : "Rondo";
  }, [title]);

  if (seat) return <Call seat={seat} onLeave={() => setSeat(null)} local={local} />;

  if (missing) {
    return (
      <div className="center-note">
        <div>
          <Brand />
          <h1>{missing}</h1>
          <p className="muted">Check the link with whoever sent it.</p>
        </div>
      </div>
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
        <Preview />
        <div className="join-card">
          <h1>{asHost ? "Ready when you are" : title || "Rondo meeting"}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {asHost ? "You're the host. Guests wait in the lobby until you let them in." : "You're invited. Add your name and the host lets you in."}
          </p>
          <form onSubmit={submit}>
            <div className="field">
              <label htmlFor="name">Your name</label>
              <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="name" required placeholder="How you'll appear" />
            </div>
            <div className="join-devices">
              <DeviceSelect kind="mic" />
              <DeviceSelect kind="camera" />
            </div>
            <EffectToggles />
            {error && (
              <p className="banner banner-stop" role="alert" style={{ margin: 0 }}>
                {error}
              </p>
            )}
            <button className="btn btn-primary" type="submit" disabled={busy || !name.trim()}>
              {busy ? "Joining..." : asHost ? "Join as host" : "Ask to join"}
            </button>
            {!asHost && (
              <p className="small muted" style={{ margin: 0 }}>
                No account needed. Hosting this meeting?{" "}
                <a href={`/h/${code}`}>Sign in as host</a>
              </p>
            )}
            {local && null}
          </form>
        </div>
      </main>
    </div>
  );
}
