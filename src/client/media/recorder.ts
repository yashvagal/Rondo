// When the host records, each browser records its own microphone and uploads it every 10 seconds.
// The pieces are slices of one stream, so the server joins them back into one file per person.
export function pickAudioMime(): string {
  const options = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"];
  for (const m of options) if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) return m;
  return "";
}

export class SelfRecorder {
  private rec: MediaRecorder | null = null;
  private seq = 0;
  private queue: Promise<void> = Promise.resolve();
  failed = false;

  constructor(
    private recId: string,
    private token: string,
    private onError: (msg: string) => void,
  ) {}

  start(track: MediaStreamTrack) {
    const mime = pickAudioMime();
    if (!mime) {
      this.onError("This browser can't record audio, so your voice won't be in the recording.");
      return;
    }
    this.rec = new MediaRecorder(new MediaStream([track]), { mimeType: mime, audioBitsPerSecond: 32000 });
    this.rec.ondataavailable = (e) => {
      if (e.data.size > 0) this.upload(e.data, mime.split(";")[0]);
    };
    this.rec.start(10_000);
  }

  private upload(blob: Blob, mime: string) {
    const seq = this.seq++;
    this.queue = this.queue.then(async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await fetch(`/api/rec/${this.recId}/${seq}?t=${encodeURIComponent(this.token)}`, {
            method: "POST",
            headers: { "Content-Type": mime },
            body: blob,
          });
          if (res.ok) return;
          if (res.status === 507) {
            this.onError("Recording storage is full, so the rest of this recording isn't saved.");
            this.stop();
            return;
          }
          if (res.status < 500) return;
        } catch {}
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
      this.failed = true;
    });
  }

  stop() {
    if (this.rec && this.rec.state !== "inactive") this.rec.stop();
    this.rec = null;
  }
}
