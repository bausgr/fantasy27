-- Hand-written: the EuroLeague Fantasy Challenge price formula replaces the placeholder in f27_price_change.
-- Fitted on 146 official rows from one Round (score, price before, official change), all matching; they are
-- versioned in tests-db/fixtures/efc-price-changes-sample.csv and checked by tests-db/prices.test.ts.

-- New price after a Round, same arguments as before (f27_complete_round calls it once per game player).
--   p_price        current price (null: no price yet, nothing changes)
--   p_avg          his score this Round (FPT, win bonus included), PLAYED games only (null if none);
--                  one game per club and Round, so the average is that game's score
--   p_games        games he played this Round, PLAYED games only (DNP not counted)
--   p_club_played  his club had at least one PLAYED game this Round
--   p_is_coach     head coach (scored from his club's result, same formula)
-- Played (or coach): 0.1 × round((FPT − 1.1 × price) / 2.5), half steps away from zero, capped at ±1.0.
-- DNP (club played, he didn't): −0.1. No PLAYED game for his club: no change.
-- A change never takes a price below 4.0; a price already below 4.0 isn't raised by the floor.
CREATE OR REPLACE FUNCTION f27_price_change(p_price numeric, p_avg numeric, p_games integer, p_club_played boolean, p_is_coach boolean)
RETURNS numeric
LANGUAGE plpgsql IMMUTABLE AS $fn$
DECLARE
  v_delta numeric;
BEGIN
  IF p_price IS NULL OR NOT coalesce(p_club_played, false) THEN
    RETURN p_price;
  END IF;
  IF NOT p_is_coach AND coalesce(p_games, 0) = 0 THEN
    v_delta := -0.1;
  ELSE
    v_delta := greatest(-1.0, least(1.0, 0.1 * round((coalesce(p_avg, 0) - 1.1 * p_price) / 2.5)));
  END IF;
  RETURN greatest(p_price + v_delta, least(p_price, 4.0));
END
$fn$;

-- Rules: the prices section, only where it still has the turn_engine wording.
UPDATE "content_sections" SET "body" = $t$Player and coach prices change after every Round, comparing the score with the price: the price moves by 0.1 for every 2.5 points the score is above or below 110% of the price, rounded to the nearest 0.1, at most 1.0 either way. A player whose club played but who didn't play loses 0.1. Nothing changes for a postponed or cancelled game, and no change takes a price below 4.0. Your team's value changes with them, and so does your buying power.$t$, "updated_at" = CURRENT_TIMESTAMP
WHERE "page" = 'rules' AND "anchor" = 'prices' AND "body" = $t$Player and coach prices change after every Round with their score and their price: with the same score, a cheaper player gains more. A player whose club played but who didn't play loses 0.1. Nothing changes for a postponed or cancelled game, and no change takes a price below 4.0. Your team's value changes with them, and so does your buying power.$t$;
