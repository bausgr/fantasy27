import type { EuroleagueApi } from '../euroleague/client.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { Db } from '../db.js';
import { describeError, type SyncFailure } from './errors.js';
import { mapGame, withoutKeys } from './mappers.js';

export interface GamesResult {
  total: number;
  played: number;
  /** Schedule rows that could not be mapped (left out, the rest are stored). */
  invalid: SyncFailure[];
}

/** Upserts the whole schedule; locked games keep their panel edits. stats_synced_at is never touched here. */
export async function syncGames(db: Db, api: EuroleagueApi, seasonCode: string): Promise<GamesResult> {
  const games: Prisma.ElgGameUncheckedCreateInput[] = [];
  const invalid: SyncFailure[] = [];
  for (const item of await api.getSchedule(seasonCode)) {
    try {
      games.push(mapGame(item, seasonCode));
    } catch (error) {
      const failure = { item: `schedule row ${item.gamecode || '(no gamecode)'}`, message: describeError(error) };
      invalid.push(failure);
      console.warn(`  ${failure.item} skipped: ${failure.message}`);
    }
  }

  // A schedule team missing from the clubs list would break the foreign key: add a minimal row.
  const known = new Set((await db.elgTeam.findMany({ select: { code: true } })).map((team) => team.code));
  const missing = new Map<string, string>();
  for (const game of games) {
    if (!known.has(game.homeCode)) missing.set(game.homeCode, game.homeTeam);
    if (!known.has(game.awayCode)) missing.set(game.awayCode, game.awayTeam);
  }
  if (missing.size > 0) {
    console.warn(`  schedule references teams not in the clubs list: ${[...missing.keys()].join(', ')}`);
    await db.elgTeam.createMany({
      data: [...missing].map(([code, name]) => ({ code, name })),
      skipDuplicates: true,
    });
  }

  const locked = new Set(
    (await db.elgGame.findMany({ where: { seasonCode, locked: true }, select: { gameCode: true } })).map(
      (game) => game.gameCode,
    ),
  );
  await db.$transaction(
    games.map((game) =>
      db.elgGame.upsert({
        where: { gameCode: game.gameCode },
        create: game,
        update: locked.has(game.gameCode) ? {} : withoutKeys(game, ['gameCode']),
      }),
    ),
  );
  return { total: games.length, played: games.filter((game) => game.played).length, invalid };
}
