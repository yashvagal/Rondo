export interface TrackMeta {
  sessionId: string;
  trackName: string;
  location?: "remote";
}

export interface PersonView {
  pid: string;
  name: string;
  role: "host" | "member" | "guest";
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
}

export interface LobbyPerson {
  pid: string;
  name: string;
  since: number;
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
}

export interface CaptionLine {
  pid: string;
  name: string;
  text: string;
  final: boolean;
  at: number;
}

export type Phase = "connecting" | "lobby" | "in" | "rejected" | "denied" | "removed" | "ended";
