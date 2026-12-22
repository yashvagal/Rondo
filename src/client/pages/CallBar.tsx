// The bottom bar of the call: meeting info on the left, your controls in the middle (microphone and camera
// with a device menu each), and the side buttons on the right. Laid out like Google Meet so habits carry over.
import { Check, ChevronUp, Copy, Grid2x2, LayoutPanelLeft, Settings, Sparkles, Square, Wand2, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { roomLink } from "../api";
import { blurSupported } from "../media/blur";
import { view$ } from "../media/callPrefs";
import type { Local } from "../media/local";
import { useSpeakers } from "../media/speaker";
import type { ViewMode } from "../room/layout";
import { useBg } from "./Backgrounds";
import { MOD } from "./CallPanels";
import { Switch, useObs } from "./Join";

export function Ctl(props: {
  label: string;
  keys?: string;
  onClick: () => void;
  state?: "on" | "off";
  children: ReactNode;
  count?: number;
  pressed?: boolean;
  expanded?: boolean;
  className?: string;
}) {
  return (
    <button type="button"
      className={`ctl ${props.state ?? ""} ${props.className ?? ""}`}
      onClick={props.onClick}
      aria-label={props.label}
      aria-keyshortcuts={props.keys}
      title={props.keys ? `${props.label} (${props.keys.replace("Meta", MOD).replace("Control", MOD)})` : props.label}
      aria-pressed={props.pressed}
      aria-expanded={props.expanded}
    >
      {props.children}
      {props.count ? <span className="count">{props.count > 99 ? "99+" : props.count}</span> : null}
    </button>
  );
}

// Microphone or camera: the main button switches it, the arrow opens its device menu.
export function SplitCtl(props: { kind: "mic" | "camera"; on: boolean; open: boolean; onMenu: () => void; onToggle: () => void; keys: string; children: ReactNode }) {
  const name = props.kind === "mic" ? "microphone" : "camera";
  return (
    <div className={`split ${props.on ? "" : "off"} ${props.open ? "open" : ""}`}>
      <button type="button" className="split-more" onClick={props.onMenu} aria-label={`Choose ${name}`} aria-expanded={props.open} title={`Choose ${name}`}>
        <ChevronUp size={16} />
      </button>
      <button type="button"
        className="split-main"
        onClick={props.onToggle}
        aria-label={props.kind === "mic" ? (props.on ? "Mute microphone" : "Unmute microphone") : props.on ? "Turn camera off" : "Turn camera on"}
        aria-pressed={!props.on}
        aria-keyshortcuts={props.keys}
        title={`${props.kind === "mic" ? (props.on ? "Mute" : "Unmute") : props.on ? "Camera off" : "Camera on"} (${props.keys.replace("Meta", MOD).replace("Control", MOD)})`}
      >
        {props.children}
      </button>
    </div>
  );
}

const shortLabel = (d: MediaDeviceInfo, i: number, fallback: string) => (d.label || `${fallback} ${i + 1}`).replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, "");

function DeviceList({ title, devices, active, onPick, fallback }: { title: string; devices: MediaDeviceInfo[]; active: string; onPick: (d: MediaDeviceInfo) => void; fallback: string }) {
  if (!devices.length) return null;
  return (
    <>
      <div className="menu-label">{title}</div>
      {devices.map((d, i) => (
        <button type="button" key={d.deviceId || i} aria-pressed={d.deviceId === active} onClick={() => onPick(d)}>
          <span className="menu-check">{d.deviceId === active ? <Check size={16} /> : null}</span>
          <span className="menu-text">{shortLabel(d, i, fallback)}</span>
        </button>
      ))}
    </>
  );
}

export function DeviceMenu({ kind, local, onSettings }: { kind: "mic" | "camera"; local: Local; onSettings: () => void }) {
  const dev = kind === "mic" ? local.mic : local.camera;
  const devices = useObs(dev.devices$, [] as MediaDeviceInfo[]);
  const active = useObs(dev.activeDevice$, null as MediaDeviceInfo | null);
  const speakers = useSpeakers();
  const noise = useObs(local.noise$, local.noise$.value);
  const bg = useBg(local);
  return (
    <div className="menu device-menu" role="group" aria-label={kind === "mic" ? "Microphone and speaker" : "Camera"}>
      <DeviceList title={kind === "mic" ? "Microphone" : "Camera"} devices={devices} active={active?.deviceId ?? ""} onPick={(d) => dev.setPreferredDevice(d)} fallback={kind === "mic" ? "Microphone" : "Camera"} />
      {kind === "mic" && speakers.list.length > 1 && (
        <DeviceList
          title="Speaker"
          devices={speakers.list}
          active={speakers.value || "default"}
          onPick={(d) => speakers.set(d.deviceId === "default" ? "" : d.deviceId)}
          fallback="Speaker"
        />
      )}
      <div className="menu-rule" />
      {kind === "mic" ? (
        <div className="menu-toggle">
          <Sparkles size={18} aria-hidden="true" /> <span className="menu-text">Reduce noise</span>
          <Switch id="dm-noise" checked={noise} onChange={(v) => local.noise$.next(v)} label="Reduce background noise" />
        </div>
      ) : (
        blurSupported() && (
          <div className="menu-toggle">
            <Wand2 size={18} aria-hidden="true" /> <span className="menu-text">Blur background</span>
            <Switch id="dm-blur" checked={bg === "blur"} onChange={(v) => local.bg$.next(v ? "blur" : "none")} label="Blur my background" />
          </div>
        )
      )}
      <button type="button" onClick={onSettings}>
        <Settings size={18} /> <span className="menu-text">All {kind === "mic" ? "audio" : "video"} settings</span>
      </button>
    </div>
  );
}

export function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  return <time className="clock">{now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>;
}

const MODES: { id: ViewMode; label: string; help: string; icon: ReactNode }[] = [
  { id: "auto", label: "Auto", help: "Grid, or a shared screen up front", icon: <Sparkles size={18} /> },
  { id: "spotlight", label: "Spotlight", help: "Only the speaker or the screen", icon: <Square size={18} /> },
  { id: "sidebar", label: "Sidebar", help: "Speaker big, everyone else beside", icon: <LayoutPanelLeft size={18} /> },
  { id: "tiles", label: "Tiles", help: "Everyone the same size", icon: <Grid2x2 size={18} /> },
];

export function AdjustView({ onClose }: { onClose: () => void }) {
  const view = useObs(view$, view$.value);
  const set = (patch: Partial<typeof view>) => view$.next({ ...view$.value, ...patch });
  return (
    <div className="popover view-pop" role="dialog" aria-labelledby="view-title">
      <div className="popover-head">
        <strong id="view-title">Adjust view</strong>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close adjust view">
          <X className="icon" />
        </button>
      </div>
      <p className="small muted">Saved for your next calls.</p>
      <div className="view-modes" role="radiogroup" aria-label="Layout">
        {MODES.map((m) => (
          <button type="button" key={m.id} role="radio" aria-checked={view.mode === m.id} className="view-mode" onClick={() => set({ mode: m.id })}>
            {m.icon}
            <span className="view-mode-text">
              <b>{m.label}</b>
              <span>{m.help}</span>
            </span>
          </button>
        ))}
      </div>
      <div className="set-row">
        <span className="set-label">Hide people without video</span>
        <Switch id="v-hide" checked={view.hideNoVideo} onChange={(v) => set({ hideNoVideo: v })} label="Hide people without video" />
      </div>
      <div className="set-row">
        <span className="set-label">Show my own tile</span>
        <Switch id="v-self" checked={view.showSelf} onChange={(v) => set({ showSelf: v })} label="Show my own tile" />
      </div>
    </div>
  );
}

export function MeetingInfo({ title, code, onClose, children }: { title: string; code: string; onClose: () => void; children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const link = roomLink(code);
  return (
    <div className="popover right" role="dialog" aria-labelledby="info-title">
      <div className="popover-head">
        <strong id="info-title">Meeting details</strong>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close meeting details">
          <X className="icon" />
        </button>
      </div>
      <p className="info-title">{title}</p>
      <div className="info-link">
        <span className="small">{link.replace(/^https?:\/\//, "")}</span>
      </div>
      <button type="button"
        className="btn btn-primary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(link);
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          } catch {}
        }}
      >
        {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? "Copied" : "Copy the invite link"}
      </button>
      <p className="small muted">Anyone with the link can ask to join. Nothing to install.</p>
      {children}
    </div>
  );
}
