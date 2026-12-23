// npm run sim [-- --seed 27] [-- --no-sync] [-- --manual "Team name"] [-- --restore-times]: the season simulation from the command line, as a
// "Season simulation" job (so the ticker of a running dev server waits for it). Local databases only. See
// src/sim/run.ts and the f27-season-sim skill.
import { prisma as db } from './db.js';
import { clearEngineCaches } from './engine/sql.js';
import { engineApi } from './engine/ticker.js';
import { DEFAULT_COMPETITION } from './game/rules.js';
import { readJob, startJob } from './jobs/runner.js';
import { DEFAULT_SEED, simulationAllowedHere, simulationJob, type SimReport } from './sim/run.js';
import { clearDeadSimulation } from './sim/liveness.js';
import { findTeamsByName } from './sim/managers.js';
import { restoreOriginalState } from './sim/world.js';

function parseArgs(argv: string[]): { seed: number; sync: boolean; restoreOnly: boolean; manual: string[] } {
  const at = argv.indexOf('--seed');
  const seed = at >= 0 ? Number(argv[at + 1]) : DEFAULT_SEED;
  if (!Number.isInteger(seed) || seed < 0) throw new Error('--seed takes a whole number (0 or more).');
  // --manual "Name" (repeatable): a team its owner plays.
  const manual: string[] = [];
  argv.forEach((arg, i) => {
    if (arg !== '--manual') return;
    const name = argv[i + 1]?.trim();
    if (!name || name.startsWith('--')) throw new Error('--manual takes a team name, for example --manual "Bausada1".');
    manual.push(name);
  });
  return { manual, seed, sync: !argv.includes('--no-sync'), restoreOnly: argv.includes('--restore-times') };
}

function printReport(report: SimReport): void {
  console.log('\nRound  Turns  Saved  Trades  Swaps  Refused moves  Refused saves  Over club limit  Checks  Top 3');
  for (const r of report.rounds) {
    const cells = [r.round, r.turns, r.teamsSaved, r.trades, r.swaps, r.refusedMoves, r.refusedSaves, r.overClubLimit].map((v, i) =>
      String(v).padStart([5, 5, 5, 6, 5, 13, 13, 15][i]!),
    );
    console.log(`${cells.join('  ')}  ${r.checks}  ${r.leader ?? '-'}`);
  }
  console.log(`\nEnded at Round ${report.endedAt.round} Turn ${report.endedAt.turn}, ${report.endedAt.status}. Seed ${report.seed}.`);
  if (report.departedAdded.length > 0) console.log(`Departed players added (inactive): ${report.departedAdded.join(', ')}`);
  if (report.unpriced.length > 0) console.log(`Without a price (enter them on the Missing prices page): ${report.unpriced.join('; ')}`);
  if (report.manual.length > 0) console.log(`Left to their owner: ${report.manual.join(', ')}`);
  console.log(`Managers: ${report.users.join(', ')}`);
  console.log(`Sim users' password: in ${report.passwordFile}`);
  if (report.warnings.length > 0) {
    console.log('\nWarnings:');
    for (const w of report.warnings) console.log(`  - ${w}`);
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const guard = simulationAllowedHere();
  if (!guard.ok) throw new Error(guard.reason);
  try {
    // A run that died without a word (killed, or the server restarted under a panel run) no longer blocks.
    await clearDeadSimulation(db);
    if (args.restoreOnly) {
      const live = await db.job.findFirst({ where: { type: 'season-sim', status: 'RUNNING' }, select: { id: true } });
      if (live) throw new Error('A season simulation is running (it reported within the last 5 minutes). Let it finish or stop it first.');
      const settings = await db.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION }, select: { seasonCode: true } });
      if (!settings) throw new Error('There are no game settings yet.');
      const restored = await restoreOriginalState(db, settings.seasonCode);
      await clearEngineCaches();
      console.log(restored ? 'Original times, clubs and coaches restored.' : 'Nothing to restore: no simulation had stopped halfway.');
      return;
    }

    const manual = await findTeamsByName(db, args.manual);

    // Ctrl+C: the run stops at its next step and puts everything back; a second Ctrl+C quits at once.
    const stop = new AbortController();
    process.on('SIGINT', () => {
      if (stop.signal.aborted) process.exit(130);
      console.log('\nStopping after the current step and putting the original times back… (Ctrl+C again to quit at once)');
      stop.abort();
    });
    let task: Promise<void> | undefined;
    let report: SimReport | undefined;
    const job = await startJob(
      db,
      'season-sim',
      undefined,
      simulationJob(db, engineApi(), {
        seed: args.seed,
        sync: args.sync,
        manual,
        signal: stop.signal,
        onProgress: (progress, message) => {
          if (message) console.log(`[${String(progress).padStart(3)}%] ${message}`);
        },
        onReport: (r) => (report = r),
      }),
      { background: (t) => (task = t) },
    );
    await task;
    const done = await readJob(db, job.id);
    if (done?.status !== 'SUCCEEDED' || !report) throw new Error(done?.error ?? 'The simulation did not finish.');
    printReport(report);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(`Simulation stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
