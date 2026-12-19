import type { Allow } from "../../shared/perms";

export type { Allow };

export interface TrackMeta {
  sessionId: string;
  trackName: string;
  location?: "remote";
}

export interface PersonView {
  pid: string;
  name: string;
  role: "host" | "member" | "guest";
  cohost?: boolean;
  mic: boolean;
  cam: boolean;
  hand: number;
  tracks: { mic?: TrackMeta; cam?: TrackMeta; screen?: TrackMeta; screenAudio?: TrackMeta };
}

export interface RoomView {
  code: string;
  title: string;
  waiting: boolean;
  locked: boolean;
  recording: null | { startedAt: number };
  transcript: boolean;
  cap: "ok" | "warn" | "stop_new" | "halt";
  ink?: boolean; // everyone may draw on the shared screen
  allow?: Allow; // what people who aren't hosts may do
  spotlight?: string | null; // a host put this person on everyone's stage
  pinned?: { id: string; name: string; text: string } | null; // a chat message a host pinned
  localRec?: { name: string; startedAt: number } | null; // a host is recording the call to their own computer
  board?: { by: string; name: string; open: boolean } | null; // the shared whiteboard, and whether everyone may draw
  parent?: { code: string; title: string } | null; // this is a breakout room of that main room
  breakout?: { rooms: { code: string; name: string; names: string[] }[]; startedAt: number } | null; // open breakout rooms (names for hosts only)
}

export interface LobbyPerson {
  pid: string;
  name: string;
  since: number;
  note?: string;
}

export interface ChatFile {
  id: string;
  name: string;
  mime: string;
  bytes: number;
  url: string;
}

export interface ChatGif {
  url: string;
  w: number;
  h: number;
  title: string;
}

export interface ChatMsg {
  id: string;
  pid: string;
  name: string;
  text: string;
  at: number;
  file?: ChatFile;
  gif?: ChatGif;
  to?: string; // private message to this person
  toName?: string;
  reply?: { id: string; name: string; text: string };
  reacts?: Record<string, string[]>; // emoji -> pids
}

export interface CaptionLine {
  pid: string;
  name: string;
  text: string;
  final: boolean;
  at: number;
}

export type Phase = "connecting" | "lobby" | "in" | "rejected" | "denied" | "removed" | "ended";
