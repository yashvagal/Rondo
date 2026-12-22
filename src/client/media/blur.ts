// Background blur and pictures with MediaPipe's selfie segmenter (Apache 2.0 runtime and model, served from
// Rondo's own origin). Runs in the browser on a canvas; nothing leaves the device except the finished video.
import { FilesetResolver, ImageSegmenter } from "@mediapipe/tasks-vision";
import { Observable } from "rxjs";
import { type BgChoice, bgImage, coverRect } from "./backgrounds";

// Read every frame, so switching between blur and pictures doesn't restart the camera.
let choice: BgChoice = "blur";
export function setBackground(next: BgChoice) {
  choice = next;
}

let segmenterPromise: Promise<ImageSegmenter> | null = null;

function getSegmenter(): Promise<ImageSegmenter> {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      const fileset = await FilesetResolver.forVisionTasks("/vendor/mediapipe");
      return ImageSegmenter.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: "/vendor/mediapipe/selfie_segmenter.tflite", delegate: "GPU" },
        runningMode: "VIDEO",
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
    })();
    segmenterPromise.catch(() => {
      segmenterPromise = null;
    });
  }
  return segmenterPromise;
}

export function blurSupported(): boolean {
  return typeof document !== "undefined" && "captureStream" in HTMLCanvasElement.prototype;
}

export function backgroundEffect(track: MediaStreamTrack): Observable<MediaStreamTrack> {
  return new Observable<MediaStreamTrack>((subscriber) => {
    let stopped = false;
    let raf = 0;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = new MediaStream([track]);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    const maskCanvas = document.createElement("canvas");
    const maskCtx = maskCanvas.getContext("2d")!;
    const person = document.createElement("canvas");
    const pctx = person.getContext("2d")!;
    const { width = 640, height = 360, frameRate = 24 } = track.getSettings();
    canvas.width = width;
    canvas.height = height;
    const out = canvas.captureStream(Math.min(frameRate, 24)).getVideoTracks()[0];
    subscriber.next(out);

    getSegmenter()
      .then(async (seg) => {
        await video.play().catch(() => undefined);
        let last = 0;
        const draw = () => {
          if (stopped) return;
          raf = requestAnimationFrame(draw);
          const now = performance.now();
          if (now - last < 1000 / 24 || video.readyState < 2) return;
          last = now;
          const w = video.videoWidth || width;
          const h = video.videoHeight || height;
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
          }
          seg.segmentForVideo(video, now, (result) => {
            const mask = result.confidenceMasks?.[0];
            if (!mask) return;
            const mw = mask.width;
            const mh = mask.height;
            const data = mask.getAsFloat32Array();
            if (maskCanvas.width !== mw || maskCanvas.height !== mh) {
              maskCanvas.width = mw;
              maskCanvas.height = mh;
            }
            const img = maskCtx.createImageData(mw, mh);
            for (let i = 0; i < data.length; i++) img.data[i * 4 + 3] = Math.round(Math.min(1, data[i] * 1.4) * 255);
            maskCtx.putImageData(img, 0, 0);
            // blurred camera or a picture behind, then the person cut out by the mask on top
            ctx.globalCompositeOperation = "source-over";
            const pic = bgImage(choice);
            if (pic) {
              const r = coverRect(pic.width, pic.height, w, h);
              ctx.drawImage(pic, r.x, r.y, r.w, r.h);
            } else {
              ctx.filter = "blur(14px)";
              ctx.drawImage(video, 0, 0, w, h);
              ctx.filter = "none";
            }
            if (person.width !== w || person.height !== h) {
              person.width = w;
              person.height = h;
            }
            pctx.globalCompositeOperation = "source-over";
            pctx.clearRect(0, 0, w, h);
            pctx.filter = "blur(2px)";
            pctx.drawImage(maskCanvas, 0, 0, w, h);
            pctx.filter = "none";
            pctx.globalCompositeOperation = "source-in";
            pctx.drawImage(video, 0, 0, w, h);
            ctx.drawImage(person, 0, 0);
            mask.close();
          });
        };
        draw();
      })
      .catch(() => {
        // Model failed to load: send the camera as is.
        const loop = () => {
          if (stopped) return;
          raf = requestAnimationFrame(loop);
          if (video.readyState >= 2) ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        };
        video.play().then(loop, loop);
      });

    subscriber.add(() => {
      stopped = true;
      cancelAnimationFrame(raf);
      out.stop();
      video.srcObject = null;
    });
  });
}
