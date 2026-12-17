/**
 * Aligns game player positions with the official EuroLeague Fantasy Challenge site.
 *
 *   npx tsx scripts/align-positions.ts                 dry run: lists what would change, writes nothing
 *   npx tsx scripts/align-positions.ts --apply         writes position + locked = true (the build job keeps it)
 *   ... --season E2026 --file prisma/data/positions-E2026.csv
 *
 * The CSV is `player_code,position` (G, F or C). Nothing is written if any row is invalid, any player is
 * missing or a head coach, or a player sits in a userteam slot of another position.
 */
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { loadConfig } from '../src/config.js';
import { prisma } from '../src/db.js';

const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const fileArg = argv.find((a) => a.startsWith('--file='))?.slice('--file='.length);
const { seasonCode } = loadConfig(process.env, argv);
const file = fileArg ?? `prisma/data/positions-${seasonCode}.csv`;
const competition = 'E';

const rowSchema = z.object({
  playerCode: z.string().regex(/^[A-Z0-9]{1,20}$/, 'player_code'),
  position: z.enum(['G', 'F', 'C']),
});
type Row = z.infer<typeof rowSchema>;

function readRows(path: string): Row[] {
  const lines = readFileSync(path, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines[0] !== 'player_code,position') throw new Error(`${path}: the header must be "player_code,position"`);
  const rows: Row[] = [];
  const seen = new Set<string>();
  lines.slice(1).forEach((line, i) => {
    const [playerCode, position] = line.split(',').map((c) => c.trim());
    const parsed = rowSchema.safeParse({ playerCode, position });
    if (!parsed.success) throw new Error(`${path} line ${i + 2}: invalid row "${line}"`);
    if (seen.has(parsed.data.playerCode)) throw new Error(`${path} line ${i + 2}: ${parsed.data.playerCode} twice`);
    seen.add(parsed.data.playerCode);
    rows.push(parsed.data);
  });
  return rows;
}

async function main(): Promise<number> {
  const rows = readRows(file);
  const players = await prisma.player.findMany({
    where: { competition, seasonCode, playerCode: { in: rows.map((r) => r.playerCode) } },
    select: {
      id: true,
      playerCode: true,
      teamCode: true,
      position: true,
      locked: true,
      elgPlayer: { select: { name: true } },
      inTeams: { select: { userteamId: true, position: true } },
    },
  });
  const byCode = new Map(players.map((p) => [p.playerCode, p]));

  const problems: string[] = [];
  const changes: { id: number; line: string }[] = [];
  let unchanged = 0;
  for (const row of rows) {
    const p = byCode.get(row.playerCode);
    if (!p) {
      problems.push(`${row.playerCode}: no game player in ${seasonCode}`);
      continue;
    }
    const who = `${row.playerCode} ${p.elgPlayer.name} (${p.teamCode})`;
    if (p.position === 'HC') {
      problems.push(`${who}: is a head coach`);
      continue;
    }
    const clash = p.inTeams.filter((s) => s.position !== row.position);
    if (clash.length > 0) {
      problems.push(`${who}: in ${clash.length} userteam slot(s) as ${p.position} (userteams ${clash.map((s) => s.userteamId).join(', ')})`);
      continue;
    }
    if (p.position === row.position && p.locked) {
      unchanged++;
      continue;
    }
    // Same position but unlocked: only the lock is written.
    const move = p.position === row.position ? `${p.position} (unchanged)` : `${p.position} -> ${row.position}`;
    changes.push({ id: p.id, line: `${who}: ${move}${p.locked ? '' : ', lock'}` });
  }

  console.log(`${file}: ${rows.length} rows, season ${seasonCode}`);
  if (problems.length > 0) {
    console.log(`\nNothing written. ${problems.length} problem(s):`);
    for (const line of problems) console.log(`  ${line}`);
    return 1;
  }
  for (const c of changes) console.log(`  ${c.line}`);
  console.log(`\n${changes.length} to write, ${unchanged} already aligned and locked.`);
  if (!apply) {
    console.log('Dry run: nothing written. Pass --apply to write.');
    return 0;
  }

  const positionOf = new Map(rows.map((r) => [r.playerCode, r.position]));
  await prisma.$transaction(
    players
      .filter((p) => changes.some((c) => c.id === p.id))
      .map((p) =>
        prisma.player.update({ where: { id: p.id }, data: { position: positionOf.get(p.playerCode)!, locked: true } }),
      ),
  );
  console.log(`Written: ${changes.length} game players.`);
  return 0;
}

main()
  .then(async (code) => {
    await prisma.$disconnect();
    process.exitCode = code;
  })
  .catch(async (err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    await prisma.$disconnect();
    process.exitCode = 1;
  });
