// Background picker: none, blur, Rondo's drawn backgrounds or your own picture (kept only in this browser).
import { Ban, ImagePlus, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { type BgChoice, PICTURES, PRESETS, roomBrand$, clearCustom, customUrl, pictureThumb, presetThumb, setCustom } from "../media/backgrounds";
import { bgStatus$, blurSupported } from "../media/blur";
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
  const [brand, setBrand] = useState(roomBrand$.value);
  useEffect(() => {
    const sub = roomBrand$.subscribe(setBrand);
    return () => sub.unsubscribe();
  }, []);
  const thumbs = useMemo(() => PRESETS.map((p) => ({ ...p, src: presetThumb(p.id) })), []);
  const [custom, setCustomUrl] = useState(() => customUrl());
  const [note, setNote] = useState("");
  const [status, setStatus] = useState(bgStatus$.value);
  useEffect(() => {
    const sub = bgStatus$.subscribe(setStatus);
    return () => sub.unsubscribe();
  }, []);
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

  const tile = (id: string, name: string, src: string) => (
    <button key={id} type="button" role="radio" aria-checked={bg === id} className="bgp-tile" onClick={() => pick(id)} title={name} aria-label={name}>
      <img src={src} alt="" loading="lazy" />
    </button>
  );

  return (
    <div className="bgp">
      <div className="bgp-grid" role="radiogroup" aria-label="Background" title="Done on this device. Your own picture stays in this browser. Place photos load from Unsplash.">
        <button type="button" role="radio" aria-checked={bg === "none"} className="bgp-tile bgp-plain" onClick={() => pick("none")}>
          <Ban size={16} aria-hidden="true" />
          <span>None</span>
        </button>
        <button type="button" role="radio" aria-checked={bg === "blur"} className="bgp-tile bgp-plain" onClick={() => pick("blur")}>
          <Sparkles size={16} aria-hidden="true" />
          <span>Blur</span>
        </button>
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
          <ImagePlus size={16} aria-hidden="true" />
          <span>{custom ? "Replace" : "Yours"}</span>
        </button>
        {PICTURES.filter((p) => p.group === "brand" && p.id === brand).map((p) => tile(p.id, p.name, pictureThumb(p.id)))}
        {PICTURES.filter((p) => p.group === "place").map((p) => tile(p.id, p.name, pictureThumb(p.id)))}
        {thumbs.map((p) => tile(p.id, p.name, p.src))}
      </div>
      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => {
          onFile(e.target.files?.[0]);
          e.target.value = "";
        }} />
      {note && <p className="small bgp-help">{note}</p>}
      {bg !== "none" && status === "loading" && (
        <p className="small bgp-help" role="status">
          Loading the background. The first time takes a few seconds.
        </p>
      )}
      {bg !== "none" && status === "failed" && (
        <p className="small bgp-help" role="alert">
          Backgrounds couldn't start in this browser, so others see your camera as is. Reload the page, or try Chrome or Edge.
        </p>
      )}
    </div>
  );
}
