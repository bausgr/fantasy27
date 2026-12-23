// The season simulation's world (Chris, 2026-12-18): the real schedule is in the past and the game players were
// built from today's rosters, so the run puts each Round's squads, coaches and times in place, then puts every
// original value back. The originals live in a scratch table, f27_sim.saved_state, in a schema of its own so that
// Prisma's migrations never see it (a leftover table in "public" would look like drift to `prisma migrate dev`). It
// only exists during a run: if a run stops halfway, the next one restores from it first (restoreOriginalState).
// Parameterized SQL only.
//
// - Squads: a game player's club and `active` come from the roster stint covering the Round's first lock (no stint =
//   not in the EuroLeague then = inactive). Players set inactive and locked by hand stay inactive.
// - Coaches: a club's head coach row is the club's for the whole season; only the person (player_code) changes,
//   never its club or `active`. Codes are unique per season, so every code change goes through a temporary code
//   first (two passes in one transaction): codes can move between rows without tripping the unique index.
// - Times: the Turn being played locks an hour from now (30 days in a run with pauses), later Turns after it; earlier
//   Turns show their real times.
import type { Db, DbClient } from '../db.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';

/** True while a run's originals are kept (a run is going, or one stopped halfway). */
export async function savedStateExists(db: DbClient): Promise<boolean> {
  const [row] = await db.$queryRaw<{ exists: boolean }[]>`SELECT to_regclass('f27_sim.saved_state') IS NOT NULL AS exists`;
  return row?.exists === true;
}

/**
 * Sets player codes in two passes (temporary codes first), so codes can move between rows. players.player_code
 * references elg_players, so the temporary codes get placeholder elg_players rows for the length of the transaction
 * (call it inside one); they are deleted before it ends.
 */
async function setPlayerCodes(tx: DbClient, codes: { id: number; code: string }[]): Promise<void> {
  if (codes.length === 0) return;
  const json = JSON.stringify(codes);
  await tx.$executeRaw`
    INSERT INTO elg_players (code, name, updated_at)
    SELECT '~sim~' || x.id::text, 'season simulation (temporary)', now() FROM jsonb_to_recordset(${json}::jsonb) AS x(id int, code text)
    ON CONFLICT (code) DO NOTHING`;
  await tx.$executeRaw`
    UPDATE players p SET player_code = '~sim~' || p.id::text
      FROM jsonb_to_recordset(${json}::jsonb) AS x(id int, code text) WHERE p.id = x.id`;
  await tx.$executeRaw`
    UPDATE players p SET player_code = x.code
      FROM jsonb_to_recordset(${json}::jsonb) AS x(id int, code text) WHERE p.id = x.id`;
  await tx.$executeRaw`
    DELETE FROM elg_players e USING jsonb_to_recordset(${json}::jsonb) AS x(id int, code text) WHERE e.code = '~sim~' || x.id::text`;
}

/**
 * Keeps every Turn's lock time, every game's tip-off and every game player's club, `active`, code and lock in the
 * scratch table. Values already stored are kept (a leftover is restored before a new run saves).
 */
export async function saveOriginalState(db: Db, season: string): Promise<void> {
  await db.$executeRaw`CREATE SCHEMA IF NOT EXISTS f27_sim`;
  await db.$executeRaw`CREATE TABLE IF NOT EXISTS f27_sim.saved_state (kind text NOT NULL, key text NOT NULL, value text, PRIMARY KEY (kind, key))`;
  await db.$executeRaw`
    INSERT INTO f27_sim.saved_state (kind, key, value)
    SELECT 'lock', t.id::text, t.lock_at::text FROM turns t JOIN rounds r ON r.id = t.round_id
     WHERE r.competition = ${DEFAULT_COMPETITION} AND r.season_code = ${season}
    ON CONFLICT DO NOTHING`;
  await db.$executeRaw`
    INSERT INTO f27_sim.saved_state (kind, key, value)
    SELECT 'tip', g.game_code, g.tip_off_at::text FROM elg_games g WHERE g.season_code = ${season}
    ON CONFLICT DO NOTHING`;
  await db.$executeRaw`
    INSERT INTO f27_sim.saved_state (kind, key, value)
    SELECT 'player', p.id::text,
           jsonb_build_object('teamCode', p.team_code, 'active', p.active, 'playerCode', p.player_code, 'locked', p.locked)::text
      FROM players p WHERE p.competition = ${DEFAULT_COMPETITION} AND p.season_code = ${season}
    ON CONFLICT DO NOTHING`;
}

/**
 * Writes every saved value back and drops the scratch schema (with the run's heartbeat). False when there were no
 * originals to restore (the schema, if any, is dropped all the same).
 */
export async function restoreOriginalState(db: Db, season: string): Promise<boolean> {
  if (!(await savedStateExists(db))) {
    await db.$executeRaw`DROP SCHEMA IF EXISTS f27_sim CASCADE`;
    return false;
  }
  await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`
        UPDATE turns t SET lock_at = s.value::timestamptz
          FROM f27_sim.saved_state s WHERE s.kind = 'lock' AND s.key = t.id::text AND t.lock_at IS DISTINCT FROM s.value::timestamptz`;
      await tx.$executeRaw`
        UPDATE elg_games g SET tip_off_at = s.value::timestamptz
          FROM f27_sim.saved_state s WHERE s.kind = 'tip' AND s.key = g.game_code AND g.season_code = ${season}
           AND g.tip_off_at IS DISTINCT FROM s.value::timestamptz`;
      await tx.$executeRaw`
        UPDATE players p SET team_code = v.v->>'teamCode', active = (v.v->>'active')::boolean
          FROM (SELECT key::int AS id, value::jsonb AS v FROM f27_sim.saved_state WHERE kind = 'player') v
         WHERE p.id = v.id AND (p.team_code, p.active) IS DISTINCT FROM (v.v->>'teamCode', (v.v->>'active')::boolean)`;
      const codes = await tx.$queryRaw<{ id: number; code: string }[]>`
        SELECT p.id, v.value::jsonb->>'playerCode' AS code
          FROM f27_sim.saved_state v JOIN players p ON v.kind = 'player' AND p.id = v.key::int
         WHERE p.player_code <> v.value::jsonb->>'playerCode'`;
      await setPlayerCodes(tx, codes);
      await tx.$executeRaw`DROP SCHEMA f27_sim CASCADE`;
    },
    { timeout: 60_000 },
  );
  return true;
}

/**
 * Adds every roster player of the season (type J) whose stints all ended before now, who was on a roster after the
 * season's first lock and has no game player: inactive, unpriced, club and position from his latest stint. Coaches
 * are never added (a club's coach row is the club's). Returns the codes added and those without a position.
 */
export async function addDepartedPlayers(db: Db, season: string): Promise<{ added: string[]; noPosition: string[] }> {
  const rows = await db.$queryRaw<{ player_code: string; team_code: string; position: number | null }[]>`
    SELECT rs.player_code,
           (array_agg(rs.team_code ORDER BY rs.start_date DESC NULLS LAST, rs.external_id DESC))[1] AS team_code,
           (array_agg(rs.position ORDER BY rs.start_date DESC NULLS LAST, rs.external_id DESC))[1] AS position
      FROM elg_season_rosters rs
     WHERE rs.season_code = ${season} AND rs.type = 'J'
       AND NOT EXISTS (SELECT 1 FROM players p WHERE p.competition = ${DEFAULT_COMPETITION} AND p.season_code = ${season} AND p.player_code = rs.player_code)
     GROUP BY rs.player_code
    HAVING bool_and(rs.end_date IS NOT NULL AND rs.end_date < now())
       AND max(rs.end_date) > (SELECT min(t.lock_at) FROM turns t JOIN rounds r ON r.id = t.round_id
                                WHERE r.competition = ${DEFAULT_COMPETITION} AND r.season_code = ${season})
     ORDER BY rs.player_code`;
  const POSITIONS: Record<number, 'G' | 'F' | 'C'> = { 1: 'G', 2: 'F', 3: 'C' };
  const added: string[] = [];
  const noPosition: string[] = [];
  for (const row of rows) {
    const position = row.position === null ? undefined : POSITIONS[row.position];
    if (!position) {
      noPosition.push(row.player_code);
      continue;
    }
    await db.player.create({
      data: { competition: DEFAULT_COMPETITION, seasonCode: season, playerCode: row.player_code, teamCode: row.team_code, position, active: false },
    });
    added.push(row.player_code);
  }
  return { added, noPosition };
}

export interface RoundSquads {
  /** Players at another club than today's. */
  switched: number;
  /** Coach rows showing another coach than today's. */
  coachesSwapped: number;
  /** Clubs whose coach of the Round couldn't be shown (his code is on another row that keeps it). */
  coachesKept: string[];
}

/**
 * Puts the squads of one Round in place, as the rosters had them at the Round's first (original) lock: clubs and
 * `active` for players, the coach of each club on its coach row. Needs saveOriginalState first.
 */
export async function applyRoundSquads(db: Db, season: string, roundNumber: number): Promise<RoundSquads> {
  return db.$transaction(
    async (tx) => {
      const players = await tx.$queryRaw<{ switched: boolean }[]>`
        WITH d AS (
          SELECT min(s.value::timestamptz) AS at
            FROM f27_sim.saved_state s JOIN turns t ON s.kind = 'lock' AND s.key = t.id::text JOIN rounds r ON r.id = t.round_id
           WHERE r.competition = ${DEFAULT_COMPETITION} AND r.season_code = ${season} AND r.number = ${roundNumber}
        ),
        orig AS (SELECT key::int AS id, value::jsonb AS v FROM f27_sim.saved_state WHERE kind = 'player'),
        cover AS (
          SELECT DISTINCT ON (o.id) o.id, rs.team_code
            FROM orig o CROSS JOIN d
            JOIN elg_season_rosters rs ON rs.season_code = ${season} AND rs.player_code = o.v->>'playerCode' AND rs.type = 'J'
           WHERE coalesce(rs.start_date, '-infinity'::timestamptz) <= d.at AND (rs.end_date IS NULL OR rs.end_date > d.at)
           ORDER BY o.id, rs.start_date DESC NULLS LAST, rs.external_id DESC
        )
        UPDATE players p
           SET team_code = coalesce(c.team_code, o.v->>'teamCode'),
               active = c.id IS NOT NULL AND NOT (NOT (o.v->>'active')::boolean AND (o.v->>'locked')::boolean)
          FROM orig o LEFT JOIN cover c ON c.id = o.id
         WHERE p.id = o.id AND p.position <> 'HC'
        RETURNING p.team_code <> (o.v->>'teamCode') AS switched`;

      // Each club's coach row (its active row, the newest if several) shows the club's coach of the Round; every other
      // coach row keeps its own code. Rows are read with today's (original) club.
      const coaches = await tx.$queryRaw<{ id: number; club: string; original: string; current: string; club_row: boolean; wanted: string | null }[]>`
        WITH d AS (
          SELECT min(s.value::timestamptz) AS at
            FROM f27_sim.saved_state s JOIN turns t ON s.kind = 'lock' AND s.key = t.id::text JOIN rounds r ON r.id = t.round_id
           WHERE r.competition = ${DEFAULT_COMPETITION} AND r.season_code = ${season} AND r.number = ${roundNumber}
        ),
        orig AS (
          SELECT o.key::int AS id, o.value::jsonb->>'teamCode' AS club, o.value::jsonb->>'playerCode' AS code,
                 (o.value::jsonb->>'active')::boolean AS active, p.player_code AS current
            FROM f27_sim.saved_state o JOIN players p ON o.kind = 'player' AND p.id = o.key::int AND p.position = 'HC'
        ),
        club_row AS (SELECT DISTINCT ON (club) id FROM orig ORDER BY club, active DESC, id DESC),
        want AS (
          SELECT DISTINCT ON (o.id) o.id, rs.player_code AS code
            FROM orig o JOIN club_row cr ON cr.id = o.id CROSS JOIN d
            JOIN elg_season_rosters rs ON rs.season_code = ${season} AND rs.team_code = o.club AND rs.type = 'E'
           WHERE coalesce(rs.start_date, '-infinity'::timestamptz) <= d.at AND (rs.end_date IS NULL OR rs.end_date > d.at)
           ORDER BY o.id, rs.start_date DESC NULLS LAST, rs.external_id DESC
        )
        SELECT o.id, o.club, o.code AS original, o.current, cr.id IS NOT NULL AS club_row, w.code AS wanted
          FROM orig o LEFT JOIN club_row cr ON cr.id = o.id LEFT JOIN want w ON w.id = o.id
         ORDER BY o.id`;

      // Final codes: the Round's coach on each club row, the original elsewhere. A wanted code that another row keeps
      // (a non-coach row, or a coach row that isn't its club's) can't be shown: that club keeps today's coach.
      const kept = new Set(
        (
          await tx.$queryRaw<{ code: string }[]>`
            SELECT player_code AS code FROM players
             WHERE competition = ${DEFAULT_COMPETITION} AND season_code = ${season} AND position <> 'HC'`
        ).map((r) => r.code),
      );
      for (const c of coaches) if (!c.club_row) kept.add(c.original);
      const used = new Set<string>();
      const coachesKept: string[] = [];
      const finals = coaches.map((c) => {
        let code = c.club_row && c.wanted ? c.wanted : c.original;
        if (c.club_row && code !== c.original && (kept.has(code) || used.has(code))) {
          coachesKept.push(c.club);
          code = c.original;
        }
        used.add(code);
        return { id: c.id, code, current: c.current, original: c.original };
      });
      await setPlayerCodes(
        tx,
        finals.filter((f) => f.code !== f.current).map(({ id, code }) => ({ id, code })),
      );
      return {
        switched: players.filter((r) => r.switched).length,
        coachesSwapped: finals.filter((f) => f.code !== f.original).length,
        coachesKept,
      };
    },
    { timeout: 60_000 },
  );
}

/** How long the Turn being played stays open by itself: an hour while the run goes straight through. */
export const OPEN_HOURS = 1;
/** In a run with pauses the open phase waits for its owner, so the lock is far off (30 days). */
export const PAUSED_OPEN_HOURS = 30 * 24;

/**
 * The Turn about to be played opens: its lock `openHours` from now; every later Turn of the season from a day after
 * that, an hour apart, so nothing locks by itself. Its games and the later ones tip off at their Turn's lock plus a
 * minute per game, in the original order. Earlier Turns and games show their real times again (a time that is missing
 * or not in the past yet becomes a week ago).
 */
export async function openTurn(db: Db, turnId: number, openHours = OPEN_HOURS): Promise<void> {
  await db.$executeRaw`
    WITH season AS (SELECT r.competition, r.season_code FROM turns t JOIN rounds r ON r.id = t.round_id WHERE t.id = ${turnId}),
    ord AS (
      SELECT t.id, row_number() OVER (ORDER BY r.number, t.number) AS i
        FROM turns t JOIN rounds r ON r.id = t.round_id JOIN season s ON s.competition = r.competition AND s.season_code = r.season_code
    ),
    me AS (SELECT i FROM ord WHERE id = ${turnId}),
    orig AS (SELECT key::int AS id, value::timestamptz AS at FROM f27_sim.saved_state WHERE kind = 'lock')
    UPDATE turns t
       SET lock_at = CASE WHEN o.i < me.i AND orig.at < now() THEN orig.at
                          WHEN o.i < me.i THEN now() - interval '7 days' + make_interval(mins => o.i::int)
                          WHEN o.i = me.i THEN now() + make_interval(hours => ${openHours}::int)
                          ELSE now() + interval '1 day' + make_interval(hours => ${openHours}::int + (o.i - me.i)::int) END
      FROM ord o CROSS JOIN me LEFT JOIN orig ON orig.id = o.id
     WHERE t.id = o.id`;
  await db.$executeRaw`
    WITH season AS (SELECT r.competition, r.season_code FROM turns t JOIN rounds r ON r.id = t.round_id WHERE t.id = ${turnId})
    UPDATE elg_games g
       SET tip_off_at = CASE WHEN x.lock_at < now() AND x.original < now() THEN x.original
                             ELSE x.lock_at + make_interval(mins => x.k::int - 1) END
      FROM (
        SELECT tg.game_code, t.lock_at, s.value::timestamptz AS original,
               row_number() OVER (PARTITION BY t.id ORDER BY s.value::timestamptz NULLS LAST, tg.game_code) AS k
          FROM turn_games tg
          JOIN turns t ON t.id = tg.turn_id
          JOIN rounds r ON r.id = t.round_id
          JOIN season se ON se.competition = r.competition AND se.season_code = r.season_code
          LEFT JOIN f27_sim.saved_state s ON s.kind = 'tip' AND s.key = tg.game_code
      ) x
     WHERE g.game_code = x.game_code`;
}

/**
 * In a run with pauses, the locked Turn's games are on: its lock and tip-offs are now, and each played game gets one
 * live snapshot with its real box score, so the app shows the points as it does on a game night. Safe to repeat (the
 * latest snapshot counts); the next reset deletes the snapshots.
 */
export async function showLiveGames(db: Db, turnId: number): Promise<void> {
  await db.$transaction([
    db.$executeRaw`UPDATE turns SET lock_at = now() WHERE id = ${turnId}`,
    db.$executeRaw`
      UPDATE elg_games g SET tip_off_at = now() FROM turn_games tg
       WHERE tg.turn_id = ${turnId} AND tg.game_code = g.game_code AND tg.outcome = 'PLAYED'`,
    db.$executeRaw`
      INSERT INTO elg_live_games (game_code, fetched_at, home_score, away_score, game_status, overtimes)
      SELECT g.game_code, now(), g.home_score, g.away_score, g.game_status, g.overtimes
        FROM elg_games g JOIN turn_games tg ON tg.game_code = g.game_code
       WHERE tg.turn_id = ${turnId} AND tg.outcome = 'PLAYED'`,
    db.$executeRaw`
      INSERT INTO elg_live_stats (game_code, player_code, team_code, is_home, fetched_at, time_played, valuation, points,
             total_rebounds, assistances, steals, blocks_favour, fouls_received, turnovers, blocks_against, fouls_commited,
             field_goals_made_2, field_goals_attempted_2, field_goals_made_3, field_goals_attempted_3, free_throws_made, free_throws_attempted)
      SELECT s.game_code, s.player_code, s.team_code, s.is_home, now(), s.time_played, s.valuation, s.points,
             s.total_rebounds, s.assistances, s.steals, s.blocks_favour, s.fouls_received, s.turnovers, s.blocks_against, s.fouls_commited,
             s.field_goals_made_2, s.field_goals_attempted_2, s.field_goals_made_3, s.field_goals_attempted_3, s.free_throws_made, s.free_throws_attempted
        FROM elg_player_game_stats s JOIN turn_games tg ON tg.game_code = s.game_code
       WHERE tg.turn_id = ${turnId} AND tg.outcome = 'PLAYED'`,
  ]);
}

/** The Turn's played games are over, with their final stats (as the ticker marks them). */
export async function endLiveGames(db: Db, turnId: number): Promise<void> {
  await db.$executeRaw`
    UPDATE turn_games SET final_at = coalesce(final_at, now()), stats_final_at = coalesce(stats_final_at, now())
     WHERE turn_id = ${turnId} AND outcome = 'PLAYED'`;
}
