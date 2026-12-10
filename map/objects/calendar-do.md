# CalendarFeed Durable Object (live)

`src/worker/calendar.ts`, class `CalendarFeed`, binding `CALENDAR`, one per owner email
(`idFromName(email)`), added as Durable Object migration `v2` in `wrangler.jsonc`.

- Input: POST from the Worker only, body `{url, force}` (the decrypted private iCal address).
- Fetches the feed (https only, no IP literals or localhost, 8 MB cap), parses it with ical.js 2.2.1
  (`parseIcs`), keeps the next 8 days in memory for 10 minutes. Nothing is written to Durable Object storage.
- Errors come back as codes (`bad_url`, `unreachable`, `calendar_<status>`, `not_a_calendar`, `too_large`,
  `unreadable`); the Worker turns them into plain messages and saves the last one on `calendar_feeds`.
