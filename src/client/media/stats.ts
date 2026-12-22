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
