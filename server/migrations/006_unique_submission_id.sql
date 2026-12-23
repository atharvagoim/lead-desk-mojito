-- The enquiry form sends a submission_id that stays the same when a visitor taps Send twice
-- or the browser retries. Make it unique so the same submission can only be saved once.
-- Leads without a submission_id (NULL) are not affected: a unique index allows many NULLs.

-- Production already holds duplicates. Keep every lead: the earliest copy (lowest id) keeps
-- its submission_id and the later copies have it cleared, so the unique index can be built.
UPDATE leads SET submission_id = NULL
WHERE submission_id IS NOT NULL
  AND id NOT IN (SELECT MIN(id) FROM leads WHERE submission_id IS NOT NULL GROUP BY submission_id);

CREATE UNIQUE INDEX leads_submission_id ON leads (submission_id);
