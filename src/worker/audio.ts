// Realtime SFU WebSocket adapter frames: one protobuf `Packet { uint32 sequenceNumber = 1; uint32
// timestamp = 2; bytes payload = 5; }` per message, payload = PCM s16le, 48 kHz, stereo interleaved.
// Minuet's speech models want 16 kHz mono, which is also a sixth of the size to pass along.

export interface Speaker {
  index: number;
  pid: string;
  name: string;
}

export interface Packet {
  sequenceNumber?: number;
  timestamp?: number;
  payload?: Uint8Array;
}

function readVarint(buf: Uint8Array, start: number): [number, number] {
  let pos = start;
  let result = 0;
  let shift = 0;
  while (pos < buf.length) {
    const b = buf[pos++];
    if (shift < 28) result |= (b & 0x7f) << shift;
    else result += (b & 0x7f) * 2 ** shift;
    if ((b & 0x80) === 0) return [result >>> 0, pos];
    shift += 7;
    if (shift > 63) break;
  }
  throw new Error("bad varint");
}

export function decodePacket(buf: Uint8Array): Packet | null {
  const out: Packet = {};
  let pos = 0;
  try {
    while (pos < buf.length) {
      const [key, p1] = readVarint(buf, pos);
      pos = p1;
      const field = key >>> 3;
      const wire = key & 7;
      if (wire === 0) {
        const [v, p2] = readVarint(buf, pos);
        pos = p2;
        if (field === 1) out.sequenceNumber = v;
        else if (field === 2) out.timestamp = v;
      } else if (wire === 2) {
        const [len, p2] = readVarint(buf, pos);
        pos = p2;
        if (pos + len > buf.length) return null;
        if (field === 5) out.payload = buf.subarray(pos, pos + len);
        pos += len;
      } else if (wire === 5) {
        pos += 4;
      } else if (wire === 1) {
        pos += 8;
      } else {
        return null;
      }
    }
  } catch {
    return null;
  }
  return out;
}

export function encodePacket(p: Packet): Uint8Array {
  const parts: number[] = [];
  const varint = (n: number) => {
    let v = n >>> 0;
    while (v > 0x7f) {
      parts.push((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    parts.push(v);
  };
  if (p.sequenceNumber !== undefined) {
    parts.push(0x08);
    varint(p.sequenceNumber);
  }
  if (p.timestamp !== undefined) {
    parts.push(0x10);
    varint(p.timestamp);
  }
  const head = new Uint8Array(parts);
  if (!p.payload) return head;
  const lenParts: number[] = [0x2a];
  let v = p.payload.length;
  while (v > 0x7f) {
    lenParts.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  lenParts.push(v);
  const out = new Uint8Array(head.length + lenParts.length + p.payload.length);
  out.set(head, 0);
  out.set(lenParts, head.length);
  out.set(p.payload, head.length + lenParts.length);
  return out;
}

// 48 kHz stereo s16le -> 16 kHz mono s16le: average the two channels, then average each run of 3 samples
// (a box filter is enough for speech recognition and keeps this cheap inside the Durable Object).
export function downmixTo16k(pcm: Uint8Array): Int16Array {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const frames = Math.floor(pcm.byteLength / 4);
  const outLen = Math.floor(frames / 3);
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    let sum = 0;
    for (let j = 0; j < 3; j++) {
      const f = (i * 3 + j) * 4;
      sum += view.getInt16(f, true) + view.getInt16(f + 2, true);
    }
    out[i] = Math.max(-32768, Math.min(32767, Math.round(sum / 6)));
  }
  return out;
}
