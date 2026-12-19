// Polls, questions (Q&A) and a shared countdown timer. The room keeps one Activity per call and runs every
// change through `applyActivity`; each person gets `activityFor`, which hides who voted for what.

export interface Poll {
  id: string;
  q: string;
  options: string[];
  votes: Record<string, number>; // pid -> option index; never sent to browsers
  open: boolean;
  by: string;
  at: number;
}

export interface Question {
  id: string;
  pid: string;
  name: string;
  text: string;
  at: number;
  ups: string[]; // pids who upvoted; only the count leaves the room
  answered: boolean;
}

export interface Timer {
  endsAt: number;
  secs: number;
  label: string;
  by: string;
}

export interface Activity {
  polls: Poll[];
  questions: Question[];
  timer: Timer | null;
}

export const EMPTY_ACTIVITY: Activity = { polls: [], questions: [], timer: null };

export const LIMITS = { polls: 20, options: 6, question: 300, pollQ: 200, option: 80, questions: 100, label: 40, timerMin: 10, timerMax: 3 * 3600 };

export interface Actor {
  pid: string;
  name: string;
  host: boolean;
  mayAsk: boolean; // chat is on for them (or they are a host)
}

export interface PollView {
  id: string;
  q: string;
  options: string[];
  counts: number[];
  total: number;
  open: boolean;
  by: string;
  mine: number | null;
}

export interface QuestionView {
  id: string;
  name: string;
  text: string;
  at: number;
  ups: number;
  upped: boolean;
  answered: boolean;
  mine: boolean;
}

export interface ActivityView {
  polls: PollView[];
  questions: QuestionView[];
  timer: Timer | null;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

export function activityFor(a: Activity, pid: string): ActivityView {
  return {
    polls: a.polls.map((p) => {
      const counts = p.options.map(() => 0);
      for (const v of Object.values(p.votes)) if (v >= 0 && v < counts.length) counts[v]++;
      return { id: p.id, q: p.q, options: p.options, counts, total: Object.keys(p.votes).length, open: p.open, by: p.by, mine: p.votes[pid] ?? null };
    }),
    questions: [...a.questions]
      .sort((x, y) => Number(x.answered) - Number(y.answered) || y.ups.length - x.ups.length || x.at - y.at)
      .map((q) => ({ id: q.id, name: q.name, text: q.text, at: q.at, ups: q.ups.length, upped: q.ups.includes(pid), answered: q.answered, mine: q.pid === pid })),
    timer: a.timer,
  };
}

export interface ActResult {
  next: Activity;
  notice?: string; // told to everyone else
}

// Returns null when nothing changes (bad input or not allowed), so the room can skip saving and sending.
export function applyActivity(a: Activity, me: Actor, msg: Record<string, unknown>, now: number, newId: () => string): ActResult | null {
  const op = msg.op;
  const pollAt = (id: unknown) => a.polls.findIndex((p) => p.id === id);
  const qAt = (id: unknown) => a.questions.findIndex((q) => q.id === id);
  const withPolls = (polls: Poll[]): Activity => ({ ...a, polls });
  const withQs = (questions: Question[]): Activity => ({ ...a, questions });

  switch (op) {
    case "poll": {
      if (!me.host) return null;
      const q = text(msg.q, LIMITS.pollQ);
      const options = (Array.isArray(msg.options) ? msg.options : []).map((o) => text(o, LIMITS.option)).filter(Boolean).slice(0, LIMITS.options);
      if (!q || options.length < 2 || new Set(options.map((o) => o.toLowerCase())).size !== options.length) return null;
      const poll: Poll = { id: newId(), q, options, votes: {}, open: true, by: me.name, at: now };
      return { next: withPolls([...a.polls, poll].slice(-LIMITS.polls)), notice: `${me.name} started a poll: ${q}` };
    }
    case "vote": {
      const i = pollAt(msg.id);
      const poll = a.polls[i];
      const choice = Number(msg.option);
      if (!poll || !poll.open || !Number.isInteger(choice) || choice < 0 || choice >= poll.options.length) return null;
      if (poll.votes[me.pid] === choice) return null;
      const polls = [...a.polls];
      polls[i] = { ...poll, votes: { ...poll.votes, [me.pid]: choice } };
      return { next: withPolls(polls) };
    }
    case "pollOpen": {
      const i = pollAt(msg.id);
      const poll = a.polls[i];
      if (!me.host || !poll || poll.open === !!msg.on) return null;
      const polls = [...a.polls];
      polls[i] = { ...poll, open: !!msg.on };
      return { next: withPolls(polls), notice: msg.on ? undefined : `${me.name} closed the poll: ${poll.q}` };
    }
    case "pollRemove": {
      if (!me.host || pollAt(msg.id) < 0) return null;
      return { next: withPolls(a.polls.filter((p) => p.id !== msg.id)) };
    }
    case "ask": {
      if (!me.mayAsk) return null;
      const t = text(msg.text, LIMITS.question);
      if (!t || a.questions.filter((q) => q.pid === me.pid && !q.answered).length >= 10) return null;
      const q: Question = { id: newId(), pid: me.pid, name: me.name, text: t, at: now, ups: [], answered: false };
      return { next: withQs([...a.questions, q].slice(-LIMITS.questions)) };
    }
    case "upvote": {
      const i = qAt(msg.id);
      const q = a.questions[i];
      if (!q || q.pid === me.pid || q.answered) return null;
      const ups = q.ups.includes(me.pid) ? q.ups.filter((p) => p !== me.pid) : [...q.ups, me.pid];
      const questions = [...a.questions];
      questions[i] = { ...q, ups };
      return { next: withQs(questions) };
    }
    case "answered": {
      const i = qAt(msg.id);
      const q = a.questions[i];
      if (!me.host || !q || q.answered === !!msg.on) return null;
      const questions = [...a.questions];
      questions[i] = { ...q, answered: !!msg.on };
      return { next: withQs(questions) };
    }
    case "unask": {
      const q = a.questions[qAt(msg.id)];
      if (!q || (!me.host && q.pid !== me.pid)) return null;
      return { next: withQs(a.questions.filter((x) => x !== q)) };
    }
    case "timer": {
      if (!me.host) return null;
      const secs = Math.round(Number(msg.secs));
      if (!Number.isFinite(secs) || secs < LIMITS.timerMin || secs > LIMITS.timerMax) return null;
      const label = text(msg.label, LIMITS.label);
      const mins = secs >= 60 ? `${Math.round(secs / 60)} min` : `${secs} sec`;
      return { next: { ...a, timer: { endsAt: now + secs * 1000, secs, label, by: me.name } }, notice: `${me.name} started a ${mins} timer${label ? `: ${label}` : ""}.` };
    }
    case "timerStop": {
      if (!me.host || !a.timer) return null;
      return { next: { ...a, timer: null } };
    }
  }
  return null;
}

// Results as plain text, for chat or a copy button: "Lunch? Pizza 3 (60%), Tacos 2 (40%). 5 votes."
export function pollSummary(p: PollView) {
  const parts = p.options.map((o, i) => `${o} ${p.counts[i]}${p.total ? ` (${Math.round((p.counts[i] / p.total) * 100)}%)` : ""}`);
  return `${p.q} ${parts.join(", ")}. ${p.total} vote${p.total === 1 ? "" : "s"}.`;
}

export function clockLeft(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
