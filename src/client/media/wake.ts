// Browsers start an AudioContext "suspended" until the person taps or types on the page (phones always,
// desktop Chrome often), and iOS can leave one "interrupted" after a phone call. Such a context outputs
// silence, so a microphone routed through it (noise reduction, the recorder) sent nothing. Resume now if
// the browser allows it, and again on the next tap, touch or key press.
const EVENTS = ["pointerdown", "touchend", "keydown"] as const;

export function wakeAudio(ctx: AudioContext, target: EventTarget = window): () => void {
  const wake = () => {
    const state = ctx.state as string;
    if (state !== "running" && state !== "closed") ctx.resume().catch(() => undefined);
  };
  wake();
  for (const e of EVENTS) target.addEventListener(e, wake, { capture: true, passive: true });
  ctx.addEventListener("statechange", wake);
  return () => {
    for (const e of EVENTS) target.removeEventListener(e, wake, { capture: true });
    ctx.removeEventListener("statechange", wake);
  };
}
