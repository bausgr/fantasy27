-- Hand-written, text only. Two statuses have new names (Chris, 2026-12-24): "Game locked" is "Live games" and
-- "Check live scores" is "Check results". The status codes stay. Changes only those names in the Rules, so other
-- edits made in the panel stay.
UPDATE "content_sections"
SET "body" = replace(replace("body", 'Game locked', 'Live games'), 'Check live scores', 'Check results'),
    "updated_at" = CURRENT_TIMESTAMP
WHERE "page" = 'rules' AND (position('Game locked' in "body") > 0 OR position('Check live scores' in "body") > 0);
