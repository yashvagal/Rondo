// Plain helpers behind the home page, kept apart from React so they can be tested.

export interface WeekItem {
  key: string;
  title: string;
  startAt: number;
  endAt: number;
  who: string;
}

const CODE = /^[a-z0-9-]{3,20}$/;

// Accepts a bare code ("6e6-uxj-h6p"), a code with spaces or capitals, or any Rondo link that has /r/<code> or /h/<code> in it.
export function parseJoinCode(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  const inLink = /\/(?:r|h)\/([A-Za-z0-9-]{3,20})(?:[/?#]|$)/.exec(raw);
  const code = (inLink ? inLink[1] : raw.replace(/\s+/g, "")).toLowerCase();
  return CODE.test(code) ? code : null;
}

export function greeting(hour: number) {
  if (hour < 5) return "Working late";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export function firstName(saved: string) {
  const first = saved.trim().split(/\s+/)[0] ?? "";
  return first.length > 24 ? "" : first;
}

const dayKey = (t: number) => new Date(t).toDateString();

export function dayLabel(t: number, now: number) {
  const d = new Date(t);
  if (dayKey(t) === dayKey(now)) return `Today, ${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}`;
  if (dayKey(t) === dayKey(now + 86400_000)) return `Tomorrow, ${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}`;
  return d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
}

// Items that already ended are dropped; the rest are sorted and grouped by calendar day.
export function groupByDay<T extends WeekItem>(items: T[], now: number): { label: string; items: T[] }[] {
  const out: { key: string; label: string; items: T[] }[] = [];
  for (const it of [...items].filter((i) => i.endAt > now).sort((a, b) => a.startAt - b.startAt)) {
    const key = dayKey(it.startAt);
    let group = out.find((g) => g.key === key);
    if (!group) {
      group = { key, label: dayLabel(it.startAt, now), items: [] };
      out.push(group);
    }
    group.items.push(it);
  }
  return out.map(({ label, items: list }) => ({ label, items: list }));
}

export const WEEK_PREVIEW = 12;

// The first `max` meetings, keeping their day groups (a day cut short keeps its label).
export function limitWeek<T>(groups: { label: string; items: T[] }[], max: number): { label: string; items: T[] }[] {
  const out: { label: string; items: T[] }[] = [];
  let left = max;
  for (const g of groups) {
    if (left <= 0) break;
    out.push({ label: g.label, items: g.items.slice(0, left) });
    left -= g.items.length;
  }
  return out;
}

export function nextUp<T extends WeekItem>(items: T[], now: number): T | null {
  return [...items].filter((i) => i.endAt > now).sort((a, b) => a.startAt - b.startAt)[0] ?? null;
}

export function leftToday(items: WeekItem[], now: number) {
  return items.filter((i) => i.endAt > now && dayKey(i.startAt) === dayKey(now)).length;
}

export function startsIn(startAt: number, endAt: number, now: number) {
  if (startAt <= now && endAt > now) return "happening now";
  const mins = Math.round((startAt - now) / 60000);
  if (mins < 1) return "starting now";
  if (mins < 60) return `in ${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `in ${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.round(hours / 24);
  return `in ${days} day${days === 1 ? "" : "s"}`;
}

export function todayLine(items: WeekItem[], now: number) {
  const left = leftToday(items, now);
  const next = nextUp(items, now);
  const count = left === 0 ? "No more meetings today." : `${left} meeting${left === 1 ? "" : "s"} left today.`;
  if (!next || left === 0) return count;
  const when = startsIn(next.startAt, next.endAt, now);
  return when === "happening now" ? `${count} One is happening now.` : `${count} The next one starts ${when}.`;
}

// Google Calendar's public "new event" link: no API, no sign-in on our side, the person saves it in their own calendar.
export function addToCalendarUrl(title: string, link: string, start = Date.now() + 3600_000, minutes = 30) {
  const at = new Date(Math.ceil(start / 1800_000) * 1800_000);
  const end = new Date(at.getTime() + minutes * 60_000);
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const q = new URLSearchParams({ action: "TEMPLATE", text: title, dates: `${fmt(at)}/${fmt(end)}`, details: `Join on Rondo: ${link}`, location: link });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

export function usageWord(state: string) {
  if (state === "ok") return { word: "All good", tone: "good" as const };
  if (state === "warn") return { word: "Getting close", tone: "warn" as const };
  if (state === "stop_new") return { word: "New calls paused", tone: "stop" as const };
  return { word: "Calls paused", tone: "stop" as const };
}

export const PERSONAL_TITLE = "Personal room";
