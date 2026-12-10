import { useEffect, useState } from "react";
import { pref, setPref } from "../api";

// Which speaker plays the call. Browsers without setSinkId (Safari) always use the system output, so the
// choice is hidden there.
type SinkAudio = HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };

export const speakerSupported = () => typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;

export const currentSpeaker = () => pref("speaker", "");

export function applySpeaker(el: HTMLAudioElement, id = currentSpeaker()) {
  const a = el as SinkAudio;
  if (!speakerSupported() || !a.setSinkId) return;
  a.setSinkId(id).catch(() => a.setSinkId?.("").catch(() => undefined));
}

export function setSpeaker(id: string) {
  setPref("speaker", id);
  for (const el of document.querySelectorAll("audio")) applySpeaker(el as HTMLAudioElement, id);
}

export function useSpeakers(): { list: MediaDeviceInfo[]; value: string; set: (id: string) => void } {
  const [list, setList] = useState<MediaDeviceInfo[]>([]);
  const [value, setValue] = useState(currentSpeaker);
  useEffect(() => {
    if (!speakerSupported() || !navigator.mediaDevices?.enumerateDevices) return;
    const load = () =>
      navigator.mediaDevices
        .enumerateDevices()
        .then((d) => setList(d.filter((x) => x.kind === "audiooutput" && x.deviceId !== "communications")))
        .catch(() => undefined);
    load();
    navigator.mediaDevices.addEventListener("devicechange", load);
    return () => navigator.mediaDevices.removeEventListener("devicechange", load);
  }, []);
  return {
    list,
    value,
    set: (id: string) => {
      setSpeaker(id);
      setValue(id);
    },
  };
}
