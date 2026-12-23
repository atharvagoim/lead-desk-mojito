# Incidents

## 2026-12-23 — Duplicate leads and duplicate thank-you emails

**Report.** Some people got the thank-you message twice, and their lead showed up twice in the list.

**How it was found.** The suspected cause was in `POST /api/leads` in `server/app.js`. The enquiry form (`web/src/EnquiryForm.jsx`) creates a `submission_id` and keeps it until a send succeeds, so a second tap or a retry sends the same id. A test (`test/duplicate-leads.test.js`) sent two requests with the same `submission_id` at the same moment, to two app instances sharing one database. That produced 2 leads and 2 emails. A repeat sent later created a third lead. A failing mailer made the request return a 500 error page, and the lead was never saved.

**Cause.**
- The server stored `submission_id` but never used it, and nothing in the database stopped two leads having the same one.
- The route sent the thank-you email first, a network call that takes tens of milliseconds, and saved the lead only after that. Every repeat tap got its own email and its own lead. The long wait before the save gave two taps plenty of time to overlap.
- Because the email came first, a failed email meant the lead was lost while the visitor saw an error and tapped Send again.
- Mobile users on slow connections often tap twice, as the README notes, and Lambda may send each tap to a different copy of the API. So the fix has to be in the database, not in the memory of one copy.

**Fix.**
- **New migration `006_unique_submission_id.sql`.** Production already holds duplicates, so the migration first clears `submission_id` on the later copies of each duplicate (every copy after the lowest id). It then adds a unique index on `leads (submission_id)`. No lead is deleted. Leads without a `submission_id` are not affected, because the index allows any number of NULLs. Migrations 001 to 005 are unchanged.
- **Save first, without check-then-insert.** The route now runs `INSERT ... ON CONFLICT (submission_id) DO NOTHING`. The database decides which request wins, even when the requests reach different Lambda copies at the same moment. There is no read-then-write gap.
- **Email only for a new lead.** If the insert added no row, this is a repeat: the route returns `200` with the original lead's id and sends no email. A new lead gets `201` and the thank-you email, as before. The form treats both as success.
- **A blank `submission_id` (`""`) is treated as missing.** Otherwise every request with a blank id would match the first one and later leads would be silently dropped.

**Trade-off: email failures after the lead is saved.** If the thank-you email fails, the error is logged (`console.error`) and the visitor still gets `201`. That means the visitor may not get a thank-you email, and nothing retries it. The alternative is worse: an error would make the visitor send the form again, but the lead is already saved, so the repeat would get `200` and still no email. The lead itself, which is what the sales team needs, is never lost. Retrying failed emails (for example from the outbox) would close the gap but is not part of this fix.

**Deploy order matters.** `ON CONFLICT (submission_id)` needs the unique index. Run `npm run migrate` in production (it applies 004, 005 and 006) **before** the new code goes live. Otherwise every enquiry fails with an SQL error.

**Tests added** (`test/duplicate-leads.test.js`):
- Two simultaneous sends with the same `submission_id` to two instances produce one lead and one email. Both get a success status (one `201`, one `200`) with the same id.
- A repeat sent later returns `200` with the original id and sends no email.
- Requests with no `submission_id`, with `null` or with `""` each still create their own lead and email (`201`). Different ids create separate leads.
- When the mailer throws, the lead is saved, the response is `201`, and the error is logged.
- The migration is checked on a database at 005 that already holds duplicates. Every lead is kept, and the earliest copy keeps its `submission_id` while later copies are cleared. A new duplicate is then rejected, and several leads without a `submission_id` are still allowed.

**Follow-ups (not done here).**
- Duplicates already in production stay as separate leads; only their `submission_id` is cleared. They can be found by name, email and time and merged by hand.
- If the first send succeeds but the response never reaches the browser, the form keeps the same id. If the visitor then edits the form and sends again, the edits are treated as a repeat and not saved.

## 2026-12-23 — Notes show up empty after migration 003

**Report.** After the latest database migration, the notes on every lead showed up empty.

**How it was found.** The suspected cause was the copy step in `server/migrations/003_notes_content.sql`. A test (`test/notes-migration.test.js`) reproduced the order of events in production:
1. Apply only migrations 001 and 002.
2. Insert a note with `body`, as the app did then.
3. Apply the remaining migrations, as on the next deploy.
4. Open the lead through `GET /api/leads/:id`.

The note came back with `text: null`. Separately, `server/seed.js` turned out to insert notes with `body` only, so every freshly seeded local database had the same empty notes.

**Cause.** Migration 003 added the new `content` column and then ran `UPDATE notes SET content = body WHERE content IS NOT NULL`. A column that has just been added is NULL in every row, so the condition matched nothing and no note was copied. The condition should have been `IS NULL`. Since 003, the app reads notes from `content` (`notes.content AS text`), so every note written before 003 showed as empty. Notes added through the app since then write both columns and were not affected. The seed script was not updated with the migration and kept writing `body` only.

**Fix.**
- New migration `005_backfill_notes_content.sql`: `UPDATE notes SET content = body WHERE content IS NULL`. It fills only the notes 003 missed. Notes that already have `content` are left alone, even where it differs from `body`. Migrations 001 to 004 are unchanged, because they have already run in production. `body` is kept, as 003 intended.
- `server/seed.js` now writes the note text to both `body` and `content`.

Checks:
- On a copy of a local database seeded before the fix (399 notes, all with NULL `content`), `npm run migrate` applied 004 and 005. Afterwards no notes had NULL `content`, and every note's `content` equalled its `body`.
- A fresh `npm run seed` against a temporary `DB_PATH` produced 399 notes, all with `content` filled.

**Tests added** (`test/notes-migration.test.js`):
- A note written while only 001 and 002 were applied returns its text from `GET /api/leads/:id` after all migrations.
- With 001 to 004 applied, the backfill fills a note that has `body` only. It leaves alone a note whose `content` differs from its `body`.

**Follow-ups (not done here).**
- Run `npm run migrate` in production to apply 004 and 005. The README's "Production" section says 001 to 003 are applied.
- Before `body` is dropped in a later release, check that no notes have NULL `content`.

## 2026-12-23 — Sales manager can see Accounts leads

**Report.** A sales manager could see leads that belong to the Accounts team.

**How it was found.** The suspected cause was in `leadScope()` in `server/lib/access.js` and in the two single-lead routes in `server/app.js`. Every route that reads or changes lead data was checked. A test (`test/access.test.js`) then tried each refused access. Before the fix:
- A sales manager's list included both accounts leads.
- A sales manager could open an accounts lead (200) and add a note to it (201).
- A sales member could open a colleague's lead (200) and add a note to it (201).
- A sales member could open and add a note to an Accounts lead that has no owner.

**Cause.** There were two faults:
1. `leadScope()` gave managers the same filter as admins (`1 = 1`, every lead), although the documented rule is "every lead in their team". This is what the sales manager saw in the list.
2. `GET /api/leads/:id` and `POST /api/leads/:id/notes` checked only that the user was signed in. They did not apply `leadScope()` at all. Any user, of any role, could read any lead with its notes, or add a note to it, by changing the id in the URL.

**Fix.**
- `leadScope()` now returns `leads.team = ?` for managers. Admins and members are unchanged.
- The single-lead and add-note routes now look up the lead with `leads.id = ? AND (<leadScope where>)`. A lead outside the user's scope gets the same `404 Lead not found` as a lead that does not exist, so its existence is not revealed.
- `leadScope()` remains the only place the access rules are written down.

**Tests added** (`test/access.test.js`):
- Refused: a sales manager cannot list, open or add a note to an accounts lead. A member cannot open or add a note to a colleague's lead, or to another team's unassigned lead. In each refused note case, no note is written.
- Still allowed: an admin can list, open and add notes to every lead. Each manager can do so for every lead in their own team. A member can do so for their own leads and their team's unassigned leads. A lead id that does not exist is still 404.

**Other access gaps found (not fixed here).**
- **`POST /api/internal/digest` is public.** Anyone can call it. It returns every lead created the previous day, from all teams, with names and emails, and sends another summary email each time it is called.
- **Identity is just the `x-user-id` header.** Anyone who can reach the API can claim to be any user, the admin included, by sending that header. No access filter can stop this. The README describes it as a deliberate setup with no login screen, but it means none of these rules hold against a deliberate attempt.
- **`GET /api/users` is public.** It lists every user's id, name, role and team without a signed-in user. That makes it easy to pick an id to impersonate.
- **`GET /api/stats` is public** and counts today's leads across all teams. It shows a number, not lead data.
- **The morning summary includes Accounts leads.** It goes to the sales head and lists every lead from the previous day, whatever the team. This may be intended; it should be confirmed.

## 2026-12-23 — Leads list takes several seconds to load

**Report.** The leads list took several seconds to load once there were a few hundred leads.

**How it was found.** The suspected cause was in `GET /api/leads` in `server/app.js`, which ran two extra queries for each lead. A test (`test/leads-list.test.js`) counted every statement the app ran on the database while listing leads. The listing took 4 queries with 1 lead and 62 with 30 leads: 2 fixed queries (the signed-in user and the list) plus 2 per lead.

**Cause.** After loading the list, the route looped over the leads and ran two queries for each: the owner's name and the number of notes. In production each query is a network round trip of about 10 ms to the hosted database. With 300 leads that is about 600 extra round trips, or about 6 seconds. Locally the database is a file on disk, so the same loop takes a few milliseconds and the problem is hard to see. Also, `notes` had no index on `lead_id`, so SQLite built a temporary index on every listing, and the lead page scanned the whole notes table.

**Fix.**
- The list is now one query: `LEFT JOIN users` for `owner_name` and `LEFT JOIN notes` with `COUNT(notes.id) ... GROUP BY leads.id` for `notes_count`. Listing now takes 2 queries in all, whatever the number of leads.
- The response fields, their order, the newest-first order and the access filter (`leadScope`) are unchanged.
- New migration `004_notes_lead_id_index.sql` adds an index on `notes (lead_id)`; migrations 001 to 003 are untouched. `EXPLAIN QUERY PLAN` confirms that both the list and the lead page now use it.

**Tests added** (`test/leads-list.test.js`):
- Listing 1 lead and listing 30 leads make the same number of queries.
- The output is unchanged. Unassigned leads appear with `owner_name: null`, leads with no notes show `notes_count: 0`, and the newest lead comes first. The fields come in the same order as before, and a member still sees only their own and unassigned leads in their team. This test passed before the fix as well, which confirms that it describes the old behaviour.

**Follow-ups (not done here).**
- The list has no pagination, so its size and the `ORDER BY` sort still grow with the number of leads.
- The access rules in `leadScope` are being handled as a separate bug.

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
