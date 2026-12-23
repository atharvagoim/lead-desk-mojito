-- Notes are looked up by lead: the notes count in the leads list and the notes on a lead's page.
-- Without this index SQLite scans the whole notes table (or builds a temporary index) on each request.
CREATE INDEX IF NOT EXISTS notes_lead_id ON notes (lead_id);
