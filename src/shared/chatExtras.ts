// Replies, reactions on messages and one pinned message per call. The room runs these checks; the browser
// only draws the result.

export const MSG_REACTIONS = ["👍", "❤️", "😂", "🎉", "😮", "🙏"];
export const MAX_REACT_PEOPLE = 50;

export interface ReplyRef {
  id: string;
  name: string;
  text: string; // a short snippet of the message replied to
}

export interface Reactable {
  reacts?: Record<string, string[]>; // emoji -> pids
}

// A one-line preview of a message for a reply or the pinned bar.
export function snippet(m: { text: string; file?: { name: string }; gif?: unknown }, max = 80): string {
  if (m.file) return `File: ${m.file.name}`.slice(0, max);
  if (m.gif) return "GIF";
  const t = m.text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

// Adds or removes one person's emoji. Returns null when the emoji isn't allowed.
export function toggleReact<T extends Reactable>(m: T, emoji: unknown, pid: string): T | null {
  if (typeof emoji !== "string" || !MSG_REACTIONS.includes(emoji)) return null;
  const reacts = { ...(m.reacts ?? {}) };
  const who = reacts[emoji] ?? [];
  if (who.includes(pid)) {
    const left = who.filter((p) => p !== pid);
    if (left.length) reacts[emoji] = left;
    else delete reacts[emoji];
  } else {
    if (who.length >= MAX_REACT_PEOPLE) return null;
    reacts[emoji] = [...who, pid];
  }
  return { ...m, reacts };
}
