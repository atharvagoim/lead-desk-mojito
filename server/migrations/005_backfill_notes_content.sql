-- 003 added `content` but its copy used `WHERE content IS NOT NULL`, which matched no rows,
-- so every note written before 003 has an empty `content`. Copy `body` into those notes only;
-- notes that already have `content` (written by the app since 003) are left as they are.
UPDATE notes SET content = body WHERE content IS NULL;
