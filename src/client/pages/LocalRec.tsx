// Host's "Record to this computer": keeps the TabRecorder for the call and tells the room when it starts
// and stops, so everyone sees the REC mark and a notice. Leaving the call stops it and saves the file.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Local } from "../media/local";
import { TabRecorder, tabRecordSupported } from "../media/tabRecorder";

export function useLocalRecording(opts: { active: boolean; title: string; local: Local; send: (m: Record<string, unknown>) => void; notice: (t: string) => void }) {
  const { active, title, local, send, notice } = opts;
  const rec = useRef<TabRecorder | null>(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);

  const stop = useCallback(async () => {
    const r = rec.current;
    if (!r) return;
    rec.current = null;
    setOn(false);
    send({ t: "localRec", on: false });
    try {
      await r.stop();
      notice("Recording saved to your Downloads.");
    } catch {
      notice("The recording couldn't be saved.");
    }
  }, [send, notice]);

  const start = useCallback(async () => {
    if (rec.current || busy) return;
    setBusy(true);
    const r = new TabRecorder(() => void stop());
    try {
      await r.start(title, local.mic.broadcastTrack$);
      rec.current = r;
      setOn(true);
      send({ t: "localRec", on: true });
      notice("Recording this tab to your computer. Keep this tab open; stop from the host menu.");
    } catch (e) {
      if ((e as Error)?.name !== "NotAllowedError") notice("Recording couldn't start in this browser.");
    } finally {
      setBusy(false);
    }
  }, [busy, title, local, send, notice, stop]);

  useEffect(() => {
    if (!active && rec.current) void stop();
  }, [active, stop]);
  useEffect(() => () => void rec.current?.stop().catch(() => undefined), []);

  return { supported: tabRecordSupported(), on, busy, toggle: () => void (rec.current ? stop() : start()) };
}
