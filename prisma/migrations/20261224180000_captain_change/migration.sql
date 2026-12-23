-- Hand-written, text only. A captain who has played can be replaced between Turns (Chris, 2026-12-24); the engine
-- already scores the Round with the last lineup's captain (f27_rescore_round). Changes only that sentence of the
-- Rules, so other edits made in the panel stay.
UPDATE "content_sections"
SET "body" = replace("body",
      $t$A captain who has played stays captain.$t$,
      $t$The captaincy can move to any starter who hasn't played yet, even from a captain who has: the new captain counts double, and the old one's points of the Round no longer do.$t$),
    "updated_at" = CURRENT_TIMESTAMP
WHERE "page" = 'rules' AND "anchor" = 'subs' AND position($t$A captain who has played stays captain.$t$ in "body") > 0;
