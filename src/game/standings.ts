// Regular-season standings from the played games (pure, unit-tested in tests/standings.test.ts).
// Columns as on euroleague.net: GP, W, L, Win%, PTS+, PTS−, +/−, home and away W–L, overtime W–L, last 10, streak.
// Points: as on euroleague.net, PTS+, PTS− and every point difference leave out points scored in overtime (the
// result still counts as a win or loss). Checked against the official table after each of Rounds 1–17 of E2026.
// Ties: EuroLeague rules. Among the clubs level on wins: head-to-head wins in their games against each other, then
// head-to-head point difference, then overall point difference, then points scored. Head-to-head counts only once
// every pair of the tied clubs has played both its games (until then euroleague.net goes straight to the overall
// point difference). Whenever a step splits the group, each smaller group that is still level starts again from
// head-to-head among its own clubs.
import type { StandingsRow, WinLoss } from '../shared/stats.js';

export type { StandingsRow, WinLoss } from '../shared/stats.js';

/** Regular-season games between two clubs (home and away). */
export const GAMES_PER_PAIR = 2;

export interface StandingsGame {
  home: string;
  away: string;
  /** Final scores, overtime included. */
  homeScore: number | null;
  awayScore: number | null;
  overtimes: number;
  /** Points each side scored in overtime (0 without overtime). */
  homeOtPoints: number;
  awayOtPoints: number;
  played: boolean;
  /** Sort key for "last 10" and the streak (tip-off time, else the date). */
  when: number;
}

interface Result {
  club: string;
  opp: string;
  /** Final score: decides the win. */
  won: boolean;
  /** Regulation points (overtime left out): PTS+, PTS− and the point differences. */
  own: number;
  against: number;
  home: boolean;
  ot: boolean;
  when: number;
}

const won = (r: Result) => r.won;

/** Played games with a decisive score, as one result per club. */
function results(games: readonly StandingsGame[]): Result[] {
  const out: Result[] = [];
  for (const g of games) {
    if (!g.played || g.homeScore === null || g.awayScore === null || g.homeScore === g.awayScore) continue;
    const ot = g.overtimes > 0;
    const homeWon = g.homeScore > g.awayScore;
    const home = g.homeScore - g.homeOtPoints;
    const away = g.awayScore - g.awayOtPoints;
    out.push({ club: g.home, opp: g.away, won: homeWon, own: home, against: away, home: true, ot, when: g.when });
    out.push({ club: g.away, opp: g.home, won: !homeWon, own: away, against: home, home: false, ot, when: g.when });
  }
  return out;
}

function record(list: readonly Result[]): WinLoss {
  const w = list.filter(won).length;
  return { w, l: list.length - w };
}

/** Splits `clubs` (in order) into groups by `key`, highest key first. */
function splitBy(clubs: string[], key: (club: string) => number): string[][] {
  const values = new Map(clubs.map((c) => [c, key(c)]));
  const distinct = [...new Set(values.values())].sort((a, b) => b - a);
  return distinct.map((v) => clubs.filter((c) => values.get(c) === v));
}

/** Orders a group of clubs level on wins (see the file header). */
function breakTie(group: string[], byClub: Map<string, Result[]>): string[] {
  if (group.length < 2) return group;
  const inGroup = new Set(group);
  const h2h = (club: string) => (byClub.get(club) ?? []).filter((r) => inGroup.has(r.opp));
  const total = (club: string) => byClub.get(club) ?? [];
  // Head-to-head only once every pair in the group has played all its games against each other.
  const h2hComplete = group.every((c) => group.every((d) => c === d || h2h(c).filter((r) => r.opp === d).length >= GAMES_PER_PAIR));
  const steps: ((club: string) => number)[] = [
    ...(h2hComplete
      ? [(c: string) => h2h(c).filter(won).length, (c: string) => h2h(c).reduce((s, r) => s + r.own - r.against, 0)]
      : []),
    (c) => total(c).reduce((s, r) => s + r.own - r.against, 0),
    (c) => total(c).reduce((s, r) => s + r.own, 0),
  ];
  for (const step of steps) {
    const parts = splitBy(group, step);
    // Each smaller group that is still level starts again from head-to-head among its own clubs.
    if (parts.length > 1) return parts.flatMap((part) => breakTie(part, byClub));
  }
  return [...group].sort();
}

/** The table for `clubs` (every club gets a row, also before its first game). */
export function computeStandings(clubs: readonly string[], games: readonly StandingsGame[]): StandingsRow[] {
  const byClub = new Map<string, Result[]>(clubs.map((c) => [c, []]));
  for (const r of results(games)) byClub.get(r.club)?.push(r);
  for (const list of byClub.values()) list.sort((a, b) => a.when - b.when);

  const wins = (c: string) => (byClub.get(c) ?? []).filter(won).length;
  const order = splitBy([...clubs].sort(), wins).flatMap((group) => breakTie(group, byClub));

  return order.map((club, i) => {
    const list = byClub.get(club) ?? [];
    const { w, l } = record(list);
    const pointsFor = list.reduce((s, r) => s + r.own, 0);
    const pointsAgainst = list.reduce((s, r) => s + r.against, 0);
    let streak = '';
    if (list.length > 0) {
      const last = won(list[list.length - 1]!);
      let n = 0;
      for (let k = list.length - 1; k >= 0 && won(list[k]!) === last; k--) n++;
      streak = `${last ? 'W' : 'L'}${n}`;
    }
    return {
      rank: i + 1,
      club,
      played: list.length,
      wins: w,
      losses: l,
      winPct: list.length > 0 ? Math.round((w / list.length) * 1000) / 10 : 0,
      pointsFor,
      pointsAgainst,
      diff: pointsFor - pointsAgainst,
      home: record(list.filter((r) => r.home)),
      away: record(list.filter((r) => !r.home)),
      overtime: record(list.filter((r) => r.ot)),
      last10: record(list.slice(-10)),
      streak,
    };
  });
}
