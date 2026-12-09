// Every browser reports how many bytes it received from Cloudflare (SFU and TURN) every 30 seconds.
// The room adds them up for the usage cap.
export async function bytesReceived(pc: RTCPeerConnection): Promise<number> {
  const stats = await pc.getStats();
  let total = 0;
  stats.forEach((s) => {
    if (s.type === "transport" && typeof s.bytesReceived === "number") total += s.bytesReceived;
  });
  if (total === 0) {
    stats.forEach((s) => {
      if (s.type === "candidate-pair" && s.nominated && typeof s.bytesReceived === "number") total += s.bytesReceived;
    });
  }
  return total;
}
