// Background picker: none, blur, Rondo's drawn backgrounds or your own picture (kept only in this browser).
import { Ban, ImagePlus, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { type BgChoice, PRESETS, clearCustom, customUrl, presetThumb, setCustom } from "../media/backgrounds";
import { blurSupported } from "../media/blur";
import type { Local } from "../media/local";
import "./backgrounds.css";

export function useBg(local: Local): BgChoice {
  const [v, setV] = useState(local.bg$.value);
  useEffect(() => {
    const s = local.bg$.subscribe(setV);
    return () => s.unsubscribe();
  }, [local]);
  return v;
}

export function BackgroundPicker({ local }: { local: Local }) {
  const bg = useBg(local);
  const thumbs = useMemo(() => PRESETS.map((p) => ({ ...p, src: presetThumb(p.id) })), []);
  const [custom, setCustomUrl] = useState(() => customUrl());
  const [note, setNote] = useState("");
  const file = useRef<HTMLInputElement>(null);
  if (!blurSupported()) return null;

  const pick = (c: BgChoice) => (setNote(""), local.bg$.next(c));
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const r = await setCustom(f);
    if (!r.ok) return setNote("That file isn't a picture Rondo can use.");
    setCustomUrl(r.url ?? null);
    setNote(r.kept ? "" : "Your picture works for now but couldn't be saved in this browser.");
    local.bg$.next("custom");
  };
  const remove = () => {
    clearCustom();
    setCustomUrl(null);
    if (bg === "custom") local.bg$.next("none");
  };

  return (
    <div className="bgp">
      <div className="bgp-grid" role="radiogroup" aria-label="Background">
        <button type="button" role="radio" aria-checked={bg === "none"} className="bgp-tile bgp-plain" onClick={() => pick("none")}>
          <Ban size={18} aria-hidden="true" />
          <span>None</span>
        </button>
        <button type="button" role="radio" aria-checked={bg === "blur"} className="bgp-tile bgp-plain" onClick={() => pick("blur")}>
          <Sparkles size={18} aria-hidden="true" />
          <span>Blur</span>
        </button>
        {thumbs.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={bg === p.id} className="bgp-tile" onClick={() => pick(p.id)} title={p.name} aria-label={p.name}>
            <img src={p.src} alt="" />
          </button>
        ))}
        {custom ? (
          <span className="bgp-custom">
            <button type="button" role="radio" aria-checked={bg === "custom"} className="bgp-tile" onClick={() => pick("custom")} aria-label="Your picture" title="Your picture">
              <img src={custom} alt="" />
            </button>
            <button type="button" className="bgp-remove" onClick={remove} aria-label="Remove your picture" title="Remove your picture">
              <X size={12} aria-hidden="true" />
            </button>
          </span>
        ) : null}
        <button type="button" className="bgp-tile bgp-plain" onClick={() => file.current?.click()} aria-label={custom ? "Replace your picture" : "Use your own picture"} title="Use your own picture">
          <ImagePlus size={18} aria-hidden="true" />
          <span>{custom ? "Replace" : "Yours"}</span>
        </button>
      </div>
      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => (onFile(e.target.files?.[0]), (e.target.value = ""))} />
      <p className="small muted bgp-help">{note || "Done on this device. Your own picture stays in this browser."}</p>
    </div>
  );
}
