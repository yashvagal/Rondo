// Who may host. HOST_EMAILS holds exact addresses (Yash's own, the admins) and "@domain" entries
// (everyone at that domain, e.g. "@nightingalesolution.com"). Admins see every room and recording;
// a domain host sees only the rooms they made and the Calla bookings they organize.

export interface HostList {
  emails: string[];
  domains: string[];
}

export function parseHosts(raw: string | undefined): HostList {
  const out: HostList = { emails: [], domains: [] };
  for (const part of (raw || "").split(",")) {
    const v = part.trim().toLowerCase();
    if (!v) continue;
    if (v.startsWith("@")) {
      if (/^@[a-z0-9.-]+\.[a-z]{2,}$/.test(v)) out.domains.push(v.slice(1));
    } else if (/^[^@\s]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(v)) out.emails.push(v);
  }
  return out;
}

const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1);

export function isHost(list: HostList, email: string): boolean {
  const e = email.trim().toLowerCase();
  if (!e.includes("@")) return false;
  return list.emails.includes(e) || list.domains.includes(domainOf(e));
}

export function isAdmin(list: HostList, email: string): boolean {
  return list.emails.includes(email.trim().toLowerCase());
}

// Addresses whose rooms a host sees on their home page: all admin addresses for an admin (Yash signs in
// with any of his own addresses and sees the same rooms), otherwise just their own.
export function ownersFor(list: HostList, email: string): string[] {
  const e = email.trim().toLowerCase();
  return isAdmin(list, e) ? list.emails : [e];
}

// Meetings owned by these domains are Nightingale's: their Cairn notes go only to the Nightingale workspace
// (never Studiko, whose meeting titles can name study partners), and their rooms offer only the Nightingale
// background (see cairn.ts and the brand route in index.ts).
const PRIVATE_DOMAINS = ["nightingalesolution.com", "curanostics.health"];
// Curanostics' own Gmail account counts as Curanostics too.
const PRIVATE_EMAILS = ["curanostics@gmail.com"];

export function isPrivateOwner(email: string | null | undefined): boolean {
  if (!email || !email.includes("@")) return false;
  const e = email.trim().toLowerCase();
  return PRIVATE_DOMAINS.includes(domainOf(e)) || PRIVATE_EMAILS.includes(e);
}
