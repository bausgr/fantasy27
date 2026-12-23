// Rounds/Turns and game players planning (pure functions; no database).
import { describe, expect, it } from 'vitest';
import {
  gameDayOf,
  localDate,
  planGamePlayers,
  planRounds,
  reconcileTurns,
  type ExistingTurn,
  type PlannedTurn,
  type ScheduleGame,
  type StintRow,
} from '../src/game/builders.js';
import { AVAILABILITY_STATUSES, AVAILABILITY_VALUE, positionFromRoster, rulesFor } from '../src/game/rules.js';

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const game = (gameCode: string, gameday: number, tipOff: string | null, date = tipOff?.slice(0, 10) ?? '2026-12-09', round = 'RS'): ScheduleGame => ({
  gameCode,
  gameday,
  round,
  date: day(date),
  tipOffAt: tipOff ? new Date(tipOff) : null,
});

describe('game days', () => {
  it('reads dates in Europe/Madrid', () => {
    // 23:30 UTC in December = 00:30 the next day in Madrid (UTC+1).
    expect(localDate(new Date('2026-12-09T23:30:00Z'))).toBe('2026-12-10');
    expect(localDate(new Date('2026-12-09T19:00:00Z'))).toBe('2026-12-09');
  });

  it('falls back to the schedule date without a tip-off', () => {
    expect(gameDayOf({ date: day('2026-12-11'), tipOffAt: null })).toBe('2026-12-11');
  });
});

describe('planRounds', () => {
  const games = [
    game('E2026_3', 16, '2026-12-10T19:00:00Z'),
    game('E2026_1', 16, '2026-12-09T17:45:00Z'),
    game('E2026_2', 16, '2026-12-09T19:30:00Z'),
    game('E2026_4', 16, '2026-12-11T19:00:00Z'),
    game('E2026_5', 15, '2026-12-04T19:15:00Z'),
  ];

  it('makes one Round per gameday and one Turn per Madrid date, in date order', () => {
    const rounds = planRounds(games);
    expect(rounds.map((round) => round.number)).toEqual([15, 16]);
    const r16 = rounds[1]!;
    expect(r16).toMatchObject({ name: 'Round 16', phase: 'RS' });
    expect(r16.turns.map((turn) => turn.gameDate)).toEqual(['2026-12-09', '2026-12-10', '2026-12-11']);
    expect(r16.turns[0]!.gameCodes).toEqual(['E2026_1', 'E2026_2']);
  });

  it("locks each Turn at its day's first tip-off", () => {
    const turn = planRounds(games)[1]!.turns[0]!;
    expect(turn.lockAt?.toISOString()).toBe('2026-12-09T17:45:00.000Z');
  });

  it('leaves lockAt empty when no game of the day has a tip-off', () => {
    const [round] = planRounds([game('E2026_9', 1, null, '2026-10-01')]);
    expect(round!.turns[0]).toMatchObject({ gameDate: '2026-10-01', lockAt: null });
  });

  it('takes the most frequent phase code', () => {
    const [round] = planRounds([game('a', 39, '2027-04-14T18:00:00Z', undefined, 'PI'), game('b', 39, '2027-04-14T20:00:00Z', undefined, 'PI'), game('c', 39, '2027-04-15T18:00:00Z', undefined, 'RS')]);
    expect(round!.phase).toBe('PI');
  });
});

describe('reconcileTurns', () => {
  const planned = (gameDate: string, gameCodes: string[] = ['g']): PlannedTurn => ({ gameDate, lockAt: null, gameCodes });
  const existing = (id: number, number: number, gameDate: string, extra: Partial<ExistingTurn> = {}): ExistingTurn => ({
    id,
    number,
    gameDate,
    locked: false,
    started: false,
    current: false,
    hasLockedGames: false,
    ...extra,
  });

  it('creates every Turn when none exist, numbered in date order', () => {
    const plan = reconcileTurns([], [planned('2026-12-09'), planned('2026-12-10')]);
    expect(plan.remove).toEqual([]);
    expect(plan.actions.map((a) => [a.kind, a.number])).toEqual([
      ['create', 1],
      ['create', 2],
    ]);
  });

  it('matches stored Turns by date and renumbers them', () => {
    const plan = reconcileTurns([existing(7, 1, '2026-12-10')], [planned('2026-12-09'), planned('2026-12-10')]);
    expect(plan.actions).toMatchObject([
      { kind: 'create', number: 1 },
      { kind: 'update', id: 7, number: 2 },
    ]);
  });

  it('keeps a locked Turn and its number; the others take the free numbers', () => {
    const plan = reconcileTurns([existing(5, 1, '2026-12-11', { locked: true })], [planned('2026-12-09'), planned('2026-12-11')]);
    expect(plan.actions).toMatchObject([
      { kind: 'create', number: 2 },
      { kind: 'keep', id: 5, number: 1 },
    ]);
  });

  it('removes an unlocked Turn whose day has no games, but keeps locked ones and ones holding moved games', () => {
    const plan = reconcileTurns(
      [existing(1, 1, '2026-12-01'), existing(2, 2, '2026-12-02', { locked: true }), existing(3, 3, '2026-12-03', { hasLockedGames: true })],
      [planned('2026-12-09')],
    );
    expect(plan.remove).toEqual([1]);
    expect(plan.actions.map((a) => (a.kind === 'create' ? 'new' : a.id))).toEqual([2, 3, 'new']);
    // Turn 2 keeps number 2; the others take 1 and 3.
    expect(plan.actions.map((a) => a.number)).toEqual([2, 1, 3]);
  });

  it('leaves a started Turn as it is: never removed, renumbered or given games', () => {
    const plan = reconcileTurns(
      [existing(1, 1, '2026-12-08', { started: true }), existing(2, 2, '2026-12-09', { started: true }), existing(3, 3, '2026-12-10')],
      [planned('2026-12-09'), planned('2026-12-10')],
    );
    expect(plan.remove).toEqual([]);
    expect(plan.actions).toMatchObject([
      { kind: 'keep', id: 1, number: 1, turn: null },
      { kind: 'keep', id: 2, number: 2, turn: null },
      { kind: 'update', id: 3, number: 3 },
    ]);
  });

  it('removes the current Turn only when a later open Turn can take over', () => {
    const turns = [existing(1, 1, '2026-12-08', { started: true }), existing(2, 2, '2026-12-09', { current: true })];
    expect(reconcileTurns(turns, [planned('2026-12-11')])).toMatchObject({ remove: [2], actions: [{ id: 1 }, { kind: 'create', number: 2 }] });
    expect(reconcileTurns(turns, [])).toMatchObject({ remove: [], actions: [{ id: 1 }, { kind: 'keep', id: 2, number: 2 }] });
  });

  it('numbers a new Turn after the started ones, even on an earlier day (the engine only moves forward)', () => {
    const plan = reconcileTurns([existing(5, 2, '2026-12-11', { started: true })], [planned('2026-12-09'), planned('2026-12-11')]);
    expect(plan.actions).toMatchObject([
      { kind: 'create', number: 3 },
      { kind: 'keep', id: 5, number: 2 },
    ]);
  });
});

describe('game players', () => {
  const stint = (playerCode: string, extra: Partial<StintRow> = {}): StintRow => ({
    externalId: 1,
    playerCode,
    teamCode: 'OLY',
    type: 'J',
    position: 1,
    active: true,
    startDate: new Date('2026-07-01T00:00:00Z'),
    playerName: playerCode,
    ...extra,
  });

  it('maps roster positions and the head coach', () => {
    expect(positionFromRoster('J', 1)).toBe('G');
    expect(positionFromRoster('J', 2)).toBe('F');
    expect(positionFromRoster('J', 3)).toBe('C');
    expect(positionFromRoster('E', null)).toBe('HC');
    expect(positionFromRoster('J', null)).toBeNull();
    expect(positionFromRoster('A', 1)).toBeNull();
  });

  it('uses the latest active stint and lists players without a position', () => {
    const { players, missing } = planGamePlayers([
      stint('P1', { teamCode: 'OLY', startDate: new Date('2026-07-01'), externalId: 1 }),
      stint('P1', { teamCode: 'PAN', startDate: new Date('2026-11-15'), externalId: 2 }),
      stint('P2', { position: 3 }),
      stint('P3', { position: null, playerName: 'NO POSITION' }),
      stint('C1', { type: 'E', position: null }),
      stint('P4', { active: false }),
      stint('X1', { type: 'A' }),
    ]);
    expect(players).toEqual([
      { playerCode: 'C1', teamCode: 'OLY', position: 'HC' },
      { playerCode: 'P1', teamCode: 'PAN', position: 'G' },
      { playerCode: 'P2', teamCode: 'OLY', position: 'C' },
    ]);
    expect(missing).toEqual([{ playerCode: 'P3', name: 'NO POSITION', teamCode: 'OLY' }]);
  });
});

describe('rules', () => {
  it('describes the EuroLeague squad', () => {
    const rules = rulesFor('E');
    expect(rules.squad).toEqual({ G: 4, F: 4, C: 2, HC: 1 });
    expect(rules.formations).toEqual(['2-2-1', '1-2-2', '2-1-2', '1-3-1', '3-1-1']);
    expect(() => rulesFor('X')).toThrow(/No game rules/);
  });

  it('derives an availability bar value for every status, from 100 down to 0', () => {
    expect(AVAILABILITY_STATUSES.map((status) => AVAILABILITY_VALUE[status])).toEqual([100, 85, 65, 50, 50, 25, 0]);
  });
});
