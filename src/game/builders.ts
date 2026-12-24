import type { Db } from '../db.js';
import type { GamePosition } from '../generated/prisma/client.js';
import type { JobReport } from '../jobs/runner.js';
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
  /** Edited in the admin panel, or already live or completed: number, date and lock time are kept. */
  locked: boolean;
  /** Holds games the admin moved here: never removed. */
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
 * Matches planned Turns to the stored ones by date. Locked turns keep their number; the others are numbered
 * in date order with the numbers locked turns don't use. Unmatched unlocked turns are removed unless the admin
 * moved games into them.
 */
export function reconcileTurns(existing: ExistingTurn[], planned: PlannedTurn[]): TurnPlan {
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
    if (turn.locked || turn.hasLockedGames) slots.push({ date: turn.gameDate, existing: turn, turn: null });
    else remove.push(turn.id);
  }
  slots.sort((a, b) => a.date.localeCompare(b.date));

  const taken = new Set(slots.filter((slot) => slot.existing?.locked).map((slot) => slot.existing!.number));
  let next = 1;
  const nextFree = () => {
    while (taken.has(next)) next += 1;
    taken.add(next);
    return next;
  };

  const actions = slots.map((slot): TurnAction => {
    const { existing: turn } = slot;
    if (turn?.locked) return { kind: 'keep', id: turn.id, number: turn.number, turn: slot.turn };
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
  lockedGamesKept: number;
  /** Games whose day belongs to a live or completed Turn they aren't in: the admin assigns them by hand. */
  gamesToAssign: number;
}

const dateOnly = (date: Date) => date.toISOString().slice(0, 10);
const asDate = (day: string) => new Date(`${day}T00:00:00Z`);

/**
 * The "Build Rounds and Turns" job. Rows the admin edited (locked) are kept. So are live and completed Turns, with
 * their games: their lineups or scores already count on them.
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
          if (stored.locked) result.lockedRoundsKept += 1;
          else await tx.round.update({ where: { id: roundId }, data: { phase: planned.phase } });
        }

        const existing = await tx.turn.findMany({
          where: { roundId },
          select: { id: true, number: true, gameDate: true, locked: true, status: true, games: { where: { locked: true }, select: { gameCode: true } } },
        });
        const startedIds = new Set(existing.filter((turn) => turn.status !== 'UPCOMING').map((turn) => turn.id));
        const turnPlan = reconcileTurns(
          existing.map((turn) => ({
            id: turn.id,
            number: turn.number,
            gameDate: dateOnly(turn.gameDate),
            locked: turn.locked || startedIds.has(turn.id),
            hasLockedGames: turn.games.length > 0,
          })),
          planned.turns,
        );

        if (turnPlan.remove.length > 0) await tx.turn.deleteMany({ where: { id: { in: turnPlan.remove } } });
        result.turnsRemoved += turnPlan.remove.length;
        // Free the numbers of the other turns first so renumbering can't hit the (round_id, number) unique key.
        const lockedIds = new Set(existing.filter((turn) => turn.locked || startedIds.has(turn.id)).map((turn) => turn.id));
        for (const action of turnPlan.actions) {
          if (action.kind !== 'create' && !lockedIds.has(action.id)) {
            await tx.turn.update({ where: { id: action.id }, data: { number: -action.id } });
          }
        }

        // Games the admin moved, and the games of started Turns (also in another Round), stay where they are.
        const keptGames = new Set(
          (
            await tx.turnGame.findMany({
              where: {
                gameCode: { in: planned.turns.flatMap((t) => t.gameCodes) },
                OR: [{ locked: true }, { turn: { status: { not: 'UPCOMING' } } }],
              },
              select: { gameCode: true },
            })
          ).map((row) => row.gameCode),
        );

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
            if (!lockedIds.has(turnId)) await tx.turn.update({ where: { id: turnId }, data: { number: action.number } });
          }
          result.turns += 1;
          for (const gameCode of action.turn?.gameCodes ?? []) {
            if (keptGames.has(gameCode)) {
              result.lockedGamesKept += 1;
              continue;
            }
            if (startedIds.has(turnId)) {
              result.gamesToAssign += 1;
              continue;
            }
            await tx.turnGame.upsert({
              where: { gameCode },
              create: { gameCode, turnId, competition },
              update: { turnId },
            });
            result.gamesAssigned += 1;
          }
        }
      },
      { timeout: 30_000 },
    );
    await report(5 + ((index + 1) / plan.length) * 95, `Round ${planned.number} done (${index + 1}/${plan.length})`);
  }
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
 * `addedRoundId` (the Round current at the build; null for the season's first build), for the New players page.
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
  const gone = [...existing.values()]
    .filter((row) => (row.position === 'HC' ? !assigned.has(row.id) : !plannedCodes.has(row.playerCode)) && !row.locked && row.active)
    .map((row) => row.id);
  if (gone.length > 0) writes.push(db.player.updateMany({ where: { id: { in: gone } }, data: { active: false } }));
  result.deactivated = gone.length;

  for (let start = 0; start < writes.length; start += BATCH) {
    await db.$transaction(writes.slice(start, start + BATCH));
    await report(10 + ((start + BATCH) / Math.max(writes.length, 1)) * 90, `Saved ${Math.min(start + BATCH, writes.length)}/${writes.length}`);
  }
  return result;
}
