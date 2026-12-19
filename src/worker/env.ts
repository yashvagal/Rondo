import type { AccessEnv } from "./access";

export interface Env extends AccessEnv {
  ASSETS: Fetcher;
  DB: D1Database;
  REC: R2Bucket;
  ROOM: DurableObjectNamespace;
  CALENDAR: DurableObjectNamespace; // CalendarFeed: fetches and parses a host's calendar (calendar.ts)
  POSTIE_DB?: D1Database;

  PUBLIC_URL: string; // https://rondo.studiko.app
  REALTIME_APP_ID: string;
  REALTIME_APP_SECRET: string;
  TURN_KEY_ID?: string;
  TURN_KEY_SECRET?: string;
  TOKEN_SECRET: string;
  CF_ACCOUNT_ID?: string;
  CF_ANALYTICS_TOKEN?: string; // optional: Account Analytics Read, makes the usage check exact

  // Usage cap, in GB of Realtime egress per calendar month (SFU and TURN share 1,000 GB free).
  CAP_WARN_GB?: string;
  CAP_STOP_NEW_GB?: string;
  CAP_HALT_GB?: string;
  REC_MAX_GB?: string; // R2 storage cap for recordings (10 GB free)
  REC_RETENTION_DAYS?: string;
  MAX_PEOPLE?: string;
  DEV_HOST_EMAIL?: string; // local wrangler dev only

  // Cairn meeting log (optional): a Studiko workspace API token as a secret, and the "Rondo meetings" database id.
  CAIRN_API_KEY?: string;
  CAIRN_URL?: string;
  CAIRN_MEETINGS_DB?: string; // Studiko workspace
  CAIRN_MEETINGS_DB_NIGHTINGALE?: string; // Nightingale workspace (Nightingale and Curanostics rooms)
}

export const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};
