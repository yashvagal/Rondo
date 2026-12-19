// How the people and a shared screen are placed on the stage. Pure functions so the rules can be tested.
import type { PersonView } from "./types";

export type ViewMode = "auto" | "spotlight" | "sidebar" | "tiles";

export interface ViewPrefs {
  mode: ViewMode;
  hideNoVideo: boolean;
  showSelf: boolean;
}

export const DEFAULT_VIEW: ViewPrefs = { mode: "auto", hideNoVideo: false, showSelf: true };

// "board" is the shared whiteboard; its pid is the host who opened it.
export type StageItem = { kind: "person" | "screen" | "board"; pid: string };

export interface Arrangement {
  // One big item with a strip beside it (sidebar), one big item alone (spotlight), or an even grid.
  layout: "grid" | "focus" | "spotlight";
  main: StageItem | null;
  strip: StageItem[];
  grid: StageItem[];
  // The person's own tile when it is left off the stage: shown small in a corner.
  floatingSelf: boolean;
}

export function arrange(
  people: PersonView[],
  opts: { selfPid: string | undefined; pinned: string | null; speaker: string | null; view: ViewPrefs; boardBy?: string | null },
): Arrangement {
  const { selfPid, pinned, speaker, view } = opts;
  const sharer = people.find((p) => p.tracks.screen);
  // A shared screen wins over the whiteboard; the board comes back when the share stops.
  const shared: StageItem | null = sharer ? { kind: "screen", pid: sharer.pid } : opts.boardBy ? { kind: "board", pid: opts.boardBy } : null;
  const pinnedPerson = pinned && people.some((p) => p.pid === pinned) ? pinned : null;
  const others = people.filter((p) => p.pid !== selfPid);
  const self = people.find((p) => p.pid === selfPid);

  // Who gets a tile. The speaker, a pinned person and a raised hand always stay visible.
  const visible = people.filter((p) => {
    if (p.pid === selfPid) return view.showSelf;
    if (!view.hideNoVideo) return true;
    return p.cam || p.pid === speaker || p.pid === pinnedPerson || !!p.hand;
  });
  const floatingSelf = !!self && !view.showSelf && others.length > 0;
  const person = (p: PersonView): StageItem => ({ kind: "person", pid: p.pid });

  // Someone speaking who isn't you, else the first other person, else you.
  const loudest = (speaker && speaker !== selfPid && people.some((p) => p.pid === speaker) ? speaker : null) ?? others[0]?.pid ?? selfPid ?? null;

  let main: StageItem | null = null;
  if (shared) main = shared;
  else if (pinnedPerson) main = { kind: "person", pid: pinnedPerson };
  else if (view.mode === "spotlight" || view.mode === "sidebar") main = loudest ? { kind: "person", pid: loudest } : null;

  // Tiles mode keeps the even grid even when someone shares; the screen goes first in it.
  if (view.mode === "tiles" && !pinnedPerson) {
    const grid = visible.map(person);
    if (shared) grid.unshift(shared);
    return { layout: "grid", main: null, strip: [], grid, floatingSelf };
  }
  // Alone, or just one other person with nothing shared: the grid already looks like a spotlight.
  if (!main || (view.mode === "auto" && !shared && !pinnedPerson)) {
    return { layout: "grid", main: null, strip: [], grid: visible.map(person), floatingSelf };
  }
  if (view.mode === "spotlight") return { layout: "spotlight", main, strip: [], grid: [], floatingSelf: !!self && others.length > 0 && !(main.kind === "person" && main.pid === selfPid) };
  const strip = visible.filter((p) => !(main!.kind === "person" && main!.pid === p.pid)).map(person);
  return { layout: "focus", main, strip, grid: [], floatingSelf };
}

// Columns and tile width that make an even grid as large as the space allows.
export function gridFor(n: number, w: number, h: number, gap = 10, ratio = 1.6) {
  let best = { cols: 1, tileW: 0 };
  for (let cols = 1; cols <= Math.min(Math.max(n, 1), 5); cols++) {
    const rows = Math.ceil(n / cols);
    const tileW = Math.min((w - gap * (cols - 1)) / cols, ((h - gap * (rows - 1)) / rows) * ratio);
    if (tileW > best.tileW) best = { cols, tileW };
  }
  return { cols: best.cols, tileW: Math.max(120, Math.floor(best.tileW)) };
}

// Picks who is talking from audio levels, without jumping between people on every breath: a new
// person takes over only after being clearly loudest for a moment, and the last speaker is kept through
// short pauses.
export interface SpeakerState {
  current: string | null;
  candidate: string | null;
  since: number;
}

export const SPEECH_RMS = 0.025;
const TAKE_OVER_MS = 700;

export function nextSpeaker(state: SpeakerState, levels: Record<string, number>, now: number): SpeakerState {
  let top: string | null = null;
  let topLevel = SPEECH_RMS;
  for (const [pid, level] of Object.entries(levels)) {
    if (level > topLevel) {
      top = pid;
      topLevel = level;
    }
  }
  if (top && top === state.current) return { ...state, candidate: null };
  if (!top) {
    // Quiet room: the last speaker stays on the stage, unless they left.
    if (state.current && !(state.current in levels)) return { current: null, candidate: null, since: now };
    return { ...state, candidate: null };
  }
  if (!state.current) return { current: top, candidate: null, since: now };
  if (state.candidate !== top) return { ...state, candidate: top, since: now };
  if (now - state.since >= TAKE_OVER_MS) return { current: top, candidate: null, since: now };
  return state;
}
