import type { EuroleagueApi } from '../src/euroleague/client.js';
import type { Db } from '../src/db.js';

export interface Op {
  model: string;
  action: string;
  args: Record<string, unknown>;
}

interface FakeGame {
  gameCode: string;
  game: number;
  homeCode: string;
  awayCode: string;
}

/**
 * Minimal stand-in for the Prisma client: model calls record an operation,
 * $transaction commits the recorded operations (or throws when told to fail).
 */
/** Rows edited in the admin panel (the sync must not overwrite them). */
export interface FakeLocks {
  teams?: string[];
  players?: string[];
  stints?: number[];
  games?: string[];
  /** Locked stat lines by player code (any game). */
  lines?: string[];
}

type FindArgs = { where?: { locked?: boolean }; select?: Record<string, unknown> } | undefined;
const isLockQuery = (args: FindArgs) => args?.where?.locked === true;

export function createFakeDb(
  options: {
    pendingGames?: FakeGame[];
    teams?: string[];
    failTransactionFor?: string;
    locks?: FakeLocks;
    /** Rows the game-results sync reads (gameCode, locked and the result columns). */
    gameResults?: Record<string, unknown>[];
  } = {},
) {
  const locks = options.locks ?? {};
  const committed: Op[] = [];
  const direct: Op[] = [];
  const op = (model: string, action: string) => (args: Record<string, unknown>) => ({ model, action, args });

  const db = {
    elgTeam: {
      upsert: op('elgTeam', 'upsert'),
      findMany: async (args?: FindArgs) =>
        (isLockQuery(args) ? (locks.teams ?? []) : (options.teams ?? [])).map((code) => ({ code })),
      createMany: async (args: Record<string, unknown>) => {
        direct.push({ model: 'elgTeam', action: 'createMany', args });
        return { count: 0 };
      },
    },
    elgPlayer: { upsert: op('elgPlayer', 'upsert'), findMany: async () => (locks.players ?? []).map((code) => ({ code })) },
    elgSeasonRoster: {
      upsert: op('elgSeasonRoster', 'upsert'),
      findMany: async () => (locks.stints ?? []).map((externalId) => ({ externalId })),
    },
    elgPlayerGameStat: {
      upsert: op('elgPlayerGameStat', 'upsert'),
      findMany: async () => (locks.lines ?? []).map((playerCode) => ({ playerCode })),
    },
    elgGame: {
      upsert: op('elgGame', 'upsert'),
      update: op('elgGame', 'update'),
      findMany: async (args?: FindArgs) => {
        if (args?.select && 'tipOffAt' in args.select) return options.gameResults ?? [];
        return isLockQuery(args) ? (locks.games ?? []).map((gameCode) => ({ gameCode })) : (options.pendingGames ?? []);
      },
    },
    $transaction: async (ops: Op[]) => {
      const failFor = options.failTransactionFor;
      if (failFor && JSON.stringify(ops).includes(failFor)) throw new Error(`write failed for ${failFor}`);
      committed.push(...ops);
      return ops;
    },
  };
  return { db: db as unknown as Db, committed, direct };
}

export function createFakeApi(overrides: Partial<EuroleagueApi>): EuroleagueApi {
  const notUsed = () => {
    throw new Error('not used in this test');
  };
  return {
    getClubs: notUsed,
    getClubPeople: notUsed,
    getSchedule: notUsed,
    getSeasonGames: notUsed,
    getGame: notUsed,
    getGameStats: notUsed,
    getLiveBoxscore: async () => null,
    ...overrides,
  };
}
