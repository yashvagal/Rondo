import type { ChatMsg } from "./types";

export type TextPart = { text: string; url?: string };

// Splits a chat message into plain text and http(s) links. Trailing punctuation stays outside the link.
export function splitLinks(text: string): TextPart[] {
  const out: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"']+/g)) {
    const url = m[0].replace(/[.,!?;:)\]]+$/, "");
    const at = m.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at) });
    out.push({ text: url, url });
    last = at + url.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

export interface MsgGroup {
  pid: string;
  name: string;
  at: number;
  msgs: ChatMsg[];
}

// Messages from the same person within five minutes share one name and time.
export function groupMessages(chat: ChatMsg[]): MsgGroup[] {
  const groups: MsgGroup[] = [];
  for (const m of chat) {
    const g = groups[groups.length - 1];
    if (g && g.pid === m.pid && m.at - g.msgs[g.msgs.length - 1].at < 5 * 60_000) g.msgs.push(m);
    else groups.push({ pid: m.pid, name: m.name, at: m.at, msgs: [m] });
  }
  return groups;
}
