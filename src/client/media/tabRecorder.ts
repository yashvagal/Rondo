// Record the call to this computer: the browser captures this tab (everyone's video and sound as you see
// and hear it) plus your own microphone, and writes the file into the browser's private disk area while
// it records, so a long meeting doesn't fill memory. Stop hands it over as a download. Nothing is
// uploaded; Rondo's server only hears that a recording is on, to tell everyone.
import type { Observable } from "rxjs";
import { wakeAudio } from "./wake";

export function tabRecordSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getDisplayMedia &&
    typeof MediaRecorder !== "undefined" &&
    !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) &&
    !!pickVideoMime()
  );
}

export function pickVideoMime(): string {
  const options = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];
  for (const m of options) if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) return m;
  return "";
}

export function recordingFileName(title: string, at: Date, ext: string): string {
  const safe = title.replace(/[^\p{L}\p{N} _-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "Rondo call";
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}-${pad(at.getMinutes())}`;
  return `${safe} ${stamp}.${ext}`;
}

type Sink = { write: (b: Blob) => Promise<void>; finish: () => Promise<Blob>; cleanup: () => void };

// Origin private file system when the browser has it, else memory.
async function openSink(name: string): Promise<Sink> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle("recordings", { create: true });
    // One recording at a time is kept there; clear what an earlier, unfinished one left.
    for await (const key of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) await dir.removeEntry(key).catch(() => undefined);
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    let chain = Promise.resolve();
    return {
      write: (b) => {
        chain = chain.then(() => w.write(b));
        return chain;
      },
      finish: async () => {
        await chain;
        await w.close();
        return fh.getFile();
      },
      cleanup: () => void dir.removeEntry(name).catch(() => undefined),
    };
  } catch {
    const parts: Blob[] = [];
    return { write: async (b) => void parts.push(b), finish: async () => new Blob(parts), cleanup: () => {
        parts.length = 0;
      },
    };
  }
}

export class TabRecorder {
  private rec: MediaRecorder | null = null;
  private display: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private sleep: (() => void) | null = null;
  private micSub: { unsubscribe(): void } | null = null;
  private sink: Sink | null = null;
  private name = "";
  private done: Promise<void> | null = null;

  constructor(private onEnded: () => void) {}

  // Must be called from a click. Throws if the person cancels the picker.
  async start(title: string, mic$: Observable<MediaStreamTrack>) {
    const display = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 24, max: 30 } },
      audio: true,
      preferCurrentTab: true,
      selfBrowserSurface: "include",
      systemAudio: "exclude",
    } as DisplayMediaStreamOptions);
    this.display = display;
    const mime = pickVideoMime();
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.sleep = wakeAudio(ctx);
    const dest = ctx.createMediaStreamDestination();
    if (display.getAudioTracks().length) ctx.createMediaStreamSource(new MediaStream(display.getAudioTracks())).connect(dest);
    let micSource: MediaStreamAudioSourceNode | null = null;
    this.micSub = mic$.subscribe((track) => {
      micSource?.disconnect();
      try {
        micSource = ctx.createMediaStreamSource(new MediaStream([track]));
        micSource.connect(dest);
      } catch {
        micSource = null;
      }
    });
    const stream = new MediaStream([...display.getVideoTracks(), ...dest.stream.getAudioTracks()]);
    this.name = recordingFileName(title, new Date(), mime.includes("mp4") ? "mp4" : "webm");
    this.sink = await openSink(this.name);
    const sink = this.sink;
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1_500_000, audioBitsPerSecond: 96_000 });
    this.rec = rec;
    let writes = Promise.resolve();
    rec.ondataavailable = (e) => {
      if (e.data.size) writes = writes.then(() => sink.write(e.data));
    };
    this.done = new Promise((resolve) => {
      rec.onstop = () => resolve(writes);
    });
    // "Stop sharing" in the browser's own bar ends the recording too.
    display.getVideoTracks()[0]?.addEventListener("ended", () => this.onEnded());
    rec.start(5000);
  }

  get active() {
    return !!this.rec && this.rec.state !== "inactive";
  }

  // Stops and hands the file to the browser as a download.
  async stop() {
    const rec = this.rec;
    if (!rec) return;
    this.rec = null;
    if (rec.state !== "inactive") rec.stop();
    await this.done;
    for (const t of this.display?.getTracks() ?? []) t.stop();
    this.micSub?.unsubscribe();
    this.sleep?.();
    this.ctx?.close().catch(() => undefined);
    const file = await this.sink!.finish();
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = this.name;
    document.body.append(a);
    a.click();
    a.remove();
    const sink = this.sink!;
    setTimeout(() => (URL.revokeObjectURL(url), sink.cleanup()), 60_000);
  }
}
