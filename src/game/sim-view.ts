// What the public pages may show while a season simulation is in progress (Chris, 2026-12-23): the box scores of the
// whole real season are stored, but a game counts as played only once its Turn is completed or reaches Check live
// scores. Until then it is a game still to play, without a score. Everyone shows as Ready, because only the latest
// injury report is kept. Game dates are the real ones: the simulation moves the tip-offs in the database and keeps the
// originals in f27_sim.saved_state (lock times stay the moved ones). Nothing is changed in the database. "In progress" = the scratch schema f27_sim exists (a run
// is going, or one stopped halfway); without it every game counts, as always.
import { prisma } from '../db.js';
import { cached } from '../lib/cache.js';
import { simulationAllowedHere } from '../sim/guard.js';
import { scratchExists } from '../sim/liveness.js';
import { DEFAULT_COMPETITION } from './rules.js';

export interface SimView {
  /** A simulation is in progress. */
  active: boolean;
  /** Games the simulation has not reached yet (game codes). */
  hidden: string[];
  /** The real tip-off of every game (ISO; null = none set), by game code. Missing before the run has saved them. */
  tipOffs?: Record<string, string | null>;
}

const OFF: SimView = { active: false, hidden: [] };

/**
 * Kept 60 s under settings: (cleared with the game settings by every Turn the simulation opens, locks or restores).
 * Where a simulation can't run (production, Vercel, a remote database) nothing is asked.
 */
export async function loadSimView(season: string): Promise<SimView> {
  if (!simulationAllowedHere().ok) return OFF;
  return cached<SimView>(`settings:sim-view:${season}`, 60, async () => {
    if (!(await scratchExists(prisma))) return OFF;
    const rows = await prisma.$queryRaw<{ game_code: string }[]>`
      SELECT g.game_code
        FROM elg_games g
        LEFT JOIN turn_games tg ON tg.game_code = g.game_code
        LEFT JOIN turns t ON t.id = tg.turn_id
       WHERE g.season_code = ${season}
         AND t.status IS DISTINCT FROM 'COMPLETED'
         AND NOT EXISTS (SELECT 1 FROM game_settings s
                          WHERE s.competition = ${DEFAULT_COMPETITION} AND s.status = 'CHECK_LIVE_SCORES' AND s.current_turn_id = t.id)
       ORDER BY g.game_code`;
    return { active: true, hidden: rows.map((r) => r.game_code), tipOffs: await realTipOffs() };
  });
}

/** The tip-offs the simulation saved before moving them; none in the moment between its start and that save. */
async function realTipOffs(): Promise<Record<string, string | null>> {
  const [saved] = await prisma.$queryRaw<{ exists: boolean }[]>`SELECT to_regclass('f27_sim.saved_state') IS NOT NULL AS exists`;
  if (!saved?.exists) return {};
  const rows = await prisma.$queryRaw<{ game_code: string; tip_off_at: Date | null }[]>`
    SELECT key AS game_code, value::timestamptz AS tip_off_at FROM f27_sim.saved_state WHERE kind = 'tip'`;
  return Object.fromEntries(rows.map((r) => [r.game_code, r.tip_off_at?.toISOString() ?? null]));
}

/** The tip-off to show: the real one during a simulation, else the stored one. */
export function shownTipOff(game: { gameCode: string; tipOffAt: Date | null }, view: SimView): Date | null {
  const real = view.tipOffs?.[game.gameCode];
  if (real === undefined) return game.tipOffAt;
  return real === null ? null : new Date(real);
}

/** Prisma filter that leaves the hidden games out (nothing outside a simulation). */
export const notHidden = (view: SimView): { gameCode?: { notIn: string[] } } => (view.hidden.length > 0 ? { gameCode: { notIn: view.hidden } } : {});

interface GameResult {
  gameCode: string;
  played: boolean;
  homeScore: number | null;
  awayScore: number | null;
  overtimes?: number;
  tipOffAt?: Date | null;
}

/** The games as the pages show them: with their real tip-offs, and a hidden one still to play, without a score. */
export function asUpcoming<T extends GameResult>(games: T[], view: SimView): T[] {
  if (!view.active) return games;
  const hidden = new Set(view.hidden);
  return games.map((g) => ({
    ...g,
    ...(g.tipOffAt !== undefined && { tipOffAt: shownTipOff({ gameCode: g.gameCode, tipOffAt: g.tipOffAt }, view) }),
    ...(hidden.has(g.gameCode) && { played: false, homeScore: null, awayScore: null, ...(g.overtimes !== undefined && { overtimes: 0 }) }),
  }));
}
