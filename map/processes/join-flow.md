# Join flow (live)

1. **Host** opens `/` or `/h/<code>` (Cloudflare Access app "Rondo (hosts)"). The Worker re-checks the
   Access JWT (`hostEmail`, `src/worker/access.ts:45`) and `HOST_EMAILS`, then signs a host token
   (`src/worker/index.ts:247`). The page then swaps the address bar to the guest link `/r/<code>` (Dec 11),
   so a link copied from the browser works for anyone; reloading `/r/` as a host goes back to `/h/` (step 2).
2. **Guest** opens `/r/<code>` (Access bypass app). The page asks `GET /api/guest/rooms/<code>`, which
   also says whether this browser already holds a valid host Access cookie for someone who may host the room
   (`canHostHere`, `src/worker/index.ts:114`); if so the page moves to `/h/<code>`. Guests see only "Ask to
   join" (no host sign-in link since Dec 10; Calla emails give organizers their own `/h/` link). The same
   answer carries `brand` (Dec 22), so guests are offered the room's company background just like hosts.
   Admins (all of Yash's own addresses, see objects/config.md) host every room. Since Dec 22 a calendar invite that already carries a Rondo link
   opens that room from the home page (`POST /api/host/calendar/room` with `code`: host if allowed, else the guest
   link), and admins see teammates' rooms on their calendar this week under "From your teammates" (`relatedRooms`
   in `src/worker/index.ts`, `relatedFrom` in `src/worker/cleanup.ts`).
   `POST /api/guest/rooms/<code>/knock` signs a guest token (`src/worker/index.ts:123`). No account, no storage.
3. Both connect `wss://.../ws/<code>?t=` (`src/worker/index.ts:665`). The Room DO puts guests in the
   lobby until a host admits them (or the waiting room is off), then sends a member token.
4. Media uses host or member tokens only (see [media](media.md)). Upload, adapter and tap tokens carry
   a `use` field and are refused everywhere else (`src/worker/tokens.ts:52`).
5. Removed people are stored as `removed:<pid>` and can't come back on the same token.
6. Host scope (`src/worker/hosts.ts`, `mayHost` in `src/worker/index.ts:525`): admins can host any room;
   domain hosts can host only rooms they made and Calla rooms for bookings they organize. Each host's home
   lists only their own rooms, Calla bookings and recordings.
7. **Home page** (`src/client/pages/Home.tsx`, helpers in `src/client/pages/homeLogic.ts`, Dec 18): the join box
   takes a code or any `/r/` or `/h/` link (`parseJoinCode`) and opens `/h/` for the host's own rooms, `/r/` for
   anything else. Each host gets a standing named room titled "Personal room", made by the page on first load
   (`POST /api/host/rooms`) and remembered in `localStorage` (`rondo-personalRoom`). "Add to calendar" is a plain
   Google Calendar template link (`addToCalendarUrl`); no Google API or sign-in.
