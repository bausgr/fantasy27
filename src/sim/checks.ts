// Independent checks of the engine during the season simulation, ported from the dry-run skill's check-turn.sql and
// check-prices.sql: Turn scores and Round prices recounted from the raw box scores (elg_player_game_stats) and the
// lineup snapshots, not from the engine's players_performance. Who counts for a game follows the engine: the
// club's active game players, plus anyone with a stat line for the club. Base = PIR + 10% of |PIR| on a win;
// coaches by result bands; a starting captain x2 (not on a postponed game's average), bench x0.5. A postponed or cancelled game scores the player's season
// average of earlier played games (the one figure taken from the engine's table: it is the rule's definition).
import type { DbClient } from '../db.js';

/**
 * Hand count against the engine's score for every team locked in the Turn. Roles and captain come from the team's
 * latest lineup in the Round: a player benched after he played counts half.
 */
export async function checkTurn(db: DbClient, turnId: number): Promise<{ teams: number; mismatches: number }> {
  const [row] = await db.$queryRaw<{ teams: number; mismatches: number }[]>`
    WITH side AS (
      SELECT tg.game_code, tg.outcome::text AS outcome, x.code, x.own - x.opp AS margin, coalesce(g.overtimes, 0) AS ot
        FROM turn_games tg JOIN elg_games g ON g.game_code = tg.game_code
       CROSS JOIN LATERAL (VALUES (g.home_code, g.home_score, g.away_score), (g.away_code, g.away_score, g.home_score)) AS x(code, own, opp)
       WHERE tg.turn_id = ${turnId}
    ),
    slot AS (
      SELECT ut.userteam_id, (s->>'playerId')::int AS pid, s->>'role' AS role,
             (last.lineup->>'captainPlayerId')::int = (s->>'playerId')::int AS cap
        FROM userteam_turns ut
        JOIN turns t ON t.id = ut.turn_id
       CROSS JOIN LATERAL (SELECT ul.lineup FROM userteam_turns ul JOIN turns tl ON tl.id = ul.turn_id
                            WHERE ul.userteam_id = ut.userteam_id AND tl.round_id = t.round_id
                            ORDER BY tl.number DESC LIMIT 1) last
       CROSS JOIN LATERAL jsonb_array_elements(last.lineup->'slots') s
       WHERE ut.turn_id = ${turnId}
    ),
    pl AS (
      SELECT sl.*, p.player_code, p.team_code, p.active, p.position::text AS pos, p.season_code
        FROM slot sl JOIN players p ON p.id = sl.pid
    ),
    game AS (
      SELECT pl.*, side.game_code, side.outcome, side.margin, side.ot
        FROM pl JOIN side
          ON (side.code = pl.team_code AND pl.active)
          OR (side.outcome = 'PLAYED' AND EXISTS (SELECT 1 FROM elg_player_game_stats s
                                                   WHERE s.game_code = side.game_code AND s.team_code = side.code AND s.player_code = pl.player_code))
    ),
    base AS (
      SELECT gm.userteam_id, gm.role, gm.cap, gm.outcome,
        CASE WHEN gm.outcome <> 'PLAYED' THEN
               coalesce((SELECT round(avg(pp.base_score), 1) FROM players_performance pp
                            JOIN turns pt ON pt.id = pp.turn_id JOIN rounds pr ON pr.id = pt.round_id
                          WHERE (pr.number, pt.number) < (SELECT cr.number, ct.number FROM turns ct JOIN rounds cr ON cr.id = ct.round_id WHERE ct.id = ${turnId}) AND pp.player_id = gm.pid AND pp.season_code = gm.season_code AND pp.outcome = 'PLAYED'
                            AND NOT pp.dnp), 0)
             WHEN gm.pos = 'HC' THEN
               CASE WHEN gm.margin > 0 THEN CASE WHEN gm.ot > 0 OR gm.margin <= 10 THEN 10 WHEN gm.margin <= 20 THEN 20 ELSE 25 END
                    WHEN gm.margin < 0 THEN CASE WHEN gm.ot > 0 OR -gm.margin <= 10 THEN -5 WHEN -gm.margin <= 20 THEN -10 ELSE -20 END
                    ELSE 0 END
             WHEN s.time_played IS NULL OR s.time_played = 0 THEN 0
             ELSE round(v.pir + CASE WHEN gm.margin > 0 THEN 0.1 * abs(v.pir) ELSE 0 END, 1)
        END AS b
        FROM game gm
        LEFT JOIN elg_player_game_stats s ON gm.pos <> 'HC' AND s.game_code = gm.game_code AND s.player_code = gm.player_code
        LEFT JOIN LATERAL (
          SELECT (s.points + s.total_rebounds + s.assistances + s.steals + s.blocks_favour + s.fouls_received
                  - (s.field_goals_attempted_2 - s.field_goals_made_2) - (s.field_goals_attempted_3 - s.field_goals_made_3)
                  - (s.free_throws_attempted - s.free_throws_made) - s.turnovers - s.blocks_against - s.fouls_commited)::numeric AS pir
        ) v ON true
    ),
    hand AS (
      SELECT userteam_id, sum(round(b * CASE WHEN role = 'BENCH' THEN 0.5 WHEN role = 'STARTER' AND cap AND outcome <> 'POSTPONED' THEN 2 ELSE 1 END, 1)) AS score
        FROM base GROUP BY userteam_id
    )
    SELECT count(*)::int AS teams, count(*) FILTER (WHERE coalesce(h.score, 0) <> coalesce(ut.score, 0))::int AS mismatches
      FROM userteam_turns ut LEFT JOIN hand h ON h.userteam_id = ut.userteam_id
     WHERE ut.turn_id = ${turnId}`;
  return { teams: row?.teams ?? 0, mismatches: row?.mismatches ?? 0 };
}

/**
 * Expected new prices for a completed Round against the engine's, from the prices just before the completion.
 * Played (or coach): clamp(0.1 × round((score − 1.1 × price) / 2.5), ±1); DNP (club played, he didn't): −0.1; no
 * played game for him: unchanged; no price: stays without one; a change never takes a price below 4.0.
 */
export async function checkRoundPrices(
  db: DbClient,
  roundId: number,
  pricesBefore: ReadonlyMap<number, number | null>,
): Promise<{ players: number; bad: number; belowFloor: number }> {
  const before = JSON.stringify([...pricesBefore].map(([id, price]) => ({ id, price })));
  const [row] = await db.$queryRaw<{ players: number; bad: number; below_floor: number }[]>`
    WITH z AS (SELECT * FROM jsonb_to_recordset(${before}::jsonb) AS z(id int, price numeric)),
    side AS (
      SELECT tg.game_code, x.code, x.own - x.opp AS margin, coalesce(g.overtimes, 0) AS ot
        FROM turn_games tg JOIN turns t ON t.id = tg.turn_id JOIN elg_games g ON g.game_code = tg.game_code
       CROSS JOIN LATERAL (VALUES (g.home_code, g.home_score, g.away_score), (g.away_code, g.away_score, g.home_score)) AS x(code, own, opp)
       WHERE t.round_id = ${roundId} AND tg.outcome = 'PLAYED'
    ),
    pl AS (
      SELECT p.id, p.player_code, p.team_code, p.active, p.position::text AS pos, z.price AS old, p.price AS new
        FROM players p JOIN z ON z.id = p.id
    ),
    cand AS (
      SELECT pl.id, pl.pos, pl.player_code, side.game_code, side.margin, side.ot
        FROM pl JOIN side
          ON (side.code = pl.team_code AND pl.active)
          OR EXISTS (SELECT 1 FROM elg_player_game_stats s
                      WHERE s.game_code = side.game_code AND s.team_code = side.code AND s.player_code = pl.player_code)
    ),
    sc AS (
      SELECT c.id,
        CASE WHEN c.pos = 'HC' THEN
               CASE WHEN c.margin > 0 THEN CASE WHEN c.ot > 0 OR c.margin <= 10 THEN 10 WHEN c.margin <= 20 THEN 20 ELSE 25 END
                    WHEN c.margin < 0 THEN CASE WHEN c.ot > 0 OR -c.margin <= 10 THEN -5 WHEN -c.margin <= 20 THEN -10 ELSE -20 END
                    ELSE 0 END
             WHEN s.time_played IS NULL OR s.time_played = 0 THEN NULL
             ELSE round(v.pir + CASE WHEN c.margin > 0 THEN 0.1 * abs(v.pir) ELSE 0 END, 1)
        END AS score
        FROM cand c
        LEFT JOIN elg_player_game_stats s ON c.pos <> 'HC' AND s.game_code = c.game_code AND s.player_code = c.player_code
        LEFT JOIN LATERAL (
          SELECT (s.points + s.total_rebounds + s.assistances + s.steals + s.blocks_favour + s.fouls_received
                  - (s.field_goals_attempted_2 - s.field_goals_made_2) - (s.field_goals_attempted_3 - s.field_goals_made_3)
                  - (s.free_throws_attempted - s.free_throws_made) - s.turnovers - s.blocks_against - s.fouls_commited)::numeric AS pir
        ) v ON true
    ),
    agg AS (SELECT id, count(score) AS games, avg(score) AS avg FROM sc GROUP BY id),
    exp AS (
      SELECT pl.old, pl.new,
        CASE WHEN pl.old IS NULL OR a.id IS NULL THEN pl.old
             WHEN pl.pos <> 'HC' AND a.games = 0 THEN greatest(pl.old - 0.1, least(pl.old, 4.0))
             ELSE greatest(pl.old + greatest(-1.0, least(1.0, 0.1 * round((coalesce(a.avg, 0) - 1.1 * pl.old) / 2.5))), least(pl.old, 4.0))
        END AS expected
        FROM pl LEFT JOIN agg a ON a.id = pl.id
    )
    SELECT count(*)::int AS players,
           count(*) FILTER (WHERE expected IS DISTINCT FROM new)::int AS bad,
           count(*) FILTER (WHERE new < 4.0 AND new < old)::int AS below_floor
      FROM exp`;
  return { players: row?.players ?? 0, bad: row?.bad ?? 0, belowFloor: row?.below_floor ?? 0 };
}
