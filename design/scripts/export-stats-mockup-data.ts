// Read-only export for the Phase 7 mockups (Stats, Teams tab, Schedule, Lineups, Standings). Its shape is the
// prototype of the season stats payload (GET /api/public/stats/season): players and games once, then one compact
// array per player per game. Run: npx tsx design/scripts/export-stats-mockup-data.ts
// Only reads; writes design/mockups/data/stats.js as `window.F27S = {...}`.
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prisma } from '../../src/db.js';
import { playerSelect, toPlayerView } from '../../src/userteams/state.js';

const here = dirname(fileURLToPath(import.meta.url));
const outFile = resolve(here, '../mockups/data/stats.js');

/** Order of the numbers in each line (the payload documents the same list). */
const LINE = ['g', 'p', 'h', 'sec', 'pts', 'fgm2', 'fga2', 'fgm3', 'fga3', 'ftm', 'fta', 'oreb', 'dreb', 'ast', 'stl', 'to', 'blk', 'blka', 'fc', 'fr', 'pm', 'pir', 'fpt'];

async function main() {
  const settings = await prisma.gameSettings.findFirstOrThrow({ select: { seasonCode: true } });
  const season = settings.seasonCode;

  const [teams, games, turnGames, rounds, gamePlayers, stats, coaches] = await Promise.all([
    prisma.elgTeam.findMany({
      where: { rosters: { some: { seasonCode: season } } },
      select: { code: true, name: true, abbreviatedName: true, tvCode: true, crestUrl: true },
      orderBy: { name: 'asc' },
    }),
    prisma.elgGame.findMany({
      where: { seasonCode: season },
      orderBy: [{ gameday: 'asc' }, { tipOffAt: 'asc' }],
      select: { gameCode: true, gameday: true, round: true, homeCode: true, awayCode: true, homeScore: true, awayScore: true, overtimes: true, played: true, tipOffAt: true, confirmedTime: true },
    }),
    prisma.turnGame.findMany({ select: { gameCode: true, turn: { select: { number: true } } } }),
    prisma.round.findMany({
      where: { seasonCode: season },
      orderBy: { number: 'asc' },
      select: { number: true, name: true, phase: true, turns: { orderBy: { number: 'asc' }, select: { number: true, gameDate: true, lockAt: true } } },
    }),
    prisma.player.findMany({ where: { seasonCode: season }, select: { ...playerSelect(season), initialValue: true } }),
    prisma.elgPlayerGameStat.findMany({ where: { game: { seasonCode: season, played: true } } }),
    prisma.elgSeasonRoster.findMany({ where: { seasonCode: season, type: 'E', active: true }, select: { playerCode: true, teamCode: true } }),
  ]);

  const turnOf = new Map(turnGames.map((t) => [t.gameCode, t.turn.number]));
  const gameIdx = new Map(games.map((g, i) => [g.gameCode, i]));

  const players = gamePlayers.map((row) => {
    const v = toPlayerView(row);
    return {
      id: v.id, code: v.code, surname: v.surname, first: v.firstName, pos: v.position, team: v.teamCode,
      price: v.price, iv: row.initialValue === null ? null : Number(row.initialValue),
      // EFC "PLUS": the season change so far (price − initial value), not the last Round's change.
      plus: v.price !== null && row.initialValue !== null ? Math.round((v.price - Number(row.initialValue)) * 10) / 10 : null,
      av: v.availabilityStatus, active: v.active, img: v.headshotUrl,
    };
  });
  const pIdx = new Map(players.map((p, i) => [p.code, i]));
  // Lines of players who are not game players still count for the club totals: they get a bare entry.
  for (const s of stats) {
    if (!pIdx.has(s.playerCode)) {
      pIdx.set(s.playerCode, players.length);
      players.push({ id: 0, code: s.playerCode, surname: s.playerCode, first: '', pos: null as unknown as 'G', team: s.teamCode, price: null, iv: null, plus: null, av: 'READY', active: false, img: null });
    }
  }

  const lines = stats.map((s) => {
    const g = games[gameIdx.get(s.gameCode)!];
    const pir = s.points + s.totalRebounds + s.assistances + s.steals + s.blocksFavour + s.foulsReceived
      - s.turnovers - s.blocksAgainst - s.foulsCommited
      - (s.fieldGoalsAttempted2 - s.fieldGoalsMade2) - (s.fieldGoalsAttempted3 - s.fieldGoalsMade3) - (s.freeThrowsAttempted - s.freeThrowsMade);
    const won = g.homeScore !== null && g.awayScore !== null && (s.isHome ? g.homeScore > g.awayScore : g.awayScore > g.homeScore);
    const raw = pir + (won ? 0.1 * Math.abs(pir) : 0);
    const fpt = Math.sign(raw) * Math.round(Math.abs(raw) * 10) / 10;
    return [gameIdx.get(s.gameCode)!, pIdx.get(s.playerCode)!, s.isHome ? 1 : 0, s.timePlayed, s.points, s.fieldGoalsMade2, s.fieldGoalsAttempted2,
      s.fieldGoalsMade3, s.fieldGoalsAttempted3, s.freeThrowsMade, s.freeThrowsAttempted, s.offensiveRebounds, s.defensiveRebounds,
      s.assistances, s.steals, s.turnovers, s.blocksFavour, s.blocksAgainst, s.foulsCommited, s.foulsReceived, s.plusMinus, pir, fpt];
  });

  const coachBand = (own: number, opp: number, ot: number) => {
    if (own === opp) return 0;
    const m = Math.abs(own - opp);
    if (own > opp) return ot > 0 || m <= 10 ? 10 : m <= 20 ? 20 : 25;
    return ot > 0 || m <= 10 ? -5 : m <= 20 ? -10 : -20;
  };
  const coachLines: number[][] = [];
  for (const c of coaches) {
    const p = pIdx.get(c.playerCode);
    if (p === undefined) continue;
    games.forEach((g, gi) => {
      if (!g.played || g.homeScore === null || g.awayScore === null) return;
      if (g.homeCode === c.teamCode) coachLines.push([gi, p, coachBand(g.homeScore, g.awayScore, g.overtimes)]);
      if (g.awayCode === c.teamCode) coachLines.push([gi, p, coachBand(g.awayScore, g.homeScore, g.overtimes)]);
    });
  }

  const payload = {
    season,
    generatedAt: new Date().toISOString(),
    note: 'Local database export for the Phase 7 mockups; prototype of the season stats payload.',
    line: LINE,
    teams: teams.map((t) => ({ code: t.code, name: t.name, short: t.abbreviatedName, tv: t.tvCode, crest: t.crestUrl })),
    rounds: rounds.map((r) => ({ n: r.number, name: r.name, phase: r.phase, turns: r.turns.map((t) => ({ n: t.number, date: t.gameDate.toISOString().slice(0, 10) })) })),
    games: games.map((g) => [g.gameCode, g.gameday, turnOf.get(g.gameCode) ?? 1, g.homeCode, g.awayCode, g.homeScore, g.awayScore, g.overtimes, g.played ? 1 : 0, g.tipOffAt?.toISOString() ?? null, g.confirmedTime ? 1 : 0]),
    players,
    lines,
    coachLines,
  };
  const json = JSON.stringify(payload);
  writeFileSync(outFile, `// Generated by design/scripts/export-stats-mockup-data.ts\nwindow.F27S = ${json};\n`);
  console.log(`${lines.length} lines, ${coachLines.length} coach lines, ${players.length} players: ${(json.length / 1024).toFixed(0)} KB, ${(gzipSync(json).length / 1024).toFixed(0)} KB gzipped -> ${outFile}`);
}

main().finally(() => prisma.$disconnect());
