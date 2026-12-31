// Fixtures for the SQL engine tests: a pg client on the test database and a small builder for clubs, game
// players, Rounds, Turns, games, stat lines and userteams. Every test starts from empty tables (reset()).
import 'dotenv/config';
import pg from 'pg';
import { testDatabaseUrl } from './guard.js';

export type Client = pg.Client;

export function connect(url = testDatabaseUrl()): pg.Client {
  return new pg.Client({ connectionString: url, options: '-c TimeZone=UTC' });
}

/** Empties every table (the schema stays). */
export async function reset(c: Client): Promise<void> {
  await c.query(`DO $$
    DECLARE tables text;
    BEGIN
      SELECT string_agg(format('%I', tablename), ', ') INTO tables FROM pg_tables WHERE schemaname = 'public';
      EXECUTE 'TRUNCATE ' || tables || ' RESTART IDENTITY CASCADE';
    END $$`);
}

export async function rows<T = Record<string, unknown>>(c: Client, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await c.query(sql, params)).rows as T[];
}

export async function one<T = Record<string, unknown>>(c: Client, sql: string, params: unknown[] = []): Promise<T> {
  const [row] = await rows<T>(c, sql, params);
  if (!row) throw new Error(`No row for: ${sql}`);
  return row;
}

export type Position = 'G' | 'F' | 'C' | 'HC';
export type Role = 'STARTER' | 'SIXTH' | 'BENCH' | 'COACH';
export type Outcome = 'PLAYED' | 'POSTPONED' | 'CANCELLED';
export type Status = 'TRADES_OPEN' | 'GAME_LOCKED' | 'CHECK_LIVE_SCORES' | 'SUBS_OPEN';

/** A stat line. PIR = the sum of the plus columns minus the minus columns and the misses. */
export interface Line {
  min?: number;
  pts?: number;
  fgm2?: number;
  fga2?: number;
  fgm3?: number;
  fga3?: number;
  ftm?: number;
  fta?: number;
  reb?: number;
  ast?: number;
  stl?: number;
  to?: number;
  blk?: number;
  blka?: number;
  fc?: number;
  fd?: number;
}

/** A line worth exactly `n` PIR (points for a positive n, turnovers for a negative one), 20 minutes. */
export const pirLine = (n: number): Line => (n >= 0 ? { pts: n } : { to: -n });

/** The 11 slot positions in order: 4 guards, 4 forwards, 2 centers, the head coach. */
export const LAYOUT: Position[] = ['G', 'G', 'G', 'G', 'F', 'F', 'F', 'F', 'C', 'C', 'HC'];
/** Default roles (2-2-1): starters, 6th man, bench, coach, in LAYOUT order. */
export const ROLES: Role[] = ['STARTER', 'STARTER', 'SIXTH', 'BENCH', 'STARTER', 'STARTER', 'BENCH', 'BENCH', 'STARTER', 'BENCH', 'COACH'];

export class World {
  private gameNo = 0;
  private teamNo = 0;
  private rosterNo = 0;
  readonly season = 'E2026';

  constructor(readonly c: Client) {}

  async clubs(...codes: string[]): Promise<void> {
    for (const code of codes) {
      await this.c.query(`INSERT INTO elg_teams (code, name, updated_at) VALUES ($1, $1, CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING`, [code]);
    }
  }

  /** A game player (and his elg_players row). Returns players.id. */
  async player(code: string, club: string, position: Position, price: number | null = 10, active = true): Promise<number> {
    await this.clubs(club);
    await this.c.query(`INSERT INTO elg_players (code, name, updated_at) VALUES ($1, $1, CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING`, [code]);
    const row = await one<{ id: number }>(
      this.c,
      `INSERT INTO players (season_code, player_code, team_code, position, price, active, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP) RETURNING id`,
      [this.season, code, club, position, price, active],
    );
    return row.id;
  }

  /** An elg_players row only (a roster member with no game player). */
  async elgPlayer(code: string): Promise<void> {
    await this.c.query(`INSERT INTO elg_players (code, name, updated_at) VALUES ($1, $1, CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING`, [code]);
  }

  /** A roster stint: from/to in hours from now (null = open); type 'J' player or 'E' head coach; position 1 G, 2 F, 3 C. */
  async roster(code: string, club: string, type: 'J' | 'E', fromHours: number | null, toHours: number | null, position: number | null = null): Promise<void> {
    await this.clubs(club);
    await this.elgPlayer(code);
    const id = ++this.rosterNo;
    await this.c.query(
      `INSERT INTO elg_season_rosters (external_id, season_code, team_code, player_code, type, active, start_date, end_date, position, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6,
               CASE WHEN $7::float8 IS NULL THEN NULL ELSE now() + make_interval(secs => $7::float8 * 3600) END,
               CASE WHEN $8::float8 IS NULL THEN NULL ELSE now() + make_interval(secs => $8::float8 * 3600) END, $9, CURRENT_TIMESTAMP)`,
      [id, this.season, club, code, type, toHours === null || toHours > 0, fromHours, toHours, position],
    );
  }

  /** `n` players of one position on a club, codes prefix1..prefixN. */
  async players(prefix: string, club: string, position: Position, n: number, price = 5): Promise<number[]> {
    const ids: number[] = [];
    for (let i = 1; i <= n; i++) ids.push(await this.player(`${prefix}${i}`, club, position, price));
    return ids;
  }

  async round(number: number): Promise<number> {
    const row = await one<{ id: number }>(
      this.c,
      `INSERT INTO rounds (season_code, number, name, phase, updated_at) VALUES ($1, $2, $3, 'RS', CURRENT_TIMESTAMP) RETURNING id`,
      [this.season, number, `Round ${number}`],
    );
    return row.id;
  }

  /** A Turn locking `lockInHours` from now (negative: already passed). */
  async turn(roundId: number, number: number, lockInHours: number): Promise<number> {
    const row = await one<{ id: number }>(
      this.c,
      `INSERT INTO turns (round_id, number, game_date, lock_at, updated_at)
       VALUES ($1, $2, CURRENT_DATE, now() + make_interval(secs => $3::float8 * 3600), CURRENT_TIMESTAMP) RETURNING id`,
      [roundId, number, lockInHours],
    );
    return row.id;
  }

  /** A game in a Turn. Scores null = not played yet; `synced` = its final stats are stored. */
  async game(
    turnId: number,
    home: string,
    away: string,
    opts: { home?: number | null; away?: number | null; overtimes?: number; outcome?: Outcome; synced?: boolean } = {},
  ): Promise<string> {
    await this.clubs(home, away);
    const n = ++this.gameNo;
    const code = `${this.season}_${n}`;
    const homeScore = opts.home ?? null;
    const awayScore = opts.away ?? null;
    await this.c.query(
      `INSERT INTO elg_games (game_code, season_code, game, gameday, round, group_name, date, home_team, home_code, away_team,
         away_code, confirmed_date, confirmed_time, played, home_score, away_score, overtimes, stats_synced_at, updated_at)
       VALUES ($1, $2, $3, 1, 'RS', 'RS', CURRENT_DATE, $4, $4, $5, $5, true, true, $6, $7, $8, $9,
               CASE WHEN $10 THEN CURRENT_TIMESTAMP END, CURRENT_TIMESTAMP)`,
      [code, this.season, n, home, away, homeScore !== null, homeScore, awayScore, opts.overtimes ?? 0, opts.synced ?? homeScore !== null],
    );
    await this.c.query(`INSERT INTO turn_games (game_code, turn_id, outcome, updated_at) VALUES ($1, $2, $3, CURRENT_TIMESTAMP)`, [
      code,
      turnId,
      opts.outcome ?? 'PLAYED',
    ]);
    return code;
  }

  /** A stat line for a player in a game (default 20 minutes). */
  async line(gameCode: string, playerCode: string, club: string, isHome: boolean, l: Line): Promise<void> {
    const v = (k: keyof Line) => l[k] ?? 0;
    await this.c.query(
      `INSERT INTO elg_player_game_stats (game_code, player_code, team_code, is_home, start_five, start_five2, time_played, valuation,
         points, field_goals_made_2, field_goals_attempted_2, field_goals_made_3, field_goals_attempted_3, free_throws_made,
         free_throws_attempted, field_goals_made_total, field_goals_attempted_total, accuracy_made, accuracy_attempted,
         total_rebounds, defensive_rebounds, offensive_rebounds, assistances, steals, turnovers, blocks_favour, blocks_against,
         fouls_commited, fouls_received, plus_minus, updated_at)
       VALUES ($1, $2, $3, $4, false, false, $5, 0, $6, $7, $8, $9, $10, $11, $12, 0, 0, 0, 0, $13, 0, 0, $14, $15, $16, $17, $18,
               $19, $20, 0, CURRENT_TIMESTAMP)`,
      [
        gameCode, playerCode, club, isHome, l.min ?? 1200, v('pts'), v('fgm2'), v('fga2'), v('fgm3'), v('fga3'), v('ftm'), v('fta'),
        v('reb'), v('ast'), v('stl'), v('to'), v('blk'), v('blka'), v('fc'), v('fd'),
      ],
    );
  }

  async settings(roundId: number | null, turnId: number | null, status: Status): Promise<void> {
    await this.c.query(
      `INSERT INTO game_settings (season_code, current_round_id, current_turn_id, status, updated_at)
       VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
       ON CONFLICT (competition) DO UPDATE SET current_round_id = $2, current_turn_id = $3, status = $4`,
      [this.season, roundId, turnId, status],
    );
  }

  async status(status: Status, turnId?: number): Promise<void> {
    await this.c.query(`UPDATE game_settings SET status = $1, current_turn_id = coalesce($2, current_turn_id)`, [status, turnId ?? null]);
  }

  /**
   * A userteam with its own user. `squad` = 11 players.id in LAYOUT order; roles default to ROLES.
   * `saved: false` = never saved (no first_saved_at). Returns userteams.id.
   */
  async userteam(opts: { squad: number[]; captain?: number | null; bank?: number; roles?: Role[]; saved?: boolean }): Promise<number> {
    const n = ++this.teamNo;
    const user = await one<{ id: number }>(
      this.c,
      `INSERT INTO users (name, email, first_name, last_name, updated_at) VALUES ($1, $2, 'First', $1, CURRENT_TIMESTAMP) RETURNING id`,
      [`User ${n}`, `user${n}@example.com`],
    );
    const team = await one<{ id: number }>(
      this.c,
      `INSERT INTO userteams (season_code, user_id, team_number, name, name_key, budget, bank, captain_player_id, first_saved_at, updated_at)
       VALUES ($1, $2, 1, $3, $4, 100, $5, $6, CASE WHEN $7 THEN CURRENT_TIMESTAMP END, CURRENT_TIMESTAMP) RETURNING id`,
      [this.season, user.id, `Team ${n}`, `team ${n}`, opts.bank ?? 0, opts.captain ?? null, opts.saved ?? true],
    );
    const roles = opts.roles ?? ROLES;
    for (let i = 0; i < opts.squad.length; i++) {
      await this.c.query(`INSERT INTO userteam_slots (userteam_id, slot, position, role, player_id) VALUES ($1, $2, $3, $4, $5)`, [
        team.id,
        i + 1,
        LAYOUT[i],
        roles[i],
        opts.squad[i],
      ]);
    }
    return team.id;
  }

  /** Locks the Turn, then (as the panel's Complete Turn would) moves to Check results and completes it. */
  async lockAndComplete(turnId: number): Promise<string> {
    await this.c.query(`SELECT f27_lock_turn($1)`, [turnId]);
    await this.status('CHECK_LIVE_SCORES', turnId);
    return (await one<{ s: string }>(this.c, `SELECT f27_complete_turn($1) AS s`, [turnId])).s;
  }
}

/** numeric columns come back as strings; null stays null. */
export const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** A locked lineup as one object, the way it was stored before its slots became columns. */
export interface StoredLineup {
  slots: { slot: number; position: string; role: string; playerId: number }[];
  captainPlayerId: number | null;
  formation: string;
  bank: number;
}

/** Reads a locked lineup through the view userteam_turn_slots. */
export async function storedLineup(c: Client, userteamId: number, turnId: number): Promise<StoredLineup> {
  const slots = await rows<StoredLineup['slots'][number] & { captain: boolean }>(
    c,
    `SELECT slot, position, role, player_id AS "playerId", is_captain AS captain FROM userteam_turn_slots WHERE userteam_id = $1 AND turn_id = $2 ORDER BY slot`,
    [userteamId, turnId],
  );
  const { bank } = await one<{ bank: string }>(c, 'SELECT bank FROM userteam_turns WHERE userteam_id = $1 AND turn_id = $2', [userteamId, turnId]);
  const starters = (position: string) => slots.filter((s) => s.position === position && s.role === 'STARTER').length;
  return {
    slots: slots.map(({ slot, position, role, playerId }) => ({ slot, position, role, playerId })),
    captainPlayerId: slots.find((s) => s.captain)?.playerId ?? null,
    formation: ['G', 'F', 'C'].map(starters).join('-'),
    bank: Number(bank),
  };
}
