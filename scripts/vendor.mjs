// Puts third-party runtime files into public/vendor at build time so the app serves them from its own
// origin (no CDN at runtime). Every download is pinned and checked against its SHA-256; a mismatch
// stops the build. Licenses and sources: PROVENANCE.md and THIRD_PARTY_NOTICES.md.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const sha = (buf) => createHash("sha256").update(buf).digest("hex");

// MediaPipe vision runtime (Apache 2.0) from the pinned npm package.
const src = "node_modules/@mediapipe/tasks-vision/wasm";
mkdirSync("public/vendor/mediapipe", { recursive: true });
for (const f of ["vision_wasm_internal.js", "vision_wasm_internal.wasm", "vision_wasm_nosimd_internal.js", "vision_wasm_nosimd_internal.wasm"]) {
  copyFileSync(`${src}/${f}`, `public/vendor/mediapipe/${f}`);
}

const downloads = [
  {
    // Google MediaPipe selfie segmenter, float16 v1 (Apache 2.0)
    url: "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite",
    out: "public/vendor/mediapipe/selfie_segmenter.tflite",
    sha256: "191ac9529ae506ee0beefa6b2c945a172dab9d07d1e802a290a4e4038226658b",
  },
  {
    // RNNoise AudioWorklet build from cloudflare/orange (Apache 2.0, adapted from Jitsi; RNNoise BSD-3-Clause)
    url: "https://raw.githubusercontent.com/cloudflare/orange/ed9d95f1cce9d6f537bfa4dd3d18e4fc0a952267/public/noise/noise-suppressor-worklet.esm.js",
    out: "public/vendor/noise/noise-suppressor-worklet.esm.js",
    sha256: "2a686bb194562c56b58a57da1a8d990390cf0befece9766f10646f72a8473ec4",
  },
];

for (const d of downloads) {
  if (existsSync(d.out) && sha(readFileSync(d.out)) === d.sha256) continue;
  const res = await fetch(d.url);
  if (!res.ok) throw new Error(`vendor: ${d.url} answered ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = sha(buf);
  if (got !== d.sha256) throw new Error(`vendor: ${d.out} hash ${got} does not match the pinned ${d.sha256}`);
  mkdirSync(d.out.slice(0, d.out.lastIndexOf("/")), { recursive: true });
  writeFileSync(d.out, buf);
}
console.log("vendor files ready");
