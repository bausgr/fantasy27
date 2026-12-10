// Read-only export of a data snapshot for the static design mockups in design/mockups/.
// Run: npx tsx design/scripts/export-mockup-data.ts [--season E2026]
// Only reads (findMany); writes design/mockups/data/snapshot.js as `window.F27 = {...}`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prisma } from '../../src/db.js';

const here = dirname(fileURLToPath(import.meta.url));
const outFile = resolve(here, '../mockups/data/snapshot.js');

const arg = process.argv.indexOf('--season');
const round1 = (n: number) => Math.round(n * 10) / 10;

async function main() {
  const season =
    (arg > -1 ? process.argv[arg + 1] : undefined) ??
    (await prisma.elgGame.findFirst({ orderBy: { seasonCode: 'desc' }, select: { seasonCode: true } }))?.seasonCode;
  if (!season) throw new Error('No games in the database.');

  const teams = await prisma.elgTeam.findMany({
    where: { rosters: { some: { seasonCode: season } } },
    select: { code: true, name: true, abbreviatedName: true, editorialName: true, tvCode: true, crestUrl: true, city: true },
    orderBy: { name: 'asc' },
  });

  const games = await prisma.elgGame.findMany({
    where: { seasonCode: season },
    orderBy: [{ gameday: 'asc' }, { date: 'asc' }, { startTime: 'asc' }],
    select: {
      gameCode: true, gameday: true, round: true, date: true, startTime: true, arenaName: true,
      homeCode: true, awayCode: true, played: true,
    },
  });

  const stats = await prisma.elgPlayerGameStat.findMany({
    where: { game: { seasonCode: season } },
    select: {
      gameCode: true, playerCode: true, teamCode: true, isHome: true, timePlayed: true, valuation: true,
      points: true, totalRebounds: true, assistances: true, steals: true, blocksFavour: true, turnovers: true,
      fieldGoalsMade3: true,
    },
  });

  // Scores = sum of points per side (same rule as the admin panel).
  const score = new Map<string, { home: number; away: number }>();
  for (const s of stats) {
    const g = score.get(s.gameCode) ?? { home: 0, away: 0 };
    if (s.isHome) g.home += s.points; else g.away += s.points;
    score.set(s.gameCode, g);
  }

  const rosters = await prisma.elgSeasonRoster.findMany({
    where: { seasonCode: season, type: 'J', active: true },
    select: {
      playerCode: true, teamCode: true, dorsal: true, position: true, positionName: true, headshotUrl: true,
      player: { select: { name: true, alias: true, jerseyName: true, countryCode: true, height: true, birthDate: true } },
    },
  });

  const coaches = await prisma.elgSeasonRoster.findMany({
    where: { seasonCode: season, type: 'E', active: true },
    select: { playerCode: true, teamCode: true, headshotUrl: true, player: { select: { name: true, alias: true } } },
  });

  const gameById = new Map(games.map((g) => [g.gameCode, g]));
  const byPlayer = new Map<string, typeof stats>();
  for (const s of stats) {
    if (s.timePlayed <= 0) continue;
    const list = byPlayer.get(s.playerCode) ?? [];
    list.push(s);
    byPlayer.set(s.playerCode, list);
  }

  const players = rosters.map((r) => {
    const lines = (byPlayer.get(r.playerCode) ?? [])
      .filter((s) => s.teamCode === r.teamCode)
      .sort((a, b) => (gameById.get(a.gameCode)?.gameday ?? 0) - (gameById.get(b.gameCode)?.gameday ?? 0));
    const n = lines.length;
    const avg = (k: 'valuation' | 'points' | 'totalRebounds' | 'assistances' | 'timePlayed') =>
      n ? lines.reduce((t, s) => t + s[k], 0) / n : 0;
    const pir = round1(avg('valuation'));
    // Mock fantasy price (credits), only for the mockups: 4.0 to 25.0 from average PIR.
    const price = round1(Math.min(25, Math.max(4, 4 + pir * 0.85)));
    return {
      code: r.playerCode,
      name: r.player.alias || r.player.name,
      jersey: r.player.jerseyName,
      team: r.teamCode,
      dorsal: r.dorsal,
      pos: r.position ?? 0,
      posName: r.positionName,
      country: r.player.countryCode,
      height: r.player.height,
      birth: r.player.birthDate?.toISOString().slice(0, 10) ?? null,
      img: r.headshotUrl,
      gp: n,
      pir, pts: round1(avg('points')), reb: round1(avg('totalRebounds')), ast: round1(avg('assistances')),
      min: round1(avg('timePlayed') / 60),
      price,
      log: lines.slice(-5).map((s) => {
        const g = gameById.get(s.gameCode)!;
        return {
          gd: g.gameday, opp: s.isHome ? g.awayCode : g.homeCode, home: s.isHome,
          min: Math.round(s.timePlayed / 60), pir: s.valuation, pts: s.points, reb: s.totalRebounds, ast: s.assistances,
        };
      }),
    };
  });

  const out = {
    season,
    generatedAt: new Date().toISOString(),
    note: 'Snapshot of public EuroLeague data from the fantasy27 database. Prices are mock values derived from average PIR.',
    teams: teams.map((t) => ({ code: t.code, name: t.editorialName || t.name, short: t.abbreviatedName, tv: t.tvCode, crest: t.crestUrl, city: t.city })),
    games: games.map((g) => ({
      code: g.gameCode, gd: g.gameday, round: g.round, date: g.date.toISOString().slice(0, 10), time: g.startTime,
      arena: g.arenaName, home: g.homeCode, away: g.awayCode, played: g.played,
      hs: g.played ? score.get(g.gameCode)?.home ?? null : null, as: g.played ? score.get(g.gameCode)?.away ?? null : null,
    })),
    players,
    coaches: coaches.map((c) => ({ code: c.playerCode, name: c.player.alias || c.player.name, team: c.teamCode, img: c.headshotUrl })),
  };

  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, `// Generated by design/scripts/export-mockup-data.ts\nwindow.F27 = ${JSON.stringify(out)};\n`);
  console.log(`season ${season}: ${out.teams.length} teams, ${out.games.length} games, ${players.length} players → ${outFile}`);
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
