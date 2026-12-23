# Incidents

Six reported bugs, fixed on 2026-12-23. For each one, the suspected cause was confirmed with a test that failed before the fix and passes after it. Every one of these tests was checked again afterwards: with only that fix removed, its own tests fail and no others do.

## 1. Late-night leads missing from the morning summary

**Problem.** Leads that came in late at night were missing from the next morning's summary email.

**How it was found.** The end of the summary window had a `+05:30` offset and the start had none. A test that runs with `TZ=UTC`, as on Lambda, added a lead at 2:00 AM IST the day before and checked the summary. The lead was missing.

**Root cause.** `server/lib/digest.js` built the start of the window as `` new Date(`${ymd}T00:00:00`) ``. A date with no offset is read in the server's own timezone. The code and the README assumed that is IST because the API runs in the Mumbai region, but AWS Lambda runs in UTC in every region. So the window started at 05:30 AM IST, and leads from 00:00 to 05:29 IST were never in any summary.

**Fix.** The start now has an explicit offset, `` new Date(`${ymd}T00:00:00+05:30`) ``, like the end (commit `e3d1583`). The same commit fixed `npm test`: `node --test test/` passed a directory, which Node 21 and later do not accept. The script is now `node --test "test/**/*.test.js"`.

**Test.** `test/digest.test.js`:
- "digest includes a lead from 2:00 AM IST yesterday when the server runs in UTC"
- "digest covers exactly 00:00 to 23:59 IST yesterday"

## 2. "Leads today" counter resetting to zero

**Problem.** The "Leads today" counter sometimes dropped back to zero on the live site. It worked on the developer's laptop.

**How it was found.** A test started two copies of the app sharing one database and created a lead through one of them. That copy reported 1; the other reported 0.

**Root cause.** `server/app.js` kept `leadsToday` in memory. Lambda runs several copies of the API, so each had its own count, and new copies started at 0. On a laptop there is only one copy, which is why it worked there. The counter also reset by `toDateString()`, in the server's timezone (UTC on Lambda), so it reset at 05:30 AM IST.

**Fix.** The in-memory counter is gone. `GET /api/stats` counts the leads in the database created between 00:00 IST today and 00:00 IST tomorrow. "Today" comes from the injected `clock`, with an explicit `+05:30` offset. The response is still `{ leadsToday }` (commit `3678cd4`).

**Test.** `test/stats.test.js`:
- "leads today is the same on every instance that shares the database"
- "leads today counts the IST day just after IST midnight"
- "leads today counts the IST day just before IST midnight"
- "leads today counts the previous IST day one millisecond before IST midnight"

## 3. Slow leads list

**Problem.** The leads list took several seconds to load once there were a few hundred leads.

**How it was found.** A test counted the database queries made by `GET /api/leads`. The list took 4 queries with 1 lead and 62 with 30 leads.

**Root cause.** In `server/app.js`, the route ran two extra queries for each lead: the owner's name and the number of notes. In production each query is a round trip of about 10 ms to the hosted database, so 300 leads cost about 6 seconds. `notes.lead_id` also had no index.

**Fix.** The list is now one query: `LEFT JOIN users` for the owner's name and `COUNT(notes.id) ... GROUP BY leads.id` for the note count. A listing now takes 2 queries in all: the signed-in user and the list. The response fields, their order and the access filter are unchanged. The new migration `server/migrations/004_notes_lead_id_index.sql` adds an index on `notes (lead_id)` (commit `c7fcf07`).

**Test.** `test/leads-list.test.js`:
- "listing leads makes the same number of queries for 1 lead and for 30 leads"
- "listing leads keeps its output: owners, unassigned leads, notes counts, newest first"

No test fails if the 004 index is removed. It was checked only with `EXPLAIN QUERY PLAN`.

## 4. Manager seeing Accounts leads

**Problem.** A sales manager could see leads that belong to the Accounts team.

**How it was found.** Tests tried each access that should be refused. A sales manager could list, open and add notes to accounts leads. A member could open and add notes to a colleague's lead.

**Root cause.** Two faults:
- `server/lib/access.js` gave managers the same filter as admins (`1 = 1`, every lead).
- In `server/app.js`, `GET /api/leads/:id` and `POST /api/leads/:id/notes` did not use `leadScope()` at all. Any signed-in user could open any lead, or add a note to it, by its id.

**Fix.**
- `leadScope()` now limits managers to `leads.team = ?`.
- Both single-lead routes add the `leadScope()` condition to their lookup. A lead outside the user's scope returns the same `404 Lead not found` as a lead that does not exist.
- `leadScope()` is still the only place the rules are written (commit `4c54a61`).

**Test.** `test/access.test.js`:
- "a sales manager does not see accounts leads in the list"
- "a sales manager cannot open an accounts lead"
- "a sales manager cannot add a note to an accounts lead"
- "a member cannot open a colleague's lead"
- "a member cannot add a note to a colleague's lead"
- "a member cannot open or add a note to another team's unassigned lead"
- Plus four tests that allowed access still works, for admins, managers and members, and that a missing lead is still 404.

## 5. Empty notes after migration

**Problem.** After the latest database migration, the notes on every lead showed up empty.

**How it was found.** A test applied migrations 001 and 002, added a note with `body`, then applied the rest and opened the lead. The note's text came back as `null`.

**Root cause.** `server/migrations/003_notes_content.sql` added a `content` column and then copied `body` into it `WHERE content IS NOT NULL`. A column that has just been added is NULL in every row, so nothing was copied. The app reads `content`. `server/seed.js` also inserted notes with `body` only.

**Fix.**
- The new migration `server/migrations/005_backfill_notes_content.sql` runs `UPDATE notes SET content = body WHERE content IS NULL`, so notes that already have `content` are left alone.
- `server/seed.js` now fills both columns.
- Migrations 001 to 003 are unchanged, and `body` is kept (commit `93c2518`).

**Test.** `test/notes-migration.test.js`:
- "notes written before the content column was added still show their text after all migrations"
- "the backfill does not overwrite notes that already have content"

The seed change has no automated test. It was checked by seeding a temporary database: no note had an empty `content`.

## 6. Duplicate leads and thank-you emails

**Problem.** Some people got the thank-you message twice, and their lead showed up twice in the list.

**How it was found.** A test sent two requests with the same `submission_id` at the same moment, to two copies of the app. That created 2 leads and sent 2 emails.

**Root cause.** In `server/app.js`, `POST /api/leads` never checked the `submission_id` the form sends, and nothing in the database stopped two leads having the same one. The route also sent the email before saving the lead. Each tap got its own email and lead, and a failed email meant the lead was lost.

**Fix.**
- The new migration `server/migrations/006_unique_submission_id.sql` first clears `submission_id` on the later copies of existing duplicates, deleting no leads, and then adds a unique index.
- The route saves first, with `INSERT ... ON CONFLICT (submission_id) DO NOTHING`. Only a new lead gets the email and `201`. A repeat gets `200` with the original lead's id.
- A blank `submission_id` counts as none.
- If the email fails after the lead is saved, the error is logged and the visitor still gets `201` (commit `9ec6aea`).

**Trade-off.** A visitor whose email failed gets no thank-you email, and nothing retries it. The lead itself is never lost.

**Deploy order.** The new insert needs the unique index from 006. Apply the migrations before deploying this code, or every enquiry will fail.

**Test.** `test/duplicate-leads.test.js`:
- "two simultaneous sends with the same submission_id create one lead and one email"
- "a repeat that arrives later returns the original lead id without another email"
- "enquiries without a submission_id still each create a lead and an email"
- "different submission_ids create separate leads"
- "if the thank-you email fails, the lead is still saved and the visitor sees success"
- "the unique index migration keeps every lead when duplicates already exist"

## Known gaps (not fixed)

- **The summary endpoint is open.** Anyone can call `POST /api/internal/digest`, with or without a user. It sends another summary email and returns every lead from the previous day, from all teams, with names and emails. The dashboard shows its "Send yesterday's summary now" button to every role.
- **The app trusts any `x-user-id`.** The only identity is the `x-user-id` header, so anyone who can reach the API can act as any user, the admin included. `GET /api/users`, which needs no user, lists every user's id and role. The access rules in `leadScope()` do not hold against a deliberate attempt.
