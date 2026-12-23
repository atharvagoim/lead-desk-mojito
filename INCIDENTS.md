# Incidents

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
