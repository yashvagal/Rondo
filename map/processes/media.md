# Media and the Realtime proxy (live)

- Browsers use partytracks against `/pt/*` (`src/worker/proxy.ts:25`), never Realtime directly.
- Gate: host/member token in `X-Rondo-Token`; `sessions/new` also asks the Room DO `/allowed` and sets
  an HMAC cookie tying the session to that person; other calls need the cookie (`src/worker/proxy.ts:55`).
- Only session endpoints pass (`SESSION_PATH`, line 12). Request headers are rebuilt, so cookies and
  Access tokens never reach Cloudflare's API.
- A forwarded call that gets no response at all is tried once more after 250 ms (`realtimeFetch`, Dec 22); a 5xx
  answer is passed on and logged with the endpoint only ("realtime upstream error").
- Cameras send three simulcast layers (`src/client/room/useCall.ts`); tiles pull `h`, `m` or `l` by size
  (`src/client/pages/Call.tsx`, `ridFor`); Data saver forces `l` for camera tiles, screens stay sharp. Audio is pulled
  once per person (`src/client/components/AudioOut.tsx`) and pulled again when the media session is rebuilt.
- Reconnects (Dec 16): one media session per call, created with the first token (`useCall.ts`, `tokenRef`);
  a new token on a socket reconnect no longer rebuilds it. Saved mic and camera choices (`rondo-micOn`,
  `rondo-camOn`) follow only clicks (`src/client/media/local.ts`, `remember`); leaving and host mute use
  `release()` and `muteMic()`, which don't save. Joining holds the camera and mic for 4 seconds
  (`holdForHandover`) so the camera doesn't restart between the join screen and the call.
  The waiting room (Dec 23) shows the same preview (`Preview` from `Join.tsx` in `Call.tsx`'s lobby screen), which
  keeps the camera and mic running while a guest waits; before, they stopped after the 4-second hold and restarted
  cold when the guest was let in, and guests had no video or sound until they rejoined.
- Blur (MediaPipe) and noise suppression (RNNoise) run in the browser (`src/client/media/`).
  Background start (Dec 29, `src/client/media/blur.ts`): the segmenter tries the GPU and falls back to the CPU;
  blur is drawn by scaling down and up instead of `ctx.filter` (missing in some browsers). `bgStatus$` (off,
  loading, on, failed) drives a message under the picker in `Backgrounds.tsx`: loading the first time, and if it
  can't start, that others see the camera as is and to reload or use Chrome or Edge.
- Noise filter guards (Dec 18): `wakeAudio` (`src/client/media/wake.ts`) resumes a suspended or interrupted
  AudioContext on the next tap. Apple WebKit (every iOS/iPadOS browser and Mac Safari) skips RNNoise and keeps the
  device's own noise reduction (`noise.ts`, `isAppleWebKit`); any browser bypasses the filter to the raw mic if it
  stays silent while the mic hears speech for 3 seconds (`filterLooksStuck`).
- Mic and camera state (Jan 1): every meeting starts with both on (`micOnAtStart`/`camOnAtStart` in
  `src/client/media/local.ts`), except that a tab keeps its own last choice across reloads (`tabChoice`,
  sessionStorage), so a reload mid-call never switches on a mic or camera you turned off. Buttons on the join
  screen, in the call bar and in the mini window show the person's choice (`useDevice` in `Join.tsx`), not whether
  frames flow yet, so a slow camera no longer reads "Turn camera on" and a click no longer switches it off. If a
  wanted camera or mic hasn't started in 10 seconds, the join screen and the call say so (`stallText`). Found in
  the Jan 1 live test, when Chrome's camera stopped answering every tab.
- Session rebuild (Dec 18): `useCall.ts` rebuilds the media session when it hasn't connected for 20 seconds
  (a slow camera used to leave it dead with a 410).
- Side panel (Dec 10): one card with Chat, People and Settings tabs (`src/client/pages/CallPanels.tsx`). Personal
  settings live only in the browser's localStorage (`src/client/media/callPrefs.ts`: `rondo-mirror`, `rondo-dataSaver`,
  `rondo-soundKnock`, `rondo-soundChat`); nothing goes to the server. Host meeting toggles in Settings send the same
  `waiting`, `lock` and `muteAll` socket messages as the Host controls menu.
- Backgrounds: company pictures (Nightingale, Studiko) are bundled from `src/client/media/brand/` into `/assets/`
  (public, so guests can use them, Dec 22); places hotlink Unsplash; presets are drawn in code.
- Self view (Dec 19): your own view is mirrored when "Mirror my video" is on, except while a picture background
  is on (`selfMirror$` in `src/client/media/local.ts`), so a company name or sign reads the right way round.
  Others always see the camera unmirrored.
- Call screen (Dec 18): no header. The bottom bar (`Call.tsx` footer, parts in `src/client/pages/CallBar.tsx`) has
  time and title on the left; split mic and camera buttons with device menus, present, reactions, hand, More and
  Leave in the middle; meeting details, people, chat and host controls on the right. Under 860px the sides hide
  and their items move into More.
- Stage layout rules are pure functions in `src/client/room/layout.ts` (`arrange`, `gridFor`, `nextSpeaker`;
  tests in `test/layout.test.ts`): Auto, Spotlight, Sidebar, Tiles, hide people without video, hide your own tile
  (it floats in a corner). Saved as `rondo-view` (`callPrefs.ts`, `view$`). A shared screen fills the stage height
  with people in a strip on the right (below it when narrow). The active speaker comes from everyone's audio
  levels (`useActiveSpeaker` in `src/client/components/useAudioLevel.ts`).
- Ending a call (Dec 23): `local.endCall()` (`src/client/media/local.ts`) lets go of the mic (normally kept open,
  `retainIdleTrack`) and camera, and picture-in-picture closes and stops reopening on tab switches (`usePip(..., live)`),
  however the call ends; before, the mic stayed open and note takers (Granola, Minuet) kept recording.
- New people's video and sound (Dec 29): a browser announces its tracks to the room only once its own connection
  is up (`useCall.ts`, `peerConnectionState$` connected), so nobody pulls a new person's tracks before they can flow.
  Each pulled video (`usePulledVideo` in `Tile.tsx`) and sound (`useRemoteAudio` in `AudioOut.tsx`) is checked after
  8 seconds (`receivesNothing` in `media/stats.ts`); if no bytes arrived it is pulled again, up to 3 times, and the
  room logs "media diag: repull" (no names). Each of the mic and camera is announced as soon as it is ready
  (`startWith(null)` in `useCall.ts`, Jan 1): a mic that never started sending used to hold back the camera too,
  so a new phone's video reached nobody. A mic or camera that is on but not going out 15 seconds after the
  connection is up logs "media diag: unsent" (no names). Log sampling is 100% (`wrangler.jsonc`) while this is watched.
- Presenting (Dec 23): one presenter at a time. Presenting while someone shares takes over: the Room strips the old
  presenter's screen tracks and sends them `stopShare` with `takeover` (`src/worker/room.ts`, tracks case);
  `replacedScreens` drops a late update that still carries the old screen. A shared screen sits in an absolutely
  positioned box (`.main.is-screen .is-main`), so a tall phone screen fits instead of showing its top half.
- Picture-in-picture (`src/client/pages/Pip.tsx`): Chrome and Edge open a Document Picture-in-Picture window with
  the speaker or screen, your view, the last caption and mic, camera, hand and leave; React renders it through a
  portal. It reuses video already pulled for the stage (`stageVideo$` in `Tile.tsx`) instead of pulling again.
  Other browsers float the main video. Chrome may open it when you switch tabs (`enterpictureinpicture`).
  Leave in the mini window (Dec 29): for the host it asks "Leave, others stay", "End for everyone" or Cancel inside
  the mini window (`onEndAll`); others leave straight away. Before, it closed the mini window and opened the
  choice in the call tab, which was hidden behind other windows, so nothing seemed to happen.
  Since Dec 23 the mini window has Present too (anyone allowed to share; `share` prop, `toggleShareFromPip` in
  `Call.tsx`), with "Present instead of <name>" while someone else shares. If the browser won't start a share from
  there, the call window says to use Present there. Presenting re-enables the share source first, since a cancelled
  picker switched it off and Present then did nothing. Tablets: below 900px the presenting bar is compact (words kept
  for screen readers and Minuet) and sits at the bottom of the stage; below 700px just under the drawing tools.
  Safari on iPad and iPhone offers no screen sharing to websites, so Present is hidden there.
- Drawing on a shared screen (Dec 18): `src/client/pages/Ink.tsx` puts a canvas over the screen when it is the
  main item (not in Tiles mode) with a Draw button and a tool bar (pen, highlighter, arrow, box, text, laser,
  eraser, colours, undo, clear, Save image as PNG on the device). Drawing math in `src/client/room/ink.ts`
  (picture rect inside the box, line simplifying, eraser hits); laser dots skip React state (`laser$` in
  `useRoomSocket.ts`). Room side: see objects/room-do.md.
- People and host controls (Dec 18): `src/client/pages/PeoplePane.tsx` (People tab, `PersonMenu` also used on
  video tiles: message privately, spotlight for everyone, ask to unmute, mute, lower hand, co-host, remove)
  with styles in `controls.css`. Host controls in `Call.tsx` add Lower all hands, Remove the spotlight and the
  "Let everyone" switches. A host's spotlight acts like a pin on everyone's stage unless they pinned someone
  themselves. Private chat lives in `ChatPane` (`to`).
  Person menus (Dec 29) open in a floating layer (`FloatingMenu` in `PeoplePane.tsx`, used by the People tab
  and tiles) placed beside the button and kept on screen, inside the call's main landmark. In the People tab the
  menu used to sit inside the row, where the shared `.menu` rule squeezed it to a thin empty bar with the
  options spilling out below.
- Stylesheet order (Dec 29): `src/client/main.tsx` imports `styles.css` first, so each page's own stylesheet
  (activities.css, controls.css and the rest, imported by its component) wins ties with the base rules. Before,
  the base loaded last and silently beat them (the squeezed person menu, and the timer's minutes box stretched
  full width). Checked by comparing computed styles in 36 call and home states before and after: only the
  Activities panel changed.
- Sounds (knock, chat tick, speaker test) are WAVs built in code (`src/client/media/chime.ts`) and follow the chosen speaker.
- Shortcuts: Ctrl/Cmd+D mic, Ctrl/Cmd+E camera, Ctrl/Cmd+Shift+H hand, Ctrl/Cmd+Shift+C chat, Esc closes (`Call.tsx`). Full screen is in More.
