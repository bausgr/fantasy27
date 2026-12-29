// The two build jobs against an in-memory fake of the Prisma calls they make (no database).
// The fake enforces the (round_id, number) unique key, so a renumbering mistake fails the test.
import { describe, expect, it, vi } from 'vitest';
import type { Db } from '../src/db.js';
import { buildGamePlayers, buildRoundsAndTurns } from '../src/game/builders.js';

type RoundRow = { id: number; competition: string; seasonCode: string; number: number; name: string; phase: string; locked: boolean };
type TurnRow = { id: number; competition: string; roundId: number; number: number; gameDate: Date; lockAt: Date | null; locked: boolean; status?: 'UPCOMING' | 'LOCKED' | 'COMPLETED' };
type TurnGameRow = { gameCode: string; turnId: number; competition: string; locked: boolean };
type GameRow = { gameCode: string; gameday: number; round: string; date: Date; tipOffAt: Date | null };

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const game = (gameCode: string, gameday: number, tipOff: string): GameRow => ({
  gameCode,
  gameday,
  round: 'RS',
  date: day(tipOff.slice(0, 10)),
  tipOffAt: new Date(tipOff),
});

function roundsDb(games: GameRow[], seed: { rounds?: RoundRow[]; turns?: TurnRow[]; turnGames?: TurnGameRow[]; currentTurnId?: number } = {}) {
  const rounds = [...(seed.rounds ?? [])];
  const turns = [...(seed.turns ?? [])];
  const turnGames = [...(seed.turnGames ?? [])];
  const settings = { currentTurnId: seed.currentTurnId ?? null, status: 'TRADES_OPEN' };
  let nextId = 100;
  const checkUnique = (turn: TurnRow) => {
    if (turns.some((t) => t !== turn && t.roundId === turn.roundId && t.number === turn.number)) {
      throw new Error(`Unique (round_id, number) violated: round ${turn.roundId}, number ${turn.number}`);
    }
  };
  const db = {
    // The row lock on the Round's Turns.
    $queryRaw: async () => [],
    gameSettings: {
      findUnique: async () => ({ ...settings }),
      updateMany: async ({ data }: { data: { currentTurnId: number } }) => {
        Object.assign(settings, data);
        return { count: 1 };
      },
    },
    elgGame: { findMany: async () => games },
    round: {
      findUnique: async ({ where }: { where: { competition_seasonCode_number: { seasonCode: string; number: number } } }) =>
        rounds.find((r) => r.seasonCode === where.competition_seasonCode_number.seasonCode && r.number === where.competition_seasonCode_number.number) ?? null,
      create: async ({ data }: { data: Omit<RoundRow, 'id' | 'locked'> }) => {
        const row = { id: nextId++, locked: false, ...data };
        rounds.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: number }; data: Partial<RoundRow> }) => Object.assign(rounds.find((r) => r.id === where.id)!, data),
    },
    turn: {
      findMany: async ({ where }: { where: { roundId: number } }) =>
        turns
          .filter((t) => t.roundId === where.roundId)
          .map((t) => ({ ...t, status: t.status ?? 'UPCOMING', games: turnGames.filter((g) => g.turnId === t.id).map((g) => ({ gameCode: g.gameCode, locked: g.locked })) })),
      findFirst: async ({ where }: { where: { roundId: number; id: { notIn: number[] } } }) =>
        turns
          .filter((t) => t.roundId === where.roundId && (t.status ?? 'UPCOMING') === 'UPCOMING' && !where.id.notIn.includes(t.id))
          .sort((a, b) => a.number - b.number)[0] ?? null,
      create: async ({ data }: { data: Omit<TurnRow, 'id' | 'locked'> }) => {
        const row = { id: nextId++, locked: false, ...data };
        checkUnique(row);
        turns.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: number }; data: Partial<TurnRow> }) => {
        const row = turns.find((t) => t.id === where.id)!;
        const next = { ...row, ...data };
        checkUnique(next);
        return Object.assign(row, data);
      },
      deleteMany: async ({ where }: { where: { id: { in: number[] } } }) => {
        for (const id of where.id.in) {
          turns.splice(turns.findIndex((t) => t.id === id), 1);
          // As the database: a deleted Turn takes its game assignments with it and clears the current Turn.
          if (settings.currentTurnId === id) settings.currentTurnId = null;
          for (const row of turnGames.filter((g) => g.turnId === id)) turnGames.splice(turnGames.indexOf(row), 1);
        }
        return { count: where.id.in.length };
      },
    },
    turnGame: {
      findMany: async ({ where }: { where: { gameCode: { in: string[] } } }) =>
        turnGames
          .filter((g) => where.gameCode.in.includes(g.gameCode))
          .map((g) => {
            const turn = turns.find((t) => t.id === g.turnId)!;
            return { gameCode: g.gameCode, locked: g.locked, turn: { id: turn.id, status: turn.status ?? 'UPCOMING', lockAt: turn.lockAt, roundId: turn.roundId, gameDate: turn.gameDate } };
          }),
      upsert: async ({ where, create, update }: { where: { gameCode: string }; create: Omit<TurnGameRow, 'locked'>; update: { turnId: number } }) => {
        const row = turnGames.find((g) => g.gameCode === where.gameCode);
        if (row) return Object.assign(row, update);
        const created = { locked: false, ...create };
        turnGames.push(created);
        return created;
      },
    },
    $transaction: async (fn: (tx: unknown) => Promise<void>) => fn(db),
  };
  return { db: db as unknown as Db, rounds, turns, turnGames, settings };
}

const report = vi.fn(async () => {});

describe('buildRoundsAndTurns', () => {
  const games = [
    game('E2026_1', 16, '2026-12-09T17:45:00Z'),
    game('E2026_2', 16, '2026-12-09T19:30:00Z'),
    game('E2026_3', 16, '2026-12-10T19:00:00Z'),
    game('E2026_4', 17, '2026-12-16T19:00:00Z'),
  ];

  it('creates Rounds, Turns and assignments, and a second run changes nothing', async () => {
    const { db, rounds, turns, turnGames } = roundsDb(games);
    const first = await buildRoundsAndTurns(db, 'E2026', report);
    expect(first).toMatchObject({ rounds: 2, roundsCreated: 2, turns: 3, gamesAssigned: 4, turnsRemoved: 0 });
    expect(rounds.map((r) => r.name)).toEqual(['Round 16', 'Round 17']);
    const r16 = turns.filter((t) => t.roundId === rounds[0]!.id).sort((a, b) => a.number - b.number);
    expect(r16.map((t) => [t.number, t.lockAt?.toISOString()])).toEqual([
      [1, '2026-12-09T17:45:00.000Z'],
      [2, '2026-12-10T19:00:00.000Z'],
    ]);
    expect(turnGames.find((g) => g.gameCode === 'E2026_2')!.turnId).toBe(r16[0]!.id);

    const snapshot = JSON.stringify({ rounds, turns, turnGames });
    const second = await buildRoundsAndTurns(db, 'E2026', report);
    expect(second).toMatchObject({ roundsCreated: 0, turns: 3, turnsRemoved: 0 });
    expect(JSON.stringify({ rounds, turns, turnGames })).toBe(snapshot);
  });

  it('renumbers around a locked Turn without breaking the unique key, and keeps a moved game', async () => {
    const round: RoundRow = { id: 1, competition: 'E', seasonCode: 'E2026', number: 16, name: 'Round 16', phase: 'RS', locked: false };
    // The admin locked Turn 1 on 10 December; 9 December is new; the 11 December Turn has no games any more.
    const { db, turns, turnGames } = roundsDb(games, {
      rounds: [round],
      turns: [
        { id: 10, competition: 'E', roundId: 1, number: 1, gameDate: day('2026-12-10'), lockAt: null, locked: true },
        { id: 11, competition: 'E', roundId: 1, number: 2, gameDate: day('2026-12-11'), lockAt: null, locked: false },
      ],
      turnGames: [{ gameCode: 'E2026_3', turnId: 11, competition: 'E', locked: true }],
    });
    const result = await buildRoundsAndTurns(db, 'E2026', report);
    expect(result).toMatchObject({ lockedGamesKept: 1, turnsRemoved: 0 });
    const ofRound = turns.filter((t) => t.roundId === 1).sort((a, b) => a.gameDate.getTime() - b.gameDate.getTime());
    // 9 Dec (new) takes 2, the locked 10 Dec keeps 1, the 11 Dec Turn (holds the moved game) takes 3.
    expect(ofRound.map((t) => [t.gameDate.toISOString().slice(0, 10), t.number])).toEqual([
      ['2026-12-09', 2],
      ['2026-12-10', 1],
      ['2026-12-11', 3],
    ]);
    expect(turnGames.find((g) => g.gameCode === 'E2026_3')).toMatchObject({ turnId: 11, locked: true });
  });

  it('leaves live and completed Turns and their games alone', async () => {
    const round: RoundRow = { id: 1, competition: 'E', seasonCode: 'E2026', number: 16, name: 'Round 16', phase: 'RS', locked: false };
    const lockAt = new Date('2026-12-09T17:00:00Z');
    const turn = (id: number, number: number, date: string, status: TurnRow['status']): TurnRow => ({ id, competition: 'E', roundId: 1, number, gameDate: day(date), lockAt, locked: false, status });
    // Turn 1 (8 December) is completed: its only game got a new date since. Turn 2 (9 December) is live, and game 2,
    // stored in Turn 3, is now planned on its day.
    const { db, turns, turnGames } = roundsDb(games.slice(0, 3), {
      rounds: [round],
      turns: [turn(10, 1, '2026-12-08', 'COMPLETED'), turn(11, 2, '2026-12-09', 'LOCKED'), turn(12, 3, '2026-12-10', 'UPCOMING')],
      turnGames: [
        { gameCode: 'E2026_3', turnId: 10, competition: 'E', locked: false },
        { gameCode: 'E2026_1', turnId: 11, competition: 'E', locked: false },
        { gameCode: 'E2026_2', turnId: 12, competition: 'E', locked: false },
      ],
    });
    const started = () => JSON.stringify(turns.filter((t) => t.id !== 12));
    const before = started();
    const result = await buildRoundsAndTurns(db, 'E2026', report);
    expect(result).toMatchObject({ turnsRemoved: 0, lockedGamesKept: 2, gamesToAssign: 1, gamesAssigned: 0 });
    expect(started()).toBe(before);
    expect(turns.find((t) => t.id === 12)!.number).toBe(3);
    expect(turnGames.map((g) => [g.gameCode, g.turnId])).toEqual([['E2026_3', 10], ['E2026_1', 11], ['E2026_2', 12]]);
  });

  describe('Turns that have started', () => {
    const round: RoundRow = { id: 1, competition: 'E', seasonCode: 'E2026', number: 16, name: 'Round 16', phase: 'RS', locked: false };
    const turn = (id: number, number: number, date: string, extra: Partial<TurnRow> = {}): TurnRow => ({
      id, competition: 'E', roundId: 1, number, gameDate: day(date), lockAt: new Date(`${date}T17:45:00Z`), locked: false, ...extra,
    });
    const inTurn = (gameCode: string, turnId: number): TurnGameRow => ({ gameCode, turnId, competition: 'E', locked: false });
    const turnOf = (turnGames: TurnGameRow[], code: string) => turnGames.find((g) => g.gameCode === code)?.turnId;

    it.each(['LOCKED', 'COMPLETED'] as const)('keeps a %s Turn, its lock time and its games after a schedule change', async (status) => {
      // Game 1 was postponed from the 8th to the 20th (alone there); game 2 now tips off earlier on the 9th.
      const { db, turns, turnGames } = roundsDb(
        [game('E2026_1', 16, '2026-12-20T19:00:00Z'), game('E2026_2', 16, '2026-12-09T16:00:00Z'), game('E2026_3', 16, '2026-12-10T19:00:00Z')],
        {
          rounds: [{ ...round }],
          turns: [turn(10, 1, '2026-12-08', { status }), turn(11, 2, '2026-12-09', { status }), turn(12, 3, '2026-12-10')],
          turnGames: [inTurn('E2026_1', 10), inTurn('E2026_2', 11), inTurn('E2026_3', 12)],
        },
      );
      const result = await buildRoundsAndTurns(db, 'E2026', report);
      expect(result).toMatchObject({ lockedGamesKept: 2, gamesToAssign: 0, turnsRemoved: 0, turns: 3, gamesAssigned: 1 });
      // No empty Turn on the 20th; the Turns that started are untouched, the open one follows the schedule.
      expect(turns.map((t) => [t.id, t.number, t.lockAt?.toISOString()])).toEqual([
        [10, 1, '2026-12-08T17:45:00.000Z'],
        [11, 2, '2026-12-09T17:45:00.000Z'],
        [12, 3, '2026-12-10T19:00:00.000Z'],
      ]);
      expect(['E2026_1', 'E2026_2', 'E2026_3'].map((code) => turnOf(turnGames, code))).toEqual([10, 11, 12]);
    });

    it('adds no game to a started Turn: it stays in its own Turn, which is kept', async () => {
      const { db, turns, turnGames } = roundsDb([game('E2026_1', 16, '2026-12-08T17:45:00Z'), game('E2026_2', 16, '2026-12-08T19:00:00Z')], {
        rounds: [{ ...round }],
        turns: [turn(10, 1, '2026-12-08', { status: 'COMPLETED' }), turn(11, 2, '2026-12-09')],
        turnGames: [inTurn('E2026_1', 10), inTurn('E2026_2', 11)],
      });
      const result = await buildRoundsAndTurns(db, 'E2026', report);
      expect(result).toMatchObject({ gamesToAssign: 1, turnsRemoved: 0 });
      expect(turns.map((t) => [t.id, t.number])).toEqual([[10, 1], [11, 2]]);
      expect(turnOf(turnGames, 'E2026_2')).toBe(11);
    });

    it('counts the current Turn as started from its lock time, before the tick locks it', async () => {
      const seed = () => ({
        rounds: [{ ...round }],
        turns: [turn(10, 1, '2026-01-08')],
        turnGames: [inTurn('E2026_1', 10)],
      });
      const later = [game('E2026_1', 16, '2026-01-09T19:00:00Z')];
      const current = roundsDb(later, { ...seed(), currentTurnId: 10 });
      await buildRoundsAndTurns(current.db, 'E2026', report);
      expect(current.turns.map((t) => t.id)).toEqual([10]);
      expect(turnOf(current.turnGames, 'E2026_1')).toBe(10);

      // A past Turn the game never played (it isn't the current one) still follows the schedule.
      const other = roundsDb(later, seed());
      await buildRoundsAndTurns(other.db, 'E2026', report);
      expect(other.turns.map((t) => t.gameDate.toISOString().slice(0, 10))).toEqual(['2026-01-09']);
    });
  });

  // Far in the future, so the current Turn is still open.
  describe('the open current Turn and empty Turns', () => {
    const round: RoundRow = { id: 1, competition: 'E', seasonCode: 'E2026', number: 16, name: 'Round 16', phase: 'RS', locked: false };
    const turn = (id: number, number: number, date: string, status: TurnRow['status'] = 'UPCOMING'): TurnRow => ({
      id, competition: 'E', roundId: 1, number, gameDate: day(date), lockAt: new Date(`${date}T17:45:00Z`), locked: false, status,
    });
    const inTurn = (gameCode: string, turnId: number, locked = false): TurnGameRow => ({ gameCode, turnId, competition: 'E', locked });
    const numbers = (turns: TurnRow[]) => turns.map((t) => [t.number, t.gameDate.toISOString().slice(0, 10)]).sort((a, b) => Number(a[0]) - Number(b[0]));

    it('moves the game on to the new Turn when the current one\'s games move to another day', async () => {
      const { db, turns, turnGames, settings } = roundsDb([game('E2026_1', 16, '2099-12-08T17:45:00Z'), game('E2026_2', 16, '2099-12-11T19:00:00Z')], {
        rounds: [{ ...round }],
        turns: [turn(10, 1, '2099-12-08', 'COMPLETED'), turn(11, 2, '2099-12-09')],
        turnGames: [inTurn('E2026_1', 10), inTurn('E2026_2', 11)],
        currentTurnId: 11,
      });
      const result = await buildRoundsAndTurns(db, 'E2026', report);
      expect(numbers(turns)).toEqual([[1, '2099-12-08'], [2, '2099-12-11']]);
      expect(result.currentTurnMoved).toBe('Round 16, Turn 2');
      expect(settings.currentTurnId).toBe(turns.find((t) => t.number === 2)!.id);
      expect(turnGames.find((g) => g.gameCode === 'E2026_2')!.turnId).toBe(settings.currentTurnId);
    });

    it('makes a new day before the current Turn the current one, but never a Turn already passed over', async () => {
      const early = roundsDb([game('E2026_1', 16, '2099-12-09T19:00:00Z'), game('E2026_2', 16, '2099-12-10T19:00:00Z')], {
        rounds: [{ ...round }],
        turns: [turn(11, 1, '2099-12-10')],
        turnGames: [inTurn('E2026_1', 11), inTurn('E2026_2', 11)],
        currentTurnId: 11,
      });
      await buildRoundsAndTurns(early.db, 'E2026', report);
      expect(numbers(early.turns)).toEqual([[1, '2099-12-09'], [2, '2099-12-10']]);
      expect(early.settings.currentTurnId).toBe(early.turns.find((t) => t.number === 1)!.id);

      const passed = roundsDb([game('E2026_1', 16, '2099-12-09T19:00:00Z'), game('E2026_2', 16, '2099-12-10T19:00:00Z')], {
        rounds: [{ ...round }],
        turns: [turn(10, 1, '2099-12-09'), turn(11, 2, '2099-12-10')],
        turnGames: [inTurn('E2026_1', 10), inTurn('E2026_2', 11)],
        currentTurnId: 11,
      });
      expect((await buildRoundsAndTurns(passed.db, 'E2026', report)).currentTurnMoved).toBeNull();
      expect(passed.settings.currentTurnId).toBe(11);
    });

    it('keeps the current Turn when its Round has no other open Turn left', async () => {
      // Game 2 now belongs to Round 17.
      const { db, turns, settings } = roundsDb([game('E2026_1', 16, '2099-12-08T17:45:00Z'), game('E2026_2', 17, '2099-12-16T19:00:00Z')], {
        rounds: [{ ...round }],
        turns: [turn(10, 1, '2099-12-08', 'COMPLETED'), turn(11, 2, '2099-12-09')],
        turnGames: [inTurn('E2026_1', 10), inTurn('E2026_2', 11)],
        currentTurnId: 11,
      });
      await buildRoundsAndTurns(db, 'E2026', report);
      expect(numbers(turns.filter((t) => t.roundId === 1))).toEqual([[1, '2099-12-08'], [2, '2099-12-09']]);
      expect(settings.currentTurnId).toBe(11);
    });

    it('leaves no empty Turn on a day whose only game the admin moved, and no lock time from a moved game', async () => {
      const { db, turns, turnGames } = roundsDb(
        [game('E2026_1', 16, '2099-12-09T19:00:00Z'), game('E2026_2', 16, '2099-12-10T19:00:00Z'), game('E2026_3', 16, '2099-12-09T16:00:00Z')],
        {
          rounds: [{ ...round }],
          turns: [turn(10, 1, '2099-12-09'), turn(11, 2, '2099-12-10'), turn(12, 3, '2099-12-12')],
          // Moved by hand: game 2 to the 9th, game 3 to the 12th.
          turnGames: [inTurn('E2026_1', 10), inTurn('E2026_2', 10, true), inTurn('E2026_3', 12, true)],
        },
      );
      const result = await buildRoundsAndTurns(db, 'E2026', report);
      expect(result).toMatchObject({ turnsRemoved: 1, lockedGamesKept: 2 });
      expect(numbers(turns)).toEqual([[1, '2099-12-09'], [2, '2099-12-12']]);
      expect(turns.find((t) => t.id === 10)!.lockAt?.toISOString()).toBe('2099-12-09T19:00:00.000Z');
      expect(turnGames.map((g) => [g.gameCode, g.turnId])).toEqual([['E2026_1', 10], ['E2026_2', 10], ['E2026_3', 12]]);
    });

    it('still follows the tip-off of a locked game that sits on its own day (e.g. marked postponed)', async () => {
      const { db, turns } = roundsDb([game('E2026_1', 16, '2099-12-09T16:00:00Z')], {
        rounds: [{ ...round }],
        turns: [turn(10, 1, '2099-12-09')],
        turnGames: [inTurn('E2026_1', 10, true)],
      });
      await buildRoundsAndTurns(db, 'E2026', report);
      expect(turns.map((t) => [t.id, t.lockAt?.toISOString()])).toEqual([[10, '2099-12-09T16:00:00.000Z']]);
    });
  });

  it('fails clearly when the season has no games', async () => {
    await expect(buildRoundsAndTurns(roundsDb([]).db, 'E2026', report)).rejects.toThrow(/Run the sync first/);
  });
});

describe('buildGamePlayers', () => {
  type PlayerRow = { id: number; playerCode: string; teamCode: string; position: string; locked: boolean; active: boolean };
  const stint = (playerCode: string, teamCode: string, position: number | null, type = 'J') => ({
    externalId: Number(playerCode.replace(/\D/g, '')) || 1,
    playerCode,
    teamCode,
    type,
    position,
    active: true,
    startDate: new Date('2026-07-01T00:00:00Z'),
    player: { name: `NAME ${playerCode}` },
  });

  function playersDb(stints: ReturnType<typeof stint>[], stored: PlayerRow[]) {
    const rows = [...stored];
    let nextId = 100;
    const transaction = vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops));
    // As the database: player codes are unique in the season and must exist in elg_players.
    const elgCodes = new Set([...stints.map((s) => s.playerCode), ...stored.map((r) => r.playerCode)]);
    const checkCode = (code: string | undefined, id: number) => {
      if (code === undefined) return;
      if (!elgCodes.has(code)) throw new Error(`players_player_code_fkey: ${code}`);
      if (rows.some((r) => r.id !== id && r.playerCode === code)) throw new Error(`unique player_code: ${code}`);
    };
    const db = {
      elgSeasonRoster: { findMany: async () => stints },
      elgPlayer: {
        createMany: async ({ data }: { data: { code: string }[] }) => {
          for (const row of data) elgCodes.add(row.code);
          return { count: data.length };
        },
        deleteMany: async ({ where }: { where: { code: { in: string[] } } }) => {
          for (const code of where.code.in) {
            if (rows.some((r) => r.playerCode === code)) throw new Error(`still referenced: ${code}`);
            elgCodes.delete(code);
          }
          return { count: where.code.in.length };
        },
      },
      player: {
        findMany: async () => rows,
        create: async ({ data }: { data: Omit<PlayerRow, 'id' | 'locked' | 'active'> }) => {
          checkCode(data.playerCode, -1);
          const row = { id: nextId++, locked: false, active: true, ...data };
          rows.push(row);
          return row;
        },
        update: async ({ where, data }: { where: { id: number }; data: Partial<PlayerRow> }) => {
          checkCode(data.playerCode, where.id);
          return Object.assign(rows.find((r) => r.id === where.id)!, data);
        },
        updateMany: async ({ where, data }: { where: { id: { in: number[] } }; data: Partial<PlayerRow> }) => {
          for (const row of rows.filter((r) => where.id.in.includes(r.id))) Object.assign(row, data);
          return { count: where.id.in.length };
        },
      },
      $transaction: transaction,
    };
    return { db: db as unknown as Db, rows, transaction };
  }

  it('creates, updates, keeps locked rows, deactivates players who left and lists missing positions', async () => {
    const { db, rows } = playersDb(
      [stint('P1', 'PAN', 1), stint('P2', 'OLY', 3), stint('P3', 'OLY', null), stint('C1', 'OLY', null, 'E'), stint('P5', 'MAD', 2)],
      [
        { id: 1, playerCode: 'P1', teamCode: 'OLY', position: 'G', locked: false, active: true },
        { id: 5, playerCode: 'P5', teamCode: 'BAR', position: 'C', locked: true, active: true },
        { id: 9, playerCode: 'P9', teamCode: 'OLY', position: 'F', locked: false, active: true },
        { id: 8, playerCode: 'P8', teamCode: 'OLY', position: 'F', locked: true, active: true },
      ],
    );
    const result = await buildGamePlayers(db, 'E2026', report);
    expect(result).toMatchObject({ players: 4, created: 2, updated: 1, lockedKept: 1, deactivated: 1 });
    expect(result.missingPosition).toEqual([{ playerCode: 'P3', name: 'NAME P3', teamCode: 'OLY' }]);
    const byCode = Object.fromEntries(rows.map((r) => [r.playerCode, r]));
    expect(byCode['P1']).toMatchObject({ teamCode: 'PAN', position: 'G', active: true });
    expect(byCode['P5']).toMatchObject({ teamCode: 'BAR', position: 'C' }); // locked: untouched
    expect(byCode['P9']!.active).toBe(false); // left the league
    expect(byCode['P8']!.active).toBe(true); // locked, without any registration this season (added by hand): stays
    expect(byCode['C1']).toMatchObject({ position: 'HC', teamCode: 'OLY' });
  });

  it('marks players created during a Round as new in that Round (Phase 6), and none in the first build', async () => {
    const { db, rows } = playersDb([stint('P1', 'PAN', 1), stint('P2', 'OLY', 3)], [{ id: 1, playerCode: 'P1', teamCode: 'PAN', position: 'G', locked: false, active: true }]);
    await buildGamePlayers(db, 'E2026', report, 'E', 16);
    expect(rows.find((r) => r.playerCode === 'P2')).toMatchObject({ addedRoundId: 16 });
    expect(rows.find((r) => r.playerCode === 'P1')).not.toHaveProperty('addedRoundId');
    const first = playersDb([stint('P3', 'OLY', 2)], []);
    await buildGamePlayers(first.db, 'E2026', report);
    expect(first.rows[0]).toMatchObject({ addedRoundId: null });
  });

  describe('coach change (Chris, 2026-12-18: only the name changes)', () => {
    type CoachRow = PlayerRow & { price?: number; initialValue?: number };
    it('moves the club\'s coach row to the new coach, keeping everything else', async () => {
      const { db, rows } = playersDb(
        [stint('009314', 'ZAL', null, 'E'), stint('P1', 'ZAL', 1)],
        [
          { id: 7, playerCode: 'ACX', teamCode: 'ZAL', position: 'HC', locked: true, active: true, price: 6.5, initialValue: 6 } as CoachRow,
          { id: 1, playerCode: 'P1', teamCode: 'ZAL', position: 'G', locked: false, active: true },
        ],
      );
      const result = await buildGamePlayers(db, 'E2026', report);
      expect(result).toMatchObject({ created: 0, coachesMoved: 1, deactivated: 0 });
      expect(rows.filter((r) => r.position === 'HC')).toHaveLength(1);
      expect(rows.find((r) => r.id === 7)).toMatchObject({ playerCode: '009314', teamCode: 'ZAL', locked: true, active: true, price: 6.5, initialValue: 6 });
    });

    it('moves the club\'s active, newest coach row, never an old inactive one', async () => {
      const { db, rows } = playersDb(
        [stint('NEWC', 'ZAL', null, 'E')],
        [
          { id: 7, playerCode: 'ACX', teamCode: 'ZAL', position: 'HC', locked: false, active: true },
          { id: 3, playerCode: 'OLD1', teamCode: 'ZAL', position: 'HC', locked: false, active: false },
        ],
      );
      const result = await buildGamePlayers(db, 'E2026', report);
      expect(result).toMatchObject({ created: 0, coachesMoved: 1 });
      expect(rows.find((r) => r.id === 7)).toMatchObject({ playerCode: 'NEWC', active: true });
      expect(rows.find((r) => r.id === 3)).toMatchObject({ playerCode: 'OLD1', active: false });
    });

    it('keeps each club\'s row with its club when a coach moves to another club', async () => {
      // MOVER coached FFF and now coaches EEE (whose coach EOLD left); FFF's new coach is FNEW.
      const { db, rows } = playersDb(
        [stint('MOVER', 'EEE', null, 'E'), stint('FNEW', 'FFF', null, 'E')],
        [
          { id: 7, playerCode: 'EOLD', teamCode: 'EEE', position: 'HC', locked: false, active: true },
          { id: 8, playerCode: 'MOVER', teamCode: 'FFF', position: 'HC', locked: true, active: true },
        ],
      );
      const result = await buildGamePlayers(db, 'E2026', report);
      expect(result).toMatchObject({ created: 0, coachesMoved: 2, deactivated: 0 });
      expect(rows.find((r) => r.id === 7)).toMatchObject({ playerCode: 'MOVER', teamCode: 'EEE', active: true });
      expect(rows.find((r) => r.id === 8)).toMatchObject({ playerCode: 'FNEW', teamCode: 'FFF', active: true, locked: true });
      expect(rows).toHaveLength(2);
    });

    it('lets two clubs swap coaches (codes are unique, so through temporary codes)', async () => {
      const { db, rows } = playersDb(
        [stint('Y', 'AAA', null, 'E'), stint('X', 'BBB', null, 'E')],
        [
          { id: 7, playerCode: 'X', teamCode: 'AAA', position: 'HC', locked: false, active: true },
          { id: 8, playerCode: 'Y', teamCode: 'BBB', position: 'HC', locked: false, active: true },
        ],
      );
      const result = await buildGamePlayers(db, 'E2026', report);
      expect(result).toMatchObject({ created: 0, coachesMoved: 2 });
      expect(rows.map((r) => [r.id, r.playerCode, r.teamCode])).toEqual([
        [7, 'Y', 'AAA'],
        [8, 'X', 'BBB'],
      ]);
    });

    it('changes nothing when the coach is the same', async () => {
      const { db, rows } = playersDb([stint('ACX', 'ZAL', null, 'E')], [{ id: 7, playerCode: 'ACX', teamCode: 'ZAL', position: 'HC', locked: true, active: true }]);
      const result = await buildGamePlayers(db, 'E2026', report);
      expect(result).toMatchObject({ created: 0, coachesMoved: 0, lockedKept: 1 });
      expect(rows).toEqual([{ id: 7, playerCode: 'ACX', teamCode: 'ZAL', position: 'HC', locked: true, active: true }]);
    });

    it('creates a coach row for a club that has none', async () => {
      const { db, rows } = playersDb([stint('NEW', 'MIL', null, 'E')], [{ id: 7, playerCode: 'ACX', teamCode: 'ZAL', position: 'HC', locked: false, active: true }]);
      const result = await buildGamePlayers(db, 'E2026', report);
      expect(result).toMatchObject({ created: 1, coachesMoved: 0 });
      expect(rows.find((r) => r.playerCode === 'NEW')).toMatchObject({ teamCode: 'MIL', position: 'HC' });
    });

    it('still moves a player (not a coach) who changes club as before', async () => {
      const { db, rows } = playersDb([stint('P1', 'TEL', 1)], [{ id: 1, playerCode: 'P1', teamCode: 'MUN', position: 'G', locked: false, active: true }]);
      const result = await buildGamePlayers(db, 'E2026', report);
      expect(result).toMatchObject({ updated: 1, coachesMoved: 0 });
      expect(rows[0]).toMatchObject({ playerCode: 'P1', teamCode: 'TEL' });
    });
  });

  it('writes in batches of 100', async () => {
    const stints = Array.from({ length: 250 }, (_, i) => stint(`P${i + 1}`, 'OLY', 1));
    const { db, transaction } = playersDb(stints, []);
    await buildGamePlayers(db, 'E2026', report);
    expect(transaction.mock.calls.map((call) => (call[0] as unknown[]).length)).toEqual([100, 100, 50]);
  });
});
