// Personal call settings, kept in this browser only.
import { BehaviorSubject } from "rxjs";
import { pref, setPref } from "../api";

function stored<T>(key: string, fallback: T): BehaviorSubject<T> {
  const s = new BehaviorSubject<T>(pref(key, fallback));
  s.subscribe((v) => setPref(key, v));
  return s;
}

export const mirror$ = stored("mirror", true);
export const dataSaver$ = stored("dataSaver", false);
export const knockSound$ = stored("soundKnock", true);
export const chatSound$ = stored("soundChat", false);
