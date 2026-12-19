# Third-party notices

## Cloudflare Meet (cloudflare/orange), Jitsi Meet

`src/client/media/noise.ts` and the RNNoise AudioWorklet build served at
`/vendor/noise/noise-suppressor-worklet.esm.js` are adapted from Cloudflare Meet
(Copyright (c) 2024 Cloudflare, Inc.), which adapted them from Jitsi Meet (Copyright 8x8, Inc.).

Licensed under the Apache License, Version 2.0 (the "License"); you may not use these files except in
compliance with the License. You may obtain a copy of the License at
http://www.apache.org/licenses/LICENSE-2.0. Unless required by applicable law or agreed to in writing,
software distributed under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR
CONDITIONS OF ANY KIND, either express or implied. See the License for the specific language governing
permissions and limitations under the License.

Changes: rewritten as a smaller function for partytracks transforms; falls back to the unprocessed
microphone if the worklet fails to load.

## RNNoise

Copyright (c) 2017, Mozilla; 2007-2017 Jean-Marc Valin; 2005-2017 Xiph.Org Foundation; 2003-2004 Mark
Borgerding. Redistribution and use in source and binary forms, with or without modification, are
permitted under the BSD 3-Clause License (https://github.com/xiph/rnnoise/blob/main/COPYING).

## Google MediaPipe

`@mediapipe/tasks-vision` and the selfie segmenter model are Copyright Google LLC, licensed under the
Apache License, Version 2.0.

## partytracks, lucide-react

ISC License. partytracks Copyright Cloudflare, Inc.; Lucide Copyright Lucide Contributors.

## ical.js

`ical.js` 2.2.1 (Philipp Kewisch and contributors, Mozilla) is used unmodified to read calendar feeds.
Mozilla Public License, Version 2.0 (https://mozilla.org/MPL/2.0/). Its source is available at
https://github.com/kewisch/ical.js.

## Background photos

The place photos (loaded from images.unsplash.com when shown, not stored in this repo) (beach, lake, peaks, forest, night-sky, city, office, living-room, lounge, cafe, library) are
from Unsplash and used under the Unsplash License (https://unsplash.com/license): free to use, no permission or
credit needed, not to be sold unaltered or compiled into a competing photo service. Unsplash photo ids, in the
same order: 1507525428034-b723cf961d3e, 1501785888041-af3ef285b470, 1506905925346-21bda4d32df4,
1441974231531-c6227db76b6e, 1519681393784-d120267933ba, 1477959858617-67f85cf4f1df, 1497366811353-6870744d04b2,
1505691938895-1758d7feb511, 1524758631624-e2822e304c36, 1501339847302-ac426a4a7cbb, 1507842217343-583bb7270b66.
Unsplash resizes them to 1280x720. The Nightingale and Studiko backgrounds (public/backgrounds/*.svg) are our own
marks, made for Rondo; their wordmarks are drawn as outlines from Tinos (Apache License 2.0) and Geist (SIL Open Font License 1.1).
