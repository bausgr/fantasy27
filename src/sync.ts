import { createEuroleagueApi, EUROLEAGUE_BASE_URL } from './euroleague/client.js';
import { createHttpClient } from './euroleague/http.js';
import { loadConfig } from './config.js';
import { prisma as db } from './db.js';
import { describeError, type SyncFailure } from './sync/errors.js';
import { syncGames } from './sync/games.js';
import { syncGameResults } from './sync/game-results.js';
import { syncRosters } from './sync/rosters.js';
import { syncStats } from './sync/stats.js';
import { syncTeams } from './sync/teams.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const http = createHttpClient({ baseUrl: EUROLEAGUE_BASE_URL, delayMs: config.requestDelayMs });
  const api = createEuroleagueApi(http);
  const started = Date.now();
  const problems: SyncFailure[] = [];

  try {
    console.log(`Syncing season ${config.seasonCode} (${config.requestDelayMs} ms between requests)`);

    const teamCodes = await syncTeams(db, api, config.seasonCode);
    console.log(`  teams: ${teamCodes.length}`);

    const rosters = await syncRosters(db, api, config.seasonCode, teamCodes);
    problems.push(...rosters.failed);
    console.log(`  roster rows (players + head coaches): ${rosters.rows}, clubs failed: ${rosters.failed.length}`);

    const games = await syncGames(db, api, config.seasonCode);
    problems.push(...games.invalid);
    console.log(`  games: ${games.total} (${games.played} played), invalid schedule rows: ${games.invalid.length}`);

    // Tip-off, scores and OT from the v2 games list. A failure here is reported; the stats still sync.
    try {
      const results = await syncGameResults(db, api, config.seasonCode);
      console.log(
        `  game results: ${results.updated} updated, ${results.locked} locked rows left alone, ` +
          `${results.unknown.length} not in the schedule yet`,
      );
    } catch (error) {
      problems.push({ item: 'game results (v2 games list)', message: describeError(error) });
    }

    const stats = await syncStats(db, api, config.seasonCode);
    problems.push(...stats.failed);
    console.log(
      `  stats: ${stats.stored} new games stored (${stats.rows} player rows), ` +
        `${stats.skipped.length} without stats yet, ${stats.failed.length} failed, ${stats.pending} were pending`,
    );

    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(`Done in ${seconds}s, ${http.requestCount} API requests.`);
  } finally {
    await db.$disconnect();
  }

  if (problems.length > 0) {
    console.error(`\n${problems.length} problem(s), retried on the next run:`);
    for (const problem of problems) console.error(`  - ${problem.item}: ${problem.message.split('\n')[0]}`);
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(`Sync stopped: ${describeError(error)}`);
  process.exitCode = 1;
});
