# Incidents

## 2026-12-23 — "Leads today" counter drops back to zero on the live site

**Report.** The "Leads today" counter sometimes dropped back to zero on the live site. It worked on the developer's laptop.

**How it was found.** The suspected cause was in `server/app.js`, which kept `leadsToday` as a variable in memory inside `createApp()`. A test (`test/stats.test.js`) started two app instances sharing one database, the way Lambda copies share the hosted database. It created a lead through one instance and checked `/api/stats` on both. The instance that took the lead returned 1; the other returned 0.

**Cause.** In production the API runs as several Lambda copies at once, and each request goes to any of them. Each copy had its own counter, which started at 0, and idle copies are shut down and replaced by new ones that also start at 0. So the number shown depended on which copy answered the request. On a laptop there is only one process, which is why the bug never showed up there. The counter had two smaller faults as well:
- It reset by `toDateString()`, which uses the server's timezone. On Lambda that is UTC, so it reset at 05:30 AM IST.
- It reset only when a new lead arrived, so a copy could show yesterday's count until the first lead of the day.

**Fix.** Removed the in-memory counter. `/api/stats` now counts the rows in `leads` whose `created_at` falls on the current IST day. The day comes from the injected `clock` and runs from 00:00:00.000 IST (inclusive) to 00:00 IST the next day (exclusive). It has an explicit `+05:30` offset, so the server's timezone does not matter. The response shape `{ leadsToday }` is unchanged.

**Tests added** (`test/stats.test.js`, run under `TZ=UTC`):
- Two instances sharing one database both return `{ leadsToday: 1 }` after one lead.
- Fixed clock with explicit `created_at` values around IST midnight. At 00:00 IST and at 23:59:59.999 IST on 23 Dec, the count includes 00:00, 05:29:59.999 and 23:59:59.999 IST on 23 Dec. It excludes 23:59:59.999 IST on 22 Dec and 00:00 IST on 24 Dec. At 23:59:59.999 IST on 22 Dec, only the 22 Dec lead counts.

**Follow-ups (not done here).**
- `created_at` is set by the database's clock, not the injected `clock`, so tests that create leads through `POST /api/leads` cannot pin the time.
- Each stats request is now one database query, about 10 ms in production.

## 2026-12-23 — Late-night leads missing from the morning summary

**Report.** Leads submitted late at night were not in the next morning's lead summary email.

**How it was found.** The suspected cause was in `digestWindow()` in `server/lib/digest.js`. The end of the window had an explicit `+05:30` offset; the start had none. To confirm it, a test was written (`test/digest.test.js`) that pins `TZ=UTC`, as on Lambda. It adds a lead at 2:00 AM IST on the previous day and expects that lead in the digest. The test failed: the digest came back empty. A boundary test showed the same thing: a lead at exactly 00:00 IST was dropped, while 23:59 IST was included.

**Cause.** The start of the window was built as `new Date(`${ymd}T00:00:00`)`. A date-time string with no offset is parsed in the server's local timezone. The code comment and the README assumed the server clock is IST because the API runs in the Mumbai region (ap-south-1). That assumption is wrong: AWS Lambda runs in UTC in every region. So the window started at 00:00 UTC, which is 05:30 AM IST. Every lead created between 00:00 and 05:29 IST was left out of every digest, and no later digest picked it up.

**Fix.** Added the explicit IST offset to the start of the window, matching the end: `new Date(`${ymd}T00:00:00+05:30`)`. The window is now 00:00:00.000 to 23:59:59.999 IST whatever the server's timezone. A check that ran `digestWindow` under UTC, Asia/Kolkata, America/Los_Angeles and Pacific/Kiritimati got the same window in each.

**Tests added** (`test/digest.test.js`, run under `TZ=UTC`):
- A lead at 2:00 AM IST yesterday is included.
- Leads at 00:00:00.000, 23:59 and 23:59:59.999 IST yesterday are included. Leads at 23:59:59.999 IST the day before and 00:00 IST today are excluded.

Also fixed: `npm test` could not find the tests. `node --test test/` passes a directory, and Node 21+ reads `--test` arguments only as files or glob patterns. The script is now `node --test "test/**/*.test.js"`.

**Follow-ups (not done here).**
- The README still says the Lambda server clock is IST. It should be corrected.
- Leads created between 00:00 and 05:29 IST before this fix were never in a summary. Look them up and send them to the sales head if needed.
