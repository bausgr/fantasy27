import type { Db } from '../db.js';
import { effectiveStatus, isLockedStatus } from '../engine/status.js';
import type { EuroleagueApi } from '../euroleague/client.js';
import { Prisma, type GamePosition } from '../generated/prisma/client.js';
import type { JobReport } from '../jobs/runner.js';
import { syncRosters } from '../sync/rosters.js';
import { DEFAULT_COMPETITION, EUROLEAGUE, positionFromRoster, TURN_TIME_ZONE, type CompetitionRules } from './rules.js';

// ---------------------------------------------------------------------------
// Rounds and Turns
// ---------------------------------------------------------------------------

export interface ScheduleGame {
  gameCode: string;
  gameday: number;
  /** elg_games.round: RS / PI / PO / FF */
  round: string;
  /** elg_games.date (DATE, UTC midnight) */
  date: Date;
  tipOffAt: Date | null;
}

export interface PlannedTurn {
  /** YYYY-MM-DD in Europe/Madrid */
  gameDate: string;
  /** The day's first tip-off (null when no game has a tip-off yet). */
  lockAt: Date | null;
  gameCodes: string[];
}

export interface PlannedRound {
  number: number;
  phase: string;
  name: string;
  turns: PlannedTurn[];
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>();

/** The calendar date (YYYY-MM-DD) of an instant in a time zone. */
export function localDate(instant: Date, timeZone: string = TURN_TIME_ZONE): string {
  let format = dateFormatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    dateFormatters.set(timeZone, format);
  }
  return format.format(instant);
}

/** A game's game day: its tip-off's Madrid date, else the schedule date. */
export function gameDayOf(game: Pick<ScheduleGame, 'date' | 'tipOffAt'>): string {
  return game.tipOffAt ? localDate(game.tipOffAt) : game.date.toISOString().slice(0, 10);
}

export function roundName(number: number): string {
  return `Round ${number}`;
}

/** Most frequent value (first seen wins a tie). */
function mostFrequent(values: string[]): string {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best = values[0] ?? '';
  for (const [value, count] of counts) if (count > (counts.get(best) ?? 0)) best = value;
  return best;
}

/**
 * Groups a season's games into Rounds (one per gameday) and Turns (one per Madrid game day, numbered in date order).
 */
export function planRounds(games: ScheduleGame[]): PlannedRound[] {
  const byGameday = new Map<number, ScheduleGame[]>();
  for (const game of games) {
    const list = byGameday.get(game.gameday) ?? [];
    list.push(game);
    byGameday.set(game.gameday, list);
  }
  return [...byGameday.entries()]
    .sort(([a], [b]) => a - b)
    .map(([number, roundGames]) => {
      const byDay = new Map<string, ScheduleGame[]>();
      for (const game of roundGames) {
        const day = gameDayOf(game);
        const list = byDay.get(day) ?? [];
        list.push(game);
        byDay.set(day, list);
      }
      const turns = [...byDay.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([gameDate, dayGames]) => {
          const tipOffs = dayGames.flatMap((game) => (game.tipOffAt ? [game.tipOffAt.getTime()] : []));
          return {
            gameDate,
            lockAt: tipOffs.length > 0 ? new Date(Math.min(...tipOffs)) : null,
            gameCodes: dayGames.map((game) => game.gameCode).sort(),
          };
        });
      return { number, phase: mostFrequent(roundGames.map((game) => game.round)), name: roundName(number), turns };
    });
}

export interface ExistingTurn {
  id: number;
  number: number;
  /** YYYY-MM-DD */
  gameDate: string;
  /** Edited in the admin panel: number, date and lock time are kept. */
  locked: boolean;
  /** Locked by the engine or completed: nothing about it or its games changes any more. */
  started: boolean;
  /** The game's current Turn (still open): removed only when another open Turn can take its place. */
  current: boolean;
  /** Holds games that stay here (moved here by the admin, or now due on a started Turn's day): never removed. */
  hasLockedGames: boolean;
}

export type TurnAction =
  | { kind: 'create'; number: number; turn: PlannedTurn }
  | { kind: 'update'; id: number; number: number; turn: PlannedTurn }
  | { kind: 'keep'; id: number; number: number; turn: PlannedTurn | null };

export interface TurnPlan {
  actions: TurnAction[];
  /** Ids of unlocked turns with no games left (and no locked games). */
  remove: number[];
}

/**
 * Matches planned Turns to the stored ones by date. Locked and started turns keep their number; the others are
 * numbered in date order with the numbers those don't use, always after the started ones (the engine only moves
 * forward). A started turn gets no planned games. Unmatched turns are removed unless they are locked, started, hold
 * games that stay, or are the current one with no later open Turn to take over.
 */
export function reconcileTurns(existing: ExistingTurn[], planned: PlannedTurn[]): TurnPlan {
  const fixed = (turn: ExistingTurn) => turn.locked || turn.started;
  const byDate = new Map(existing.map((turn) => [turn.gameDate, turn]));
  const matched = new Set<number>();
  type Slot = { date: string; existing?: ExistingTurn; turn: PlannedTurn | null };
  const slots: Slot[] = planned.map((turn) => {
    const found = byDate.get(turn.gameDate);
    if (found) matched.add(found.id);
    return { date: turn.gameDate, existing: found, turn };
  });

  const remove: number[] = [];
  for (const turn of existing) {
    if (matched.has(turn.id)) continue;
    if (fixed(turn) || turn.hasLockedGames) slots.push({ date: turn.gameDate, existing: turn, turn: null });
    else remove.push(turn.id);
  }
  const current = existing.find((turn) => turn.current);
  const takesOver = ({ existing: turn }: Slot) => !turn || (!turn.started && turn.number > current!.number);
  if (current && remove.includes(current.id) && !slots.some(takesOver)) {
    remove.splice(remove.indexOf(current.id), 1);
    slots.push({ date: current.gameDate, existing: current, turn: null });
  }
  slots.sort((a, b) => a.date.localeCompare(b.date));

  const taken = new Set(slots.filter((slot) => slot.existing && fixed(slot.existing)).map((slot) => slot.existing!.number));
  let next = 1 + Math.max(0, ...existing.filter((turn) => turn.started).map((turn) => turn.number));
  const nextFree = () => {
    while (taken.has(next)) next += 1;
    taken.add(next);
    return next;
  };

  const actions = slots.map((slot): TurnAction => {
    const { existing: turn } = slot;
    if (turn && fixed(turn)) return { kind: 'keep', id: turn.id, number: turn.number, turn: turn.started ? null : slot.turn };
    const number = nextFree();
    if (!slot.turn) return { kind: 'keep', id: turn!.id, number, turn: null };
    return turn ? { kind: 'update', id: turn.id, number, turn: slot.turn } : { kind: 'create', number, turn: slot.turn };
  });
  return { actions, remove };
}

export interface BuildRoundsResult {
  rounds: number;
  roundsCreated: number;
  lockedRoundsKept: number;
  turns: number;
  turnsRemoved: number;
  gamesAssigned: number;
  /** Games that stay where they are: moved by the admin, or in a Turn that has started. */
  lockedGamesKept: number;
  /** Games whose day belongs to a started Turn they aren't in: the admin assigns them by hand. */
  gamesToAssign: number;
  /** The new current Turn ("Round 16, Turn 2"), when the open current Turn's day changed; else null. */
  currentTurnMoved: string | null;
}

const dateOnly = (date: Date) => date.toISOString().slice(0, 10);
const asDate = (day: string) => new Date(`${day}T00:00:00Z`);

/**
 * The "Build Rounds and Turns" job. Rows the admin edited (locked) are kept, and so are the Turns that have started
 * (LOCKED or COMPLETED, or the current Turn from its lock time on, even before the tick locks it) with their games:
 * no game leaves or joins them here. A game due on a started Turn's day stays where it is (or in no Turn), counted in
 * `gamesToAssign`. A day whose games all sit elsewhere (moved by the admin, or in a started Turn) gets no Turn: an empty
 * one can't be completed.
 * While the current Turn is still open, the game follows the schedule: when its games move to another day, or a new
 * day comes before it, the Round's first open Turn becomes the current one (the engine only moves forward, so it would
 * never play a Turn it is already past).
 */
export async function buildRoundsAndTurns(
  db: Db,
  seasonCode: string,
  report: JobReport,
  competition: string = DEFAULT_COMPETITION,
): Promise<BuildRoundsResult> {
  const games = await db.elgGame.findMany({
    where: { seasonCode },
    select: { gameCode: true, gameday: true, round: true, date: true, tipOffAt: true },
  });
  if (games.length === 0) throw new Error(`No games stored for ${seasonCode}. Run the sync first.`);
  const plan = planRounds(games);
  await report(5, `${plan.length} rounds from ${games.length} games`);

  const result: BuildRoundsResult = {
    rounds: plan.length,
    roundsCreated: 0,
    lockedRoundsKept: 0,
    turns: 0,
    turnsRemoved: 0,
    gamesAssigned: 0,
    lockedGamesKept: 0,
    gamesToAssign: 0,
    currentTurnMoved: null,
  };

  for (const [index, planned] of plan.entries()) {
    await db.$transaction(
      async (tx) => {
        const key = { competition_seasonCode_number: { competition, seasonCode, number: planned.number } };
        const stored = await tx.round.findUnique({ where: key });
        let roundId: number;
        if (!stored) {
          roundId = (await tx.round.create({ data: { competition, seasonCode, number: planned.number, name: planned.name, phase: planned.phase } })).id;
          result.roundsCreated += 1;
        } else {
          roundId = stored.id;
          // Holds the Round's Turns until the commit, so the tick can't lock (or a completion score) one meanwhile.
          // Before the Round's own row, as f27_lock_turn does.
          await tx.$queryRaw`SELECT id FROM turns WHERE round_id = ${roundId} ORDER BY id FOR UPDATE`;
          if (stored.locked) result.lockedRoundsKept += 1;
          else await tx.round.update({ where: { id: roundId }, data: { phase: planned.phase } });
        }

        const settings = await tx.gameSettings.findUnique({ where: { competition }, select: { currentTurnId: true, status: true } });
        const now = new Date();
        const hasStarted = (turn: { id: number; status: string; lockAt: Date | null }) =>
          turn.status !== 'UPCOMING' ||
          (settings !== null && turn.id === settings.currentTurnId && isLockedStatus(effectiveStatus({ status: settings.status, currentTurn: turn }, now)));

        // The Round's days without the games that stay in another Turn: one that has started, or the one the admin moved
        // them to. They must not leave an empty Turn on their own day, nor set its lock time.
        const assigned = await tx.turnGame.findMany({
          where: { gameCode: { in: planned.turns.flatMap((t) => t.gameCodes) } },
          select: { gameCode: true, locked: true, turn: { select: { id: true, status: true, lockAt: true, roundId: true, gameDate: true } } },
        });
        const lockedGames = new Set(assigned.filter((row) => row.locked).map((row) => row.gameCode));
        const startedGames = new Set(assigned.filter((row) => hasStarted(row.turn)).map((row) => row.gameCode));
        const dayOf = new Map(planned.turns.flatMap((t) => t.gameCodes.map((code) => [code, t.gameDate] as const)));
        const elsewhere = new Set(
          assigned
            .filter((row) => startedGames.has(row.gameCode) || (row.locked && (row.turn.roundId !== roundId || dateOnly(row.turn.gameDate) !== dayOf.get(row.gameCode))))
            .map((row) => row.gameCode),
        );
        result.lockedGamesKept += new Set([...lockedGames, ...startedGames]).size;
        const plannedTurns = planRounds(games.filter((game) => game.gameday === planned.number && !elsewhere.has(game.gameCode)))[0]?.turns ?? [];

        const existing = await tx.turn.findMany({
          where: { roundId },
          select: { id: true, number: true, gameDate: true, lockAt: true, status: true, locked: true, games: { select: { gameCode: true, locked: true } } },
        });
        const current = existing.find((turn) => turn.id === settings?.currentTurnId && !hasStarted(turn));
        const startedDays = new Set(existing.filter(hasStarted).map((turn) => dateOnly(turn.gameDate)));
        const refusedGames = new Set(plannedTurns.filter((turn) => startedDays.has(turn.gameDate)).flatMap((turn) => turn.gameCodes));
        result.gamesToAssign += refusedGames.size;
        const turnPlan = reconcileTurns(
          existing.map((turn) => ({
            id: turn.id,
            number: turn.number,
            gameDate: dateOnly(turn.gameDate),
            locked: turn.locked,
            started: hasStarted(turn),
            current: turn.id === current?.id,
            hasLockedGames: turn.games.some((game) => game.locked || refusedGames.has(game.gameCode)),
          })),
          plannedTurns,
        );

        if (turnPlan.remove.length > 0) await tx.turn.deleteMany({ where: { id: { in: turnPlan.remove } } });
        result.turnsRemoved += turnPlan.remove.length;
        // Free the numbers of the other turns first so renumbering can't hit the (round_id, number) unique key.
        const fixedIds = new Set(existing.filter((turn) => turn.locked || hasStarted(turn)).map((turn) => turn.id));
        for (const action of turnPlan.actions) {
          if (action.kind !== 'create' && !fixedIds.has(action.id)) {
            await tx.turn.update({ where: { id: action.id }, data: { number: -action.id } });
          }
        }

        for (const action of turnPlan.actions) {
          let turnId: number;
          if (action.kind === 'create') {
            turnId = (
              await tx.turn.create({
                data: { competition, roundId, number: action.number, gameDate: asDate(action.turn.gameDate), lockAt: action.turn.lockAt },
              })
            ).id;
          } else if (action.kind === 'update') {
            turnId = action.id;
            await tx.turn.update({ where: { id: turnId }, data: { number: action.number, lockAt: action.turn.lockAt } });
          } else {
            turnId = action.id;
            if (!fixedIds.has(turnId)) await tx.turn.update({ where: { id: turnId }, data: { number: action.number } });
          }
          result.turns += 1;
          for (const gameCode of action.turn?.gameCodes ?? []) {
            if (lockedGames.has(gameCode)) continue;
            await tx.turnGame.upsert({
              where: { gameCode },
              create: { gameCode, turnId, competition },
              update: { turnId },
            });
            result.gamesAssigned += 1;
          }
        }

        // The current Turn follows the schedule while it is open (deleting its row above cleared it in the settings).
        // Open Turns that were already before it were passed over on purpose, so they never become current here.
        if (current) {
          const passed = existing.filter((turn) => !hasStarted(turn) && turn.number < current.number).map((turn) => turn.id);
          const first = await tx.turn.findFirst({
            where: { roundId, status: 'UPCOMING', id: { notIn: passed } },
            orderBy: { number: 'asc' },
            select: { id: true, number: true },
          });
          if (first && first.id !== current.id) {
            await tx.gameSettings.updateMany({
              where: { competition, OR: [{ currentTurnId: current.id }, { currentTurnId: null }] },
              data: { currentTurnId: first.id },
            });
            result.currentTurnMoved = `${planned.name}, Turn ${first.number}`;
          }
        }
      },
      { timeout: 30_000 },
    );
    await report(5 + ((index + 1) / plan.length) * 95, `Round ${planned.number} done (${index + 1}/${plan.length})`);
  }
  if (result.currentTurnMoved) await report(100, `Done. The current Turn is now ${result.currentTurnMoved}.`);
  return result;
}

// ---------------------------------------------------------------------------
// Game players
// ---------------------------------------------------------------------------

export interface StintRow {
  externalId: number;
  playerCode: string;
  teamCode: string;
  type: string;
  position: number | null;
  active: boolean;
  startDate: Date | null;
  playerName: string;
}

export interface PlannedPlayer {
  playerCode: string;
  teamCode: string;
  position: GamePosition;
}

export interface MissingPosition {
  playerCode: string;
  name: string;
  teamCode: string;
}

/**
 * One game player per person with an active stint (a player or the head coach): the latest active stint wins.
 * Players whose stint has no position are listed for the admin to fix.
 */
export function planGamePlayers(
  stints: StintRow[],
  rules: CompetitionRules = EUROLEAGUE,
): { players: PlannedPlayer[]; missing: MissingPosition[] } {
  const latest = new Map<string, StintRow>();
  for (const stint of stints) {
    if (!stint.active || (stint.type !== rules.playerType && stint.type !== rules.coachType)) continue;
    const current = latest.get(stint.playerCode);
    const time = (s: StintRow) => s.startDate?.getTime() ?? Number.NEGATIVE_INFINITY;
    if (!current || time(stint) > time(current) || (time(stint) === time(current) && stint.externalId > current.externalId)) {
      latest.set(stint.playerCode, stint);
    }
  }
  const players: PlannedPlayer[] = [];
  const missing: MissingPosition[] = [];
  for (const stint of [...latest.values()].sort((a, b) => a.playerCode.localeCompare(b.playerCode))) {
    const position = positionFromRoster(stint.type, stint.position, rules);
    if (position) players.push({ playerCode: stint.playerCode, teamCode: stint.teamCode, position });
    else missing.push({ playerCode: stint.playerCode, name: stint.playerName, teamCode: stint.teamCode });
  }
  return { players, missing };
}

export interface BuildPlayersResult {
  players: number;
  created: number;
  updated: number;
  lockedKept: number;
  deactivated: number;
  /** Clubs whose head coach changed: their coach row moved to the new coach (only the name changes). */
  coachesMoved: number;
  missingPosition: MissingPosition[];
}

const BATCH = 100;

/**
 * The "Build game players" job: from the season's active roster stints. Locked rows are kept. Rows it creates get
 * `addedRoundId` (the Round current at the build; null for the season's first build).
 * A head coach belongs to his club for the whole season (Chris, 2026-12-18): when a club changes coach, its existing
 * coach row moves to the new coach (`playerCode`, so the name and photo) and keeps its price, initial value,
 * statistics and place in every team; locked rows too, since who coaches the club isn't an edited field. The club's
 * coach row is its active row (the newest if several). A coach who moves to another club takes that club's row, never
 * his old one. Codes are unique per season, so the code changes run first, in one transaction, through temporary
 * codes (with placeholder elg_players rows, deleted at the end).
 */
export async function buildGamePlayers(
  db: Db,
  seasonCode: string,
  report: JobReport,
  competition: string = DEFAULT_COMPETITION,
  addedRoundId: number | null = null,
): Promise<BuildPlayersResult> {
  const stints = await db.elgSeasonRoster.findMany({
    where: { seasonCode, active: true },
    select: {
      externalId: true,
      playerCode: true,
      teamCode: true,
      type: true,
      position: true,
      active: true,
      startDate: true,
      player: { select: { name: true } },
    },
  });
  if (stints.length === 0) throw new Error(`No active roster stints for ${seasonCode}. Run the sync first.`);
  const { players, missing } = planGamePlayers(stints.map(({ player, ...stint }) => ({ ...stint, playerName: player.name })));
  await report(10, `${players.length} players, ${missing.length} without a position`);

  const existing = new Map(
    (await db.player.findMany({ where: { competition, seasonCode }, select: { id: true, playerCode: true, teamCode: true, position: true, locked: true, active: true } })).map(
      (row) => [row.playerCode, row],
    ),
  );
  const result: BuildPlayersResult = { players: players.length, created: 0, updated: 0, lockedKept: 0, deactivated: 0, coachesMoved: 0, missingPosition: missing };

  // Coaches first: each club's coach row (active first, then the newest) goes to the club's planned coach.
  const coachRows = [...existing.values()].filter((row) => row.position === 'HC').sort((a, b) => Number(b.active) - Number(a.active) || b.id - a.id);
  const assigned = new Map<number, string>(); // coach row id → its coach's code
  const rowFor = new Map<string, (typeof coachRows)[number]>(); // planned coach code → his row
  for (const planned of players.filter((p) => p.position === 'HC')) {
    const row = coachRows.find((r) => r.teamCode === planned.teamCode && !assigned.has(r.id));
    if (!row) continue;
    assigned.set(row.id, planned.playerCode);
    rowFor.set(planned.playerCode, row);
  }
  // A planned coach without a club row keeps a row of his own if he has one no club row took.
  for (const planned of players.filter((p) => p.position === 'HC' && !rowFor.has(p.playerCode))) {
    const own = existing.get(planned.playerCode);
    if (own && own.position === 'HC' && !assigned.has(own.id)) {
      assigned.set(own.id, planned.playerCode);
      rowFor.set(planned.playerCode, own);
    }
  }
  const codeChanges = coachRows.filter((row) => assigned.has(row.id) && assigned.get(row.id) !== row.playerCode);
  if (codeChanges.length > 0) {
    const temp = (id: number) => `~build~${id}`;
    await db.$transaction([
      db.elgPlayer.createMany({ data: codeChanges.map((row) => ({ code: temp(row.id), name: 'Build game players (temporary)' })), skipDuplicates: true }),
      ...codeChanges.map((row) => db.player.update({ where: { id: row.id }, data: { playerCode: temp(row.id) } })),
      ...codeChanges.map((row) => db.player.update({ where: { id: row.id }, data: { playerCode: assigned.get(row.id)!, active: true } })),
      db.elgPlayer.deleteMany({ where: { code: { in: codeChanges.map((row) => temp(row.id)) } } }),
    ]);
    result.coachesMoved = codeChanges.length;
  }
  const plannedCodes = new Set(players.map((player) => player.playerCode));

  const writes = [];
  for (const planned of players) {
    const coachRow = rowFor.get(planned.playerCode);
    const row = coachRow ?? (planned.position === 'HC' ? undefined : existing.get(planned.playerCode));
    if (coachRow && coachRow.playerCode !== planned.playerCode) {
      // Moved above (only the name changes).
    } else if (coachRow) {
      if (coachRow.locked) result.lockedKept += 1;
      else {
        writes.push(db.player.update({ where: { id: coachRow.id }, data: { teamCode: planned.teamCode, active: true } }));
        result.updated += 1;
      }
    } else if (!row) {
      writes.push(db.player.create({ data: { competition, seasonCode, ...planned, addedRoundId } }));
      result.created += 1;
    } else if (row.locked) {
      result.lockedKept += 1;
    } else {
      writes.push(db.player.update({ where: { id: row.id }, data: { teamCode: planned.teamCode, position: planned.position, active: true } }));
      result.updated += 1;
    }
  }
  const left = [...existing.values()].filter((row) => row.active && (row.position === 'HC' ? !assigned.has(row.id) : !plannedCodes.has(row.playerCode)));
  const gone = left.filter((row) => !row.locked).map((row) => row.id);
  // A locked player whose registration ended leaves the game too, and his row is unlocked: locked and inactive means
  // "never plays" (the season simulation leaves him out). A row without any registration was added by hand and stays.
  const registered = new Set(stints.map((stint) => stint.playerCode));
  const lockedLeft = left.filter((row) => row.locked && row.position !== 'HC' && !registered.has(row.playerCode));
  if (lockedLeft.length > 0) {
    const ended = await db.elgSeasonRoster.findMany({ where: { seasonCode, playerCode: { in: lockedLeft.map((row) => row.playerCode) } }, select: { playerCode: true } });
    const endedCodes = new Set(ended.map((stint) => stint.playerCode));
    gone.push(...lockedLeft.filter((row) => endedCodes.has(row.playerCode)).map((row) => row.id));
  }
  if (gone.length > 0) writes.push(db.player.updateMany({ where: { id: { in: gone } }, data: { active: false, locked: false } }));
  result.deactivated = gone.length;

  for (let start = 0; start < writes.length; start += BATCH) {
    await db.$transaction(writes.slice(start, start + BATCH));
    await report(10 + ((start + BATCH) / Math.max(writes.length, 1)) * 90, `Saved ${Math.min(start + BATCH, writes.length)}/${writes.length}`);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Check for new players
// ---------------------------------------------------------------------------

export interface ChangedPlayer {
  playerCode: string;
  name: string;
  teamCode: string;
  /** The club he left (club changes only). */
  fromTeamCode?: string;
  /** Of a player who joined, in roundSquadChanges only: his players.id, initial value and price (null = none yet). */
  id?: number;
  initialValue?: number | null;
  price?: number | null;
  /** roundSquadChanges only: the day he joined this club, or left it (the roster's date; null = none stored). */
  since?: Date | null;
}

export interface PlayerChanges {
  added: ChangedPlayer[];
  moved: ChangedPlayer[];
  /** No club any more: now inactive. */
  left: ChangedPlayer[];
  /** Inactive before, active again. */
  returned: ChangedPlayer[];
  /** Clubs with a new head coach (their coach row moved to him). */
  coaches: ChangedPlayer[];
  positions: ChangedPlayer[];
  missingPosition: MissingPosition[];
  /** Locked rows are never changed: what the EuroLeague says about them, for the admin to decide. */
  lockedMoved: ChangedPlayer[];
  lockedLeft: ChangedPlayer[];
  /** Clubs whose roster could not be fetched: their stored roster was used. */
  failedClubs: string[];
}

export interface CheckPlayersResult {
  newPlayers: number;
  clubChanges: number;
  playersLeft: number;
  changes: PlayerChanges;
}

/**
 * The "Check for new players" job (the Missing prices page, only on a click): fetches every club's roster, runs
 * Build game players on it and names what changed. New players have no price, so they show under Missing prices.
 * Prices, locked rows and the history (stat lines, performances and Round statistics keep their own club) are never
 * touched. `guard` runs once more after the fetch, which takes a while, and throws when the game has moved on.
 */
export async function checkNewPlayers(
  db: Db,
  api: EuroleagueApi,
  seasonCode: string,
  clubs: readonly string[],
  report: JobReport,
  guard: () => Promise<void>,
  addedRoundId: number | null = null,
): Promise<CheckPlayersResult> {
  const snapshot = () =>
    db.player.findMany({
      where: { competition: DEFAULT_COMPETITION, seasonCode },
      select: { id: true, playerCode: true, teamCode: true, position: true, active: true, locked: true, elgPlayer: { select: { name: true } } },
      orderBy: [{ teamCode: 'asc' }, { playerCode: 'asc' }],
    });

  const failedClubs: string[] = [];
  for (const [index, club] of clubs.entries()) {
    await report((index / clubs.length) * 70, `Fetching the rosters… ${index + 1}/${clubs.length}`);
    if ((await syncRosters(db, api, seasonCode, [club])).failed.length > 0) failedClubs.push(club);
  }
  if (failedClubs.length === clubs.length) throw new Error('No club roster could be fetched from the EuroLeague. Nothing was changed. Try again later.');

  await guard();
  const before = new Map((await snapshot()).map((row) => [row.id, row]));
  const built = await buildGamePlayers(db, seasonCode, (done) => report(70 + done * 0.3, 'Updating the game players…'), DEFAULT_COMPETITION, addedRoundId);
  const after = await snapshot();

  const changes: PlayerChanges = {
    added: [], moved: [], left: [], returned: [], coaches: [], positions: [],
    missingPosition: built.missingPosition, lockedMoved: [], lockedLeft: [], failedClubs,
  };
  const stints = await db.elgSeasonRoster.findMany({
    where: { seasonCode, active: true },
    select: { externalId: true, playerCode: true, teamCode: true, type: true, position: true, active: true, startDate: true },
  });
  const planned = new Map(planGamePlayers(stints.map((stint) => ({ ...stint, playerName: '' }))).players.map((p) => [p.playerCode, p]));
  for (const row of after) {
    const who = { playerCode: row.playerCode, name: row.elgPlayer.name, teamCode: row.teamCode };
    const old = before.get(row.id);
    if (!old) {
      changes.added.push(who);
      continue;
    }
    if (old.playerCode !== row.playerCode) changes.coaches.push(who);
    else if (old.teamCode !== row.teamCode) changes.moved.push({ ...who, fromTeamCode: old.teamCode });
    if (old.active && !row.active) changes.left.push(who);
    if (!old.active && row.active) changes.returned.push(who);
    if (old.position !== row.position) changes.positions.push(who);
    if (row.locked && row.active) {
      const now = planned.get(row.playerCode);
      if (!now) changes.lockedLeft.push(who);
      else if (now.teamCode !== row.teamCode) changes.lockedMoved.push({ ...who, teamCode: now.teamCode, fromTeamCode: row.teamCode });
    }
  }
  return { newPlayers: changes.added.length, clubChanges: changes.moved.length, playersLeft: changes.left.length, changes };
}

/**
 * What changed in the clubs' squads between the Round before and this one: the stored roster dates at each Round's first
 * lock, with the rules of applyRoundSquads (src/sim/world.ts). Only reads. `saved` = during a season simulation, which
 * moves the lock times and puts each Round's squads in the players table: the real ones are in f27_sim.saved_state.
 * Null when one of the two Rounds has no lock time yet, so there is nothing to compare.
 */
export async function roundSquadChanges(db: Db, seasonCode: string, roundNumber: number, saved: boolean): Promise<PlayerChanges | null> {
  const changes: PlayerChanges = {
    added: [], moved: [], left: [], returned: [], coaches: [], positions: [],
    missingPosition: [], lockedMoved: [], lockedLeft: [], failedClubs: [],
  };
  // The season's first Round has nothing before it.
  if (roundNumber <= 1) return changes;
  const lockAt = saved ? Prisma.sql`s.value::timestamptz` : Prisma.sql`t.lock_at`;
  const savedLocks = saved ? Prisma.sql`JOIN f27_sim.saved_state s ON s.kind = 'lock' AND s.key = t.id::text` : Prisma.empty;
  const locks = await db.$queryRaw<{ number: number; at: Date | null }[]>`
    SELECT r.number, min(${lockAt}) AS at
      FROM turns t JOIN rounds r ON r.id = t.round_id ${savedLocks}
     WHERE r.competition = ${DEFAULT_COMPETITION} AND r.season_code = ${seasonCode} AND r.number IN (${roundNumber}, ${roundNumber - 1})
     GROUP BY r.number`;
  const lockOf = (number: number) => locks.find((row) => row.number === number)?.at?.toISOString();
  const lock = lockOf(roundNumber);
  const lockBefore = lockOf(roundNumber - 1);
  if (!lock || !lockBefore) return null;

  const players = saved
    ? Prisma.sql`
      SELECT p.id, p.position, p.price, p.initial_value, s.value::jsonb->>'playerCode' AS player_code, s.value::jsonb->>'teamCode' AS team_code,
             (s.value::jsonb->>'active')::boolean AS active, (s.value::jsonb->>'locked')::boolean AS locked
        FROM f27_sim.saved_state s JOIN players p ON s.kind = 'player' AND p.id = s.key::int
       WHERE p.competition = ${DEFAULT_COMPETITION} AND p.season_code = ${seasonCode}`
    : Prisma.sql`
      SELECT p.id, p.position, p.price, p.initial_value, p.player_code, p.team_code, p.active, p.locked
        FROM players p WHERE p.competition = ${DEFAULT_COMPETITION} AND p.season_code = ${seasonCode}`;
  const rows = await db.$queryRaw<
    { coach: boolean; id: number | null; code: string; name: string; club: string | null; before: string | null; since: Date | null; initial_value: number | null; price: number | null }[]
  >`
    WITH d (number, at) AS (VALUES (${roundNumber}::int, ${lock}::timestamptz), (${roundNumber - 1}::int, ${lockBefore}::timestamptz)),
    orig AS (${players}),
    squad AS (
      SELECT DISTINCT ON (d.number, o.id) d.number, o.id, rs.player_code, rs.team_code, rs.start_date, rs.end_date, o.initial_value, o.price
        FROM orig o CROSS JOIN d
        JOIN elg_season_rosters rs ON rs.season_code = ${seasonCode} AND rs.type = 'J' AND rs.player_code = o.player_code
       WHERE o.position <> 'HC' AND (o.active OR NOT o.locked)
         AND coalesce(rs.start_date, '-infinity'::timestamptz) <= d.at AND (rs.end_date IS NULL OR rs.end_date > d.at)
       ORDER BY d.number, o.id, rs.start_date DESC NULLS LAST, rs.external_id DESC
    ),
    coach AS (
      SELECT DISTINCT ON (d.number, rs.team_code) d.number, rs.team_code, rs.player_code, rs.start_date
        FROM d JOIN elg_season_rosters rs ON rs.season_code = ${seasonCode} AND rs.type = 'E'
       WHERE rs.team_code IN (SELECT team_code FROM orig WHERE position = 'HC')
         AND coalesce(rs.start_date, '-infinity'::timestamptz) <= d.at AND (rs.end_date IS NULL OR rs.end_date > d.at)
       ORDER BY d.number, rs.team_code, rs.start_date DESC NULLS LAST, rs.external_id DESC
    ),
    diff AS (
      SELECT false AS coach, n.id, coalesce(n.player_code, b.player_code) AS code, n.team_code AS club, b.team_code AS before,
             CASE WHEN n.id IS NULL THEN b.end_date ELSE n.start_date END AS since, n.initial_value, n.price
        FROM (SELECT * FROM squad WHERE number = ${roundNumber}) n
        FULL JOIN (SELECT * FROM squad WHERE number = ${roundNumber - 1}) b ON b.id = n.id
       WHERE n.team_code IS DISTINCT FROM b.team_code
      UNION ALL
      SELECT true, NULL, n.player_code, n.team_code, NULL, n.start_date, NULL, NULL
        FROM coach n JOIN coach b ON b.team_code = n.team_code AND b.number = ${roundNumber - 1}
       WHERE n.number = ${roundNumber} AND n.player_code <> b.player_code
    )
    SELECT diff.coach, diff.id, diff.code, e.name, diff.club, diff.before, diff.since, diff.initial_value::float8 AS initial_value, diff.price::float8 AS price
      FROM diff JOIN elg_players e ON e.code = diff.code
     ORDER BY coalesce(diff.club, diff.before), e.name`;
  for (const row of rows) {
    const who = { playerCode: row.code, name: row.name, teamCode: (row.club ?? row.before)!, since: row.since };
    if (row.coach) changes.coaches.push(who);
    else if (row.before === null) changes.added.push({ ...who, id: row.id!, initialValue: row.initial_value, price: row.price });
    else if (row.club === null) changes.left.push(who);
    else changes.moved.push({ ...who, fromTeamCode: row.before });
  }
  return changes;
}
