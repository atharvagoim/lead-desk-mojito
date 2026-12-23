===== PROMPT 1: Late-night leads =====

## Context
This is Lead Desk (Express + SQLite + React), an existing app.
Read README.md first. I'm fixing reported bugs one at a time.

## Problem
"Leads that come in late at night are missing from the next
morning's summary."

## Suspected cause (verify before changing anything)
In server/lib/digest.js, `start` is built without a timezone
offset, while `end` uses +05:30. The README says Lambda runs in
IST, but AWS Lambda defaults to UTC, so the window would start
at 5:30 AM IST.

## Task
1. Explain whether the suspected cause is correct.
2. Write a test that reproduces it: run with TZ=UTC, add a lead
   at 2:00 AM IST yesterday, and expect it in the digest.
3. Run the test and show me that it FAILS.
4. Make the smallest possible fix. It must not depend on the
   server's timezone.
5. Run all tests and show me that they pass.
6. Add an INCIDENTS.md entry: how it was found, the cause, the fix.

## Constraints
- Fix only this problem. Don't rewrite or refactor other code.
- Also test the boundaries: 00:00 and 23:59 IST are included,
  and the neighbouring days are excluded.
- If `npm test` fails to find the tests, tell me why and fix
  only the script.
- Show me the diff and wait for my approval before committing.

===== PROMPT 2: Leads today counter =====

## Context
Lead Desk (Express + SQLite). Read README.md, especially
"Production". I'm fixing reported bugs one at a time.

## Problem
"The Leads today counter sometimes drops back to zero on the
live site. It works fine on the developer's laptop."

## Suspected cause (verify before changing anything)
server/app.js keeps `leadsToday` in memory. Lambda runs several
copies of the API, so each has its own count, and a new copy
starts at 0.

## Task
1. Explain whether the suspected cause is correct.
2. Write a failing test: two app instances sharing one database;
   create a lead through one and expect /api/stats on both to
   return 1. Run it and show me that it FAILS.
3. Remove the in-memory counter. Make /api/stats count leads in
   the database for the current IST day, using the injected
   `clock`, independent of the server's timezone.
4. Add boundary tests around IST midnight, with a fixed clock and
   explicit created_at values. Run them with TZ=UTC.
5. Run all tests and show me that they pass.
6. Add an INCIDENTS.md entry: how it was found, the cause, the fix.

## Constraints
- Keep the change small. Don't fix other problems or refactor.
- Keep the response shape: { leadsToday }.
- Show me the diff and wait for my approval before committing.

===== PROMPT 3: Slow leads list =====

## Context
Lead Desk (Express + SQLite). Read README.md, especially
"Production" and "Database changes". I'm fixing reported bugs
one at a time.

## Problem
"The leads list takes several seconds to load now that we have
a few hundred leads."

## Suspected cause (verify before changing anything)
GET /api/leads in server/app.js runs two extra queries per lead
(owner name and notes count). Each query is a ~10 ms network
round trip in production.

## Task
1. Explain whether the suspected cause is correct.
2. Write a failing test: count the database queries made by
   GET /api/leads, and show that the number must not grow with
   the number of leads. Run it and show me that it FAILS.
3. Replace the per-lead queries with a single SQL query (LEFT JOIN
   for owner_name, aggregated notes count).
4. Test that the output is unchanged: unassigned leads still
   appear, leads with no notes show 0, newest comes first.
5. Check whether notes(lead_id) needs an index. If so, add it in
   a new migration. Don't edit existing ones.
6. Run all tests and show me that they pass.
7. Add an INCIDENTS.md entry: how it was found, the cause, the fix.

## Constraints
- Keep the response fields and access filtering as they are.
  Access rules are a separate bug.
- Don't add pagination or refactor other code.
- Show me the diff and wait for my approval before committing.

===== PROMPT 4: Access control =====

## Context
Lead Desk (Express + SQLite). Read README.md first. I'm fixing
reported bugs one at a time.

## Problem
"A sales manager says she can see leads that belong to the
Accounts team."

## Suspected cause (verify before changing anything)
server/lib/access.js gives managers the same unrestricted filter
as admins. Also, GET /api/leads/:id and POST /api/leads/:id/notes
in server/app.js apply no access filter at all.

## Access rules (from access.js)
- admin: every lead
- manager: every lead in their own team
- member: own team's leads that are assigned to them or unassigned

## Task
1. Explain whether the suspected cause is correct. Check every
   route that returns or changes lead data.
2. Write failing tests: a sales manager can't list, open or add
   a note to an accounts lead. A member can't open or add a note
   to a colleague's lead. Run them and show me that they FAIL.
3. Fix leadScope, and reuse it in the single-lead and add-note
   routes. Return 404 for leads outside the user's scope.
4. Test that allowed access still works for all three roles.
5. Run all tests and show me that they pass.
6. Add an INCIDENTS.md entry: how it was found, the cause, the fix.

## Constraints
- Keep one source of truth for the access rules.
- Don't add a login system or refactor other code.
- List any other access gaps you find, but don't fix them.
- Show me the diff and wait for my approval before committing.

===== PROMPT 5: Empty notes =====

## Context
Lead Desk (Express + SQLite). Read README.md, especially
"Database changes". I'm fixing reported bugs one at a time.

## Problem
"After the latest database migration, the notes on every lead
show up empty."

## Suspected cause (verify before changing anything)
003_notes_content.sql copies `body` into `content` only
WHERE content IS NOT NULL. The column was just added, so every
row is NULL and nothing is copied. The app reads `content`.

## Task
1. Explain whether the suspected cause is correct.
2. Write a failing test: apply only migrations 001 and 002,
   insert a note with `body`, apply the remaining migrations,
   and expect GET /api/leads/:id to return the note text.
   Run it and show me that it FAILS.
3. Add a new migration (next free number) that copies `body`
   into `content` only where `content` IS NULL.
4. Update server/seed.js so seeded notes fill `content` too, and
   verify it on a temporary database (DB_PATH).
5. Test that notes which already have content are not
   overwritten.
6. Run all tests and show me that they pass.
7. Add an INCIDENTS.md entry: how it was found, the cause, the fix.

## Constraints
- Do NOT edit migrations 001 to 003. They already ran in
  production.
- Don't drop the `body` column or refactor other code.
- Show me the diff and wait for my approval before committing.

===== PROMPT 6: Duplicate submissions =====

## Context
Lead Desk (Express + SQLite). Read README.md, especially
"Production" and "Database changes". This is the last bug.

## Problem
"Some people get our thank-you message twice, and their lead
shows up twice in the list."

## Suspected cause (verify before changing anything)
The form sends a submission_id, but POST /api/leads never
checks it, and there's no unique constraint. The email is also
sent before the lead is saved.

## Task
1. Explain whether the suspected cause is correct.
2. Write a failing test: send two requests at the same time with
   the same submission_id, and expect one lead and one email.
   Run it and show me that it FAILS.
3. Add a new migration with a unique index on submission_id.
   Production may already hold duplicates: keep every row, and
   set submission_id to NULL on the later copies first.
4. Save the lead first, using an insert that ignores conflicts
   (not check-then-insert, as Lambda runs several copies).
   Send the email only if a new row was inserted. For a repeat,
   return the original lead's id with a success status.
5. If the email fails after the lead is saved, log it and still
   return success. Note this trade-off in INCIDENTS.md.
6. Test that requests without a submission_id still work, and
   that the migration succeeds on data with duplicates.
7. Run all tests and show me that they pass.
8. Add an INCIDENTS.md entry: how it was found, the cause, the fix.

## Constraints
- Don't edit existing migrations or delete any leads.
- Keep the change small.
- Show me the diff and wait for my approval before committing.

===== PROMPT 7: Final verification =====

## Context
This is Lead Desk, an existing Express + SQLite + React app.
Read README.md first. I've worked through six reported bugs.
Verify the whole project. Fix the app as it is: no rewrite,
small readable changes, clean and secure code, a test for
every fix.

## 1. Verify each fix
For each, check the code, check that a test covers it, and
report PASS or FAIL with evidence:
1. Digest includes all of yesterday in IST, on a UTC server.
2. "Leads today" comes from the database, using the IST day.
3. Lead list query count doesn't grow with the number of leads.
4. Managers see only their team. Single-lead and add-note routes
   enforce the same access rules.
5. Old notes are restored by a new migration. 001-003 unchanged.
6. Simultaneous duplicate submissions give one lead, one email.

Each test should fail without its fix. Check this in a temporary
copy or worktree, not by altering my working files.

## 2. Check that nothing is broken
- Run npm install, npm test and npm run build.
- Run tests with TZ=UTC and TZ=Asia/Kolkata.
- If npm test can't find the tests, fix only that script
  (try "node --test") and tell me why it failed.
- Test upgrading a database that only has migrations 001-003.
- Seed a temporary database (DB_PATH), start the app, and check
  the form, list, lead detail, notes, dashboard and each role.

## 3. Efficiency
List any clear inefficiencies introduced by the fixes. Suggest
changes, but don't make them without my approval.

## 4. Documentation
- INCIDENTS.md has all six entries: how found, cause, fix.
  Each must match the real code.
- Note these gaps without fixing them: the summary endpoint is
  open, and the app trusts any x-user-id.

## Rules
Report findings first. Ask before changing code or committing.
If you couldn't verify something, say so.

===== PROMPT 8: UI upgrade =====

## Goal
Redesign the Lead Desk UI (web/src) to look clean, modern and
professional, with smooth animations and excellent mobile
support. Use the attached image for colour and style only.

## Palette (as CSS variables)
- Background: #EEECF7
- Surface/cards: #FFFFFF
- Primary blue: #3067FF
- Navy (navigation, main buttons): #090A36
- Lime accent: #A6E91D (fills and highlights, not text on white)
- Text: #030303, muted grey for secondary text

## Style
- Poppins or a similar clean font with a system fallback
- Large rounded cards, pill buttons and tags, generous spacing
- Bold headings and a large "Leads today" number

## Pages
Header, Dashboard, Leads list, Lead detail, Enquiry form.

## Mobile (design for 320-430px first)
- Bottom pill navigation like the reference
- Show the leads table as stacked cards
- Touch targets of at least 44px, inputs at least 16px text
- No horizontal scrolling

## Animations
- Page fade/slide, staggered list entry, button press feedback,
  loading skeletons and a count-up on "Leads today"
- CSS only where possible, fast (150-300ms), and respect
  prefers-reduced-motion

## Constraints
- UI only: don't change the server, API calls or behaviour.
- Don't invent features or fake data.
- Keep it accessible: labels, focus states, readable contrast,
  keyboard access to lead rows.
- No new UI libraries without asking me.
- Run npm test and npm run build, then check every page at
  320px, 390px and desktop width.

===== PROMPT 9: Docs update =====

## Task
Update the project docs to match the current code. Check the
code, tests and git history first. Don't change any app code.

## 1. INCIDENTS.md
Create it, or update it if it exists, with one entry for each:
1. Late-night leads missing from the summary
2. "Leads today" counter resetting
3. Slow leads list
4. Manager seeing Accounts leads
5. Empty notes after migration
6. Duplicate leads and thank-you emails

For each, write:
- Problem: what users reported
- How it was found
- Root cause, with file names
- Fix
- Test: the test name that covers it

End with "Known gaps (not fixed)": the summary endpoint is
open, and the app trusts any x-user-id.

## 2. README.md
Keep its structure and change only what's outdated:
- Correct the claim that Lambda's clock is in IST (it defaults
  to UTC)
- Confirm the setup and test commands work
- Note any new migrations and that they need to be applied
- Update anything else the fixes changed

## 3. TRANSCRIPT.md
Create it with only the heading "# AI chat transcripts" if it
doesn't exist. Don't write or change any other content. I'll
paste it in myself.

## Rules
- Only write what you can verify. Don't invent test results,
  steps or history. Mark anything unclear and ask me.
- Keep the writing short and plain.
- Show me the diff before committing.