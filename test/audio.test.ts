import { describe, expect, it } from "vitest";
import { decodePacket, downmixTo16k, encodePacket } from "../src/worker/audio";

describe("adapter audio", () => {
  it("decodes the SFU packet", () => {
    const payload = new Uint8Array(3840).map((_, i) => i % 256);
    const buf = encodePacket({ sequenceNumber: 300, timestamp: 123456, payload });
    const p = decodePacket(buf)!;
    expect(p.sequenceNumber).toBe(300);
    expect(p.timestamp).toBe(123456);
    expect(p.payload!.length).toBe(3840);
    expect(decodePacket(new Uint8Array([0x2a, 0x10, 1]))).toBeNull();
  });
  it("downmixes 48k stereo to 16k mono", () => {
    const frames = 960; // 20 ms
    const pcm = new DataView(new ArrayBuffer(frames * 4));
    for (let i = 0; i < frames; i++) {
      pcm.setInt16(i * 4, 1000, true);
      pcm.setInt16(i * 4 + 2, 3000, true);
    }
    const out = downmixTo16k(new Uint8Array(pcm.buffer));
    expect(out.length).toBe(320);
    expect(out[0]).toBe(2000);
  });
});
