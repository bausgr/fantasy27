// What the public pages and the admin panel may show while a season simulation
// is in progress (Chris, 2026-12-23): the box scores of the whole real season are stored, but a game counts as played
// only once its Turn is completed or reaches Check results. Until then it is a game still to play, without a score.
// Players keep their current status: only the latest injury report is kept. Game dates are the real ones: the simulation
// moves the tip-offs in the database and keeps the originals in f27_sim.saved_state. Lock times stay the moved ones on
// the public pages (the countdown); the admin pages show the real ones (shownLock). The admin data pages also show the
// squads of the simulated Round (loadAdminSim) and refuse the writes the simulation would undo or that would overwrite
// real results with the hidden ones (notDuringSimulation). Nothing is changed in the database. "In progress" = the scratch schema f27_sim exists (a run is going, or one stopped halfway); without
// it every game counts, as always.
import type { RequestHandler } from 'express';
import { prisma } from '../db.js';
import type { Prisma } from '../generated/prisma/client.js';
import { cached } from '../lib/cache.js';
import { Conflict } from '../lib/errors.js';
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
  /** The real lock time of every Turn (ISO; null = none set), by Turn id. Missing before the run has saved them. */
  locks?: Record<string, string | null>;
}

/** Where a simulation in progress stands, for the note on the admin pages. */
export interface SimPoint {
  round: string | null;
  turn: number | null;
}

const OFF: SimView = { active: false, hidden: [] };

/** A season simulation is going, paused or stopped halfway (only ever on a local database). Asks the database. */
export const inSimulation = async (): Promise<boolean> => simulationAllowedHere().ok && (await scratchExists(prisma));

/** Refuses with 409 during a season simulation; `what` says what can be done again once it has ended. */
export async function assertNoSimulation(what: string): Promise<void> {
  if (await inSimulation()) throw new Conflict(`A season simulation is running or paused. ${what} once it has ended.`);
}

/** Makes a router view-only during a season simulation. */
export const notDuringSimulation = (what: string): RequestHandler => async (req, _res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') await assertNoSimulation(what);
  next();
};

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
    return { active: true, hidden: rows.map((r) => r.game_code), ...(await realTimes()) };
  });
}

/** The tip-offs and lock times the simulation saved before moving them; none in the moment between its start and that save. */
async function realTimes(): Promise<Required<Pick<SimView, 'tipOffs' | 'locks'>>> {
  const [saved] = await prisma.$queryRaw<{ exists: boolean }[]>`SELECT to_regclass('f27_sim.saved_state') IS NOT NULL AS exists`;
  if (!saved?.exists) return { tipOffs: {}, locks: {} };
  const rows = await prisma.$queryRaw<{ kind: string; key: string; at: Date | null }[]>`
    SELECT kind, key, CASE WHEN kind IN ('tip', 'lock') THEN value::timestamptz END AS at
      FROM f27_sim.saved_state WHERE kind IN ('tip', 'lock')`;
  const byKey = (kind: string) => Object.fromEntries(rows.filter((r) => r.kind === kind).map((r) => [r.key, r.at?.toISOString() ?? null]));
  return { tipOffs: byKey('tip'), locks: byKey('lock') };
}

const realOr = (real: string | null | undefined, stored: Date | null): Date | null =>
  real === undefined ? stored : real === null ? null : new Date(real);

/** The tip-off to show: the real one during a simulation, else the stored one. */
export function shownTipOff(game: { gameCode: string; tipOffAt: Date | null }, view: SimView): Date | null {
  return realOr(view.tipOffs?.[game.gameCode], game.tipOffAt);
}

/** The lock time the admin pages show: the real one during a simulation, else the stored one. */
export function shownLock(turn: { id: number; lockAt: Date | null }, view: SimView): Date | null {
  return realOr(view.locks?.[String(turn.id)], turn.lockAt);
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

/** The simulation as the admin's data pages need it. */
export interface AdminSim extends SimView {
  /** The simulated season (the game's); null without a simulation. */
  season: string | null;
  /** Where the simulation stands, for the page's note; null without one. */
  point: SimPoint | null;
  /** The real first lock of the simulated Round (ISO): its squads are the roster stints of that moment. Null = unknown. */
  squadsAt: string | null;
}

const NO_SIM: AdminSim = { ...OFF, season: null, point: null, squadsAt: null };

/**
 * The simulation in progress for a page of `season` (left out: for any). Only the game's own season is simulated, so
 * another season's page shows the stored data.
 */
export async function loadAdminSim(season?: string): Promise<AdminSim> {
  if (!simulationAllowedHere().ok) return NO_SIM;
  // Under settings:, so it is cleared together with the view it holds.
  const sim = await cached<AdminSim>('settings:admin-sim', 60, async () => {
    if (!(await scratchExists(prisma))) return NO_SIM;
    const settings = await prisma.gameSettings.findUnique({
      where: { competition: DEFAULT_COMPETITION },
      select: {
        seasonCode: true,
        currentRound: { select: { name: true, turns: { select: { id: true } } } },
        currentTurn: { select: { number: true } },
      },
    });
    if (!settings) return NO_SIM;
    const view = await loadSimView(settings.seasonCode);
    const locks = (settings.currentRound?.turns ?? []).map((t) => view.locks?.[String(t.id)]).filter((at) => typeof at === 'string');
    return {
      ...view,
      season: settings.seasonCode,
      point: { round: settings.currentRound?.name ?? null, turn: settings.currentTurn?.number ?? null },
      squadsAt: locks.sort()[0] ?? null,
    };
  });
  return season === undefined || sim.season === season ? sim : NO_SIM;
}

// ---- Roster stints as of the simulated Round, by the rule the simulation puts the squads together with
// (applyRoundSquads in src/sim/world.ts): a stint counts from its start date up to its end date. ----

/** Prisma filter: the stints that had begun by the simulated Round (nothing outside a simulation). */
export function stintsBegun(sim: AdminSim): Prisma.ElgSeasonRosterWhereInput {
  if (!sim.season || !sim.squadsAt) return {};
  return { OR: [{ seasonCode: { not: sim.season } }, { startDate: null }, { startDate: { lte: new Date(sim.squadsAt) } }] };
}

/** Prisma filter: the stints active (or not) in the simulated Round; outside a simulation, by the stored flag. */
export function stintsActive(active: boolean | undefined, sim: AdminSim): Prisma.ElgSeasonRosterWhereInput {
  if (active === undefined) return {};
  if (!sim.season || !sim.squadsAt) return { active };
  const at = new Date(sim.squadsAt);
  return {
    OR: [
      { seasonCode: { not: sim.season }, active },
      { seasonCode: sim.season, ...(active ? { OR: [{ endDate: null }, { endDate: { gt: at } }] } : { endDate: { lte: at } }) },
    ],
  };
}

interface Stint {
  seasonCode: string;
  active: boolean;
  startDate: Date | null;
  endDate: Date | null;
}

/** The stints as they stood in the simulated Round: later ones left out, a departure still to come not shown yet. */
export function shownStints<T extends Stint>(stints: T[], sim: AdminSim): T[] {
  if (!sim.season || !sim.squadsAt) return stints;
  const at = new Date(sim.squadsAt);
  return stints
    .filter((s) => s.seasonCode !== sim.season || s.startDate === null || s.startDate <= at)
    .map((s) => {
      if (s.seasonCode !== sim.season) return s;
      const active = s.endDate === null || s.endDate > at;
      return { ...s, active, endDate: active && !s.active ? null : s.endDate };
    });
}
