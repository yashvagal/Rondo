// What people who aren't hosts may do in a call. Hosts (and co-hosts) can always do everything; these
// switches only limit everyone else. The room enforces them; the browser hides what's switched off.

export interface Allow {
  share: boolean;
  chat: boolean;
  react: boolean;
  unmute: boolean;
}

export const DEFAULT_ALLOW: Allow = { share: true, chat: true, react: true, unmute: true };

const KEYS = ["share", "chat", "react", "unmute"] as const;

export function cleanAllow(raw: unknown, current: Allow): Allow {
  const next = { ...current };
  if (!raw || typeof raw !== "object") return next;
  const r = raw as Record<string, unknown>;
  for (const k of KEYS) if (typeof r[k] === "boolean") next[k] = r[k] as boolean;
  return next;
}

const SAY: Record<keyof Allow, string> = {
  share: "share their screen",
  chat: "send chat messages",
  react: "send reactions",
  unmute: "unmute",
};

// One notice line per switch that changed, for everyone who isn't a host.
export function allowNotices(before: Allow, after: Allow, by: string): string[] {
  const out: string[] = [];
  for (const k of KEYS) {
    if (before[k] === after[k]) continue;
    out.push(after[k] ? `${by} let everyone ${SAY[k]} again.` : `${by} turned off the option to ${SAY[k]}.`);
  }
  return out;
}

// A short note someone waiting in the lobby can send to the host ("I'm the 3pm candidate").
export function cleanNote(v: unknown): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 140) : "";
}
