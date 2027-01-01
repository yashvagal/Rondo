import { Subject } from "rxjs";
// Every browser reports how many bytes it received from Cloudflare (SFU and TURN) every 30 seconds.
// The room adds them up for the usage cap.
export async function bytesReceived(pc: RTCPeerConnection): Promise<number> {
  const stats = await pc.getStats();
  let total = 0;
  for (const s of stats.values()) {
    if (s.type === "transport" && typeof s.bytesReceived === "number") total += s.bytesReceived;
  }
  if (total === 0) {
    for (const s of stats.values()) {
      if (s.type === "candidate-pair" && s.nominated && typeof s.bytesReceived === "number") total += s.bytesReceived;
    }
  }
  return total;
}

export type Quality = "good" | "fair" | "poor";

export interface LinkSample {
  rttMs: number | null; // round trip to Cloudflare
  lost: number; // packets lost since the last sample
  received: number; // packets received since the last sample
}

// Thresholds follow what people notice: past ~300 ms or 3% loss voices start to stutter; past ~600 ms or
// 10% loss video freezes.
export function rateLink(s: LinkSample): Quality {
  const total = s.lost + s.received;
  const loss = total > 50 ? s.lost / total : 0;
  const rtt = s.rttMs ?? 0;
  if (rtt > 600 || loss > 0.1) return "poor";
  if (rtt > 300 || loss > 0.03) return "fair";
  return "good";
}

// Running totals from getStats; the caller keeps the previous totals to work out the change.
export async function linkTotals(pc: RTCPeerConnection): Promise<{ rttMs: number | null; lost: number; received: number }> {
  const stats = await pc.getStats();
  let rttMs: number | null = null;
  let lost = 0;
  let received = 0;
  for (const s of stats.values()) {
    if (s.type === "candidate-pair" && s.nominated && typeof s.currentRoundTripTime === "number") rttMs = s.currentRoundTripTime * 1000;
    if (s.type === "inbound-rtp") {
      if (typeof s.packetsLost === "number") lost += Math.max(0, s.packetsLost);
      if (typeof s.packetsReceived === "number") received += s.packetsReceived;
    }
  }
  return { rttMs, lost, received };
}

// ---------- stuck pulls (Dec 29) ----------
// A new person's video or sound sometimes never reached others until they rejoined: the pull was made while
// their own connection was still coming up and stayed silent. After a pulled track has had time to start,
// check that bytes actually arrive; if none have, the caller pulls it again (a few times at most).
export const REPULL_AFTER_MS = 8000;
export const MAX_REPULLS = 3;

export async function receivesNothing(pc: RTCPeerConnection | null, track: MediaStreamTrack): Promise<boolean> {
  if (!pc || pc.connectionState !== "connected" || track.readyState === "ended") return false;
  try {
    const stats = await pc.getStats(track);
    for (const s of stats.values()) if (s.type === "inbound-rtp") return !(typeof s.bytesReceived === "number" && s.bytesReceived > 0);
    return true;
  } catch {
    return false;
  }
}

// Re-pulls, reported to the room (no names) so the server logs show how often this happens.
export const mediaDiag$ = new Subject<{ what: "repull" | "unsent"; kind: "video" | "screen" | "audio" }>();
