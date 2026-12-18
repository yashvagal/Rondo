// Personal call settings, kept in this browser only.
import { BehaviorSubject } from "rxjs";
import { pref, setPref } from "../api";
import { DEFAULT_VIEW, type ViewPrefs } from "../room/layout";

function stored<T>(key: string, fallback: T): BehaviorSubject<T> {
  const s = new BehaviorSubject<T>(pref(key, fallback));
  s.subscribe((v) => setPref(key, v));
  return s;
}

export const mirror$ = stored("mirror", true);
export const dataSaver$ = stored("dataSaver", false);
export const knockSound$ = stored("soundKnock", true);
export const chatSound$ = stored("soundChat", false);
// Adjust view: layout and which tiles show, kept for the next call. Older saves may miss newer keys.
export const view$ = new BehaviorSubject<ViewPrefs>({ ...DEFAULT_VIEW, ...pref<Partial<ViewPrefs>>("view", {}) });
view$.subscribe((v) => setPref("view", v));
