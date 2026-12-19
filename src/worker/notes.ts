// The notes saved with a meeting's Cairn row: poll results, questions, the pinned message and links shared in
// public chat during this call. Written in the plain markdown Cairn turns into blocks (## headings, - bullets,
// > quotes). Never private messages, files, GIFs, who voted for what, captions or audio.
import type { Activity } from "../shared/activity";

export interface NotesChat {
  name: string;
  text: string;
  at: number;
  to?: string;
}

const first = (name: string) => name.trim().split(/\s+/)[0] || "Someone";
const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 3)}...` : t;
};

// http(s) links only, with trailing punctuation trimmed; no credentials, at most 2,000 characters.
export function linksIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const raw = m[0].replace(/[.,;:!?)\]}]+$/, "");
    try {
      const u = new URL(raw);
      if ((u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password && raw.length <= 2000) out.push(u.toString());
    } catch {}
  }
  return out;
}

export function meetingNotes(opts: { activity: Activity; chat: NotesChat[]; pinned: { name: string; text: string } | null; startedAt: number }): string {
  const { activity, chat, pinned, startedAt } = opts;
  const parts: string[] = [];

  if (activity.polls.length) {
    parts.push("## Polls");
    for (const p of activity.polls) {
      const counts = p.options.map(() => 0);
      for (const i of Object.values(p.votes)) if (i >= 0 && i < counts.length) counts[i]++;
      const total = counts.reduce((a, b) => a + b, 0);
      const res = p.options.map((o, i) => `${oneLine(o, 80)} ${counts[i]}`).join(", ");
      parts.push(`- ${oneLine(p.q, 200)}: ${res} (${total === 1 ? "1 vote" : `${total} votes`})`);
    }
  }

  if (activity.questions.length) {
    parts.push("## Questions");
    const qs = [...activity.questions].sort((a, b) => b.ups.length - a.ups.length || a.at - b.at);
    for (const q of qs) {
      const bits = [first(q.name)];
      if (q.ups.length) bits.push(q.ups.length === 1 ? "1 upvote" : `${q.ups.length} upvotes`);
      if (q.answered) bits.push("answered");
      parts.push(`- ${oneLine(q.text, 300)} (${bits.join(", ")})`);
    }
  }

  if (pinned) {
    parts.push("## Pinned message");
    parts.push(`> ${first(pinned.name)}: ${oneLine(pinned.text, 300)}`);
  }

  const links: string[] = [];
  for (const m of chat) {
    if (m.to || m.at < startedAt) continue;
    for (const l of linksIn(m.text)) if (!links.includes(l)) links.push(l);
  }
  if (links.length) {
    parts.push("## Links shared in chat");
    for (const l of links.slice(0, 30)) parts.push(`- ${l}`);
  }

  return parts.join("\n");
}
