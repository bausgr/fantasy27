// Pure helpers over the season stats payload (src/shared/stats.ts): everything the Stats, Schedule and Lineups pages
// show is aggregated here in the browser. Unit-tested in app/tests/phase7.test.ts.
import { L, lineFpt, lineWon, linePir, type SeasonStats, type StatsClub, type StatsGame, type StatsPlayer } from '@shared/stats';
import type { TeamPlayerView } from '@shared/userteams';

/** The payload with what every view needs computed once: FPT and result per line, lines in game order, Rounds. */
export interface StatsIndex {
  data: SeasonStats;
  /** FPT and PIR of each line (same order as `data.lines`). */
  fpt: number[];
  pir: number[];
  /** 1 won, 0 lost, -1 no result. */
  won: number[];
  /** Line indexes sorted by game (games are in date order), so "last 5" is the last 5 played. */
  order: number[];
  clubs: Map<string, StatsClub>;
  /** Rounds with at least one played game, ascending. */
  playedRounds: number[];
  /** The last Round with a played game (null before the first). */
  lastRound: number | null;
  /** The Round being played or next: the last played Round while it still has games to play, else the next one. */
  nextRound: number | null;
}

export function indexStats(data: SeasonStats): StatsIndex {
  const fpt: number[] = [];
  const pir: number[] = [];
  const won: number[] = [];
  data.lines.forEach((l) => {
    const g = data.games[l[L.game]!]!;
    fpt.push(lineFpt(l, g));
    pir.push(linePir(l));
    const w = lineWon(l, g);
    won.push(w === null ? -1 : w ? 1 : 0);
  });
  const order = data.lines.map((_, i) => i).sort((a, b) => data.lines[a]![L.game]! - data.lines[b]![L.game]! || a - b);
  const playedRounds = [...new Set(data.games.filter((g) => g.played).map((g) => g.round))].sort((a, b) => a - b);
  const lastRound = playedRounds.at(-1) ?? null;
  // A postponed game of an old Round doesn't hold the view back: only Rounds from the last played one count.
  const open = [...new Set(data.games.filter((g) => !g.played && (lastRound === null || g.round >= lastRound)).map((g) => g.round))].sort((a, b) => a - b);
  return {
    data,
    fpt,
    pir,
    won,
    order,
    clubs: new Map(data.clubs.map((c) => [c.code, c])),
    playedRounds,
    lastRound,
    nextRound: open[0] ?? null,
  };
}

// ---------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------

export const COACH_BANDS = ['W 1-10', 'W 11-20', 'W 21+', 'W OT', 'L 1-10', 'L 11-20', 'L 21+', 'L OT'] as const;
export type CoachBand = (typeof COACH_BANDS)[number];

/** The official result band of a head coach's points (10 is a win by 1–10 or in overtime, −5 a loss the same way). */
export function coachBand(points: number, overtimes: number): CoachBand | null {
  if (points > 0) return overtimes > 0 ? 'W OT' : points === 10 ? 'W 1-10' : points === 20 ? 'W 11-20' : 'W 21+';
  if (points < 0) return overtimes > 0 ? 'L OT' : points === -5 ? 'L 1-10' : points === -10 ? 'L 11-20' : 'L 21+';
  return null;
}

export interface PlayerTotals {
  gp: number;
  seconds: number;
  pts: number;
  reb: number;
  ast: number;
  stl: number;
  to: number;
  blk: number;
  blka: number;
  fd: number;
  fc: number;
  /** Missed field goals and free throws (the PIR minuses the official site shows). */
  fgx: number;
  ftx: number;
  pir: number;
  fpt: number;
  /** FPT of each game, oldest first. */
  log: number[];
  wins: number[];
  losses: number[];
  bands: Partial<Record<CoachBand, number>>;
}

const emptyTotals = (): PlayerTotals => ({
  gp: 0, seconds: 0, pts: 0, reb: 0, ast: 0, stl: 0, to: 0, blk: 0, blka: 0, fd: 0, fc: 0, fgx: 0, ftx: 0, pir: 0, fpt: 0,
  log: [], wins: [], losses: [], bands: {},
});

/** Totals per player index for Rounds `from`–`to`. A line without minutes is a game he didn't play (not counted). */
export function playerTotals(ix: StatsIndex, from: number, to: number): Map<number, PlayerTotals> {
  const { data } = ix;
  const acc = new Map<number, PlayerTotals>();
  const get = (p: number) => {
    let a = acc.get(p);
    if (!a) acc.set(p, (a = emptyTotals()));
    return a;
  };
  for (const i of ix.order) {
    const l = data.lines[i]!;
    const p = l[L.player]!;
    const g = data.games[l[L.game]!]!;
    if (p < 0 || g.round < from || g.round > to || l[L.seconds]! <= 0) continue;
    const a = get(p);
    a.gp++;
    a.seconds += l[L.seconds]!;
    a.pts += l[L.pts]!;
    a.reb += l[L.oreb]! + l[L.dreb]!;
    a.ast += l[L.ast]!;
    a.stl += l[L.stl]!;
    a.to += l[L.to]!;
    a.blk += l[L.blk]!;
    a.blka += l[L.blka]!;
    a.fd += l[L.fr]!;
    a.fc += l[L.fc]!;
    a.fgx += l[L.fga2]! - l[L.fgm2]! + (l[L.fga3]! - l[L.fgm3]!);
    a.ftx += l[L.fta]! - l[L.ftm]!;
    a.pir += ix.pir[i]!;
    a.fpt += ix.fpt[i]!;
    a.log.push(ix.fpt[i]!);
    if (ix.won[i] === 1) a.wins.push(ix.fpt[i]!);
    else if (ix.won[i] === 0) a.losses.push(ix.fpt[i]!);
  }
  const coachLines = [...data.coachLines].sort((a, b) => a[0] - b[0]);
  for (const [gi, p, points] of coachLines) {
    const g = data.games[gi]!;
    if (g.round < from || g.round > to) continue;
    const a = get(p);
    a.gp++;
    a.fpt += points;
    a.log.push(points);
    (points > 0 ? a.wins : a.losses).push(points);
    const band = coachBand(points, g.overtimes);
    if (band) a.bands[band] = (a.bands[band] ?? 0) + 1;
  }
  return acc;
}

/** Season FPT average per player index (all played Rounds). */
export function seasonAverages(ix: StatsIndex): Map<number, number> {
  const out = new Map<number, number>();
  for (const [p, a] of playerTotals(ix, 0, Number.MAX_SAFE_INTEGER)) if (a.gp) out.set(p, a.fpt / a.gp);
  return out;
}

export interface NextGame {
  opponent: string;
  home: boolean;
  round: number;
  turn: number | null;
}

/** Each club's first game still to play (games are in date order). */
export function nextGames(ix: StatsIndex): Map<string, NextGame> {
  const out = new Map<string, NextGame>();
  for (const g of ix.data.games) {
    if (g.played || (ix.nextRound !== null && g.round < ix.nextRound)) continue;
    if (!out.has(g.home)) out.set(g.home, { opponent: g.away, home: true, round: g.round, turn: g.turn });
    if (!out.has(g.away)) out.set(g.away, { opponent: g.home, home: false, round: g.round, turn: g.turn });
  }
  return out;
}

export type StatsMode = 'AVG' | 'TOT';
export const STAT_KEYS = ['pts', 'reb', 'ast', 'stl', 'to', 'blk', 'blka', 'fd', 'fc', 'fgx', 'ftx'] as const;
export type StatKey = (typeof STAT_KEYS)[number];

export interface PlayerRow extends Record<StatKey, number | null> {
  player: StatsPlayer;
  index: number;
  gp: number;
  /** Average or total FPT (null: no games in the range, average mode). */
  fpt: number | null;
  price: number | null;
  plus: number | null;
  /** Average FPT per credit. */
  vpc: number | null;
  /** Minutes (average or total). */
  min: number | null;
  /** FPT of the last 5 games in the range. */
  trend: number[];
  /** Average FPT in wins and in losses. */
  wfpt: number | null;
  lfpt: number | null;
  bands: Partial<Record<CoachBand, number>>;
  next: NextGame | null;
}

const mean = (list: number[]) => (list.length ? list.reduce((s, v) => s + v, 0) / list.length : null);

/** One row per priced game player (coaches too), stats for Rounds `from`–`to` as averages or totals. */
export function playerRows(ix: StatsIndex, from: number, to: number, mode: StatsMode): PlayerRow[] {
  const totals = playerTotals(ix, from, to);
  const next = nextGames(ix);
  const rows: PlayerRow[] = [];
  ix.data.players.forEach((p, index) => {
    if (p.price === null) return;
    const a = totals.get(index) ?? emptyTotals();
    const coach = p.position === 'HC';
    const per = (v: number) => (mode === 'AVG' ? (a.gp ? v / a.gp : null) : v);
    const avgFpt = a.gp ? a.fpt / a.gp : null;
    const stats = Object.fromEntries(STAT_KEYS.map((k) => [k, coach ? null : per(a[k])])) as Record<StatKey, number | null>;
    rows.push({
      ...stats,
      player: p,
      index,
      gp: a.gp,
      fpt: per(a.fpt),
      price: p.price,
      plus: p.plus,
      vpc: avgFpt === null || !p.price ? null : avgFpt / p.price,
      min: coach ? null : per(a.seconds / 60),
      trend: a.log.slice(-5),
      wfpt: mean(a.wins),
      lfpt: mean(a.losses),
      bands: a.bands,
      next: next.get(p.club) ?? null,
    });
  });
  return rows;
}

export interface StatsFilters {
  role: 'ALL' | 'G' | 'F' | 'C' | 'HC';
  club: string;
  availability: string;
  maxPrice: number;
  minGames: number;
  search: string;
  activeOnly: boolean;
}

export const DEFAULT_FILTERS: StatsFilters = { role: 'ALL', club: '', availability: '', maxPrice: 30, minGames: 0, search: '', activeOnly: true };

/** Lower case without accents, for the name search ("Dončić" matches "doncic"). */
export const searchKey = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

export function filterRows(rows: readonly PlayerRow[], f: StatsFilters): PlayerRow[] {
  const q = searchKey(f.search);
  return rows.filter(
    (r) =>
      (!f.activeOnly || r.player.active) &&
      (f.role === 'ALL' || r.player.position === f.role) &&
      (!f.club || r.player.club === f.club) &&
      (!f.availability || r.player.availabilityStatus === f.availability) &&
      (r.price ?? 0) <= f.maxPrice &&
      r.gp >= f.minGames &&
      (!q || searchKey(`${r.player.firstName} ${r.player.surname}`).includes(q) || searchKey(`${r.player.surname} ${r.player.firstName}`).includes(q)),
  );
}

export type SortKey = 'name' | 'pos' | 'club' | 'availability' | 'fpt' | 'price' | 'plus' | 'vpc' | 'gp' | 'min' | 'wfpt' | 'lfpt' | StatKey | `band:${CoachBand}`;

const AVAILABILITY_ORDER = ['READY', 'EXPECTED', 'GAME_TIME', 'QUESTIONABLE', 'UNCERTAIN', 'DOUBTFUL', 'OUT'];

function sortValue(r: PlayerRow, key: SortKey): number | string | null {
  if (key === 'name') return searchKey(`${r.player.surname} ${r.player.firstName}`);
  if (key === 'pos') return r.player.position;
  if (key === 'club') return r.player.club;
  if (key === 'availability') return AVAILABILITY_ORDER.indexOf(r.player.availabilityStatus);
  if (key.startsWith('band:')) return r.bands[key.slice(5) as CoachBand] ?? 0;
  return r[key as Exclude<SortKey, 'name' | 'pos' | 'club' | 'availability' | `band:${CoachBand}`>];
}

/** Sorted copy; empty values last in either direction, ties by FPT. */
export function sortRows(rows: readonly PlayerRow[], key: SortKey, dir: 1 | -1): PlayerRow[] {
  return [...rows].sort((a, b) => {
    const x = sortValue(a, key);
    const y = sortValue(b, key);
    if (x === null && y !== null) return 1;
    if (y === null && x !== null) return -1;
    const c = x === null || y === null || x === y ? 0 : (x > y ? 1 : -1) * dir;
    return c || (b.fpt ?? -1e9) - (a.fpt ?? -1e9) || a.index - b.index;
  });
}

// ---------------------------------------------------------------------------
// Clubs (Teams tab, Difficulty)
// ---------------------------------------------------------------------------

export interface TeamRating {
  club: string;
  games: number;
  ppg: number;
  oppg: number;
  rpg: number;
  orpg: number;
  fg2: number;
  fg3: number;
  pace: number;
  ortg: number;
  drtg: number;
  ast100: number;
  to100: number;
}

const SIDE_FIELDS = ['fgm2', 'fga2', 'fgm3', 'fga3', 'fta', 'oreb', 'dreb', 'ast', 'to'] as const;
type Side = Record<(typeof SIDE_FIELDS)[number], number>;
const emptySide = (): Side => ({ fgm2: 0, fga2: 0, fgm3: 0, fga3: 0, fta: 0, oreb: 0, dreb: 0, ast: 0, to: 0 });

/** Possessions (Dean Oliver): FGA − offensive rebounds + turnovers + 0.44 × FTA. */
export const possessions = (s: Side) => s.fga2 + s.fga3 - s.oreb + s.to + 0.44 * s.fta;

/**
 * Club ratings for Rounds `from`–`to`, from the sums of the player lines (team rebounds aren't in them). Clubs
 * without a played game in the range are left out.
 */
export function teamRatings(ix: StatsIndex, from: number, to: number): TeamRating[] {
  const { data } = ix;
  const sides = new Map<string, Side>();
  for (const l of data.lines) {
    const g = data.games[l[L.game]!]!;
    if (!g.played || g.round < from || g.round > to) continue;
    const key = `${l[L.game]}:${l[L.home]}`;
    let s = sides.get(key);
    if (!s) sides.set(key, (s = emptySide()));
    for (const f of SIDE_FIELDS) s[f] += l[L[f]]!;
  }
  type Acc = Side & { n: number; pts: number; opp: number; oReb: number; poss: number; oPoss: number; pace: number };
  const acc = new Map<string, Acc>();
  data.games.forEach((g, gi) => {
    if (!g.played || g.round < from || g.round > to || g.homeScore === null || g.awayScore === null) return;
    const h = sides.get(`${gi}:1`);
    const a = sides.get(`${gi}:0`);
    if (!h || !a) return;
    for (const [club, me, them, pf, pa] of [
      [g.home, h, a, g.homeScore, g.awayScore],
      [g.away, a, h, g.awayScore, g.homeScore],
    ] as const) {
      let r = acc.get(club);
      if (!r) acc.set(club, (r = { ...emptySide(), n: 0, pts: 0, opp: 0, oReb: 0, poss: 0, oPoss: 0, pace: 0 }));
      r.n++;
      r.pts += pf;
      r.opp += pa;
      for (const f of SIDE_FIELDS) r[f] += me[f];
      r.oReb += them.oreb + them.dreb;
      r.poss += possessions(me);
      r.oPoss += possessions(them);
      r.pace += (possessions(me) * 40) / (40 + 5 * g.overtimes);
    }
  });
  const pct = (made: number, att: number) => (att ? (100 * made) / att : 0);
  const per100 = (v: number, poss: number) => (poss ? (100 * v) / poss : 0);
  return data.clubs
    .filter((c) => acc.has(c.code))
    .map((c) => {
      const r = acc.get(c.code)!;
      return {
        club: c.code,
        games: r.n,
        ppg: r.pts / r.n,
        oppg: r.opp / r.n,
        rpg: (r.oreb + r.dreb) / r.n,
        orpg: r.oReb / r.n,
        fg2: pct(r.fgm2, r.fga2),
        fg3: pct(r.fgm3, r.fga3),
        pace: r.pace / r.n,
        ortg: per100(r.pts, r.poss),
        drtg: per100(r.opp, r.oPoss),
        ast100: per100(r.ast, r.poss),
        to100: per100(r.to, r.poss),
      };
    });
}

export type FieldPosition = 'G' | 'F' | 'C';

/** FPT each club allows per game to guards, forwards and centers, over the played games of the season. */
export function allowedByPosition(ix: StatsIndex): Map<string, Record<FieldPosition, number>> {
  const { data } = ix;
  const sum = new Map(data.clubs.map((c) => [c.code, { G: 0, F: 0, C: 0 }]));
  const games = new Map(data.clubs.map((c) => [c.code, new Set<number>()]));
  data.lines.forEach((l, i) => {
    const gi = l[L.game]!;
    const g = data.games[gi]!;
    if (!g.played) return;
    const defending = l[L.home] === 1 ? g.away : g.home;
    games.get(defending)?.add(gi);
    const pos = data.players[l[L.player]!]?.position;
    const s = sum.get(defending);
    if (s && (pos === 'G' || pos === 'F' || pos === 'C')) s[pos] += ix.fpt[i]!;
  });
  return new Map(
    [...sum].map(([club, s]) => {
      const n = games.get(club)?.size || 1;
      return [club, { G: s.G / n, F: s.F / n, C: s.C / n }];
    }),
  );
}

export const DIFFICULTY_BANDS = ['Very hard', 'Hard', 'Average', 'Easy', 'Very easy'] as const;
export type DifficultyBand = (typeof DIFFICULTY_BANDS)[number];

export interface DifficultyCell {
  round: number;
  opponent: string;
  home: boolean;
  /** FPT the opponent allows per game to the position. */
  allowed: number;
  band: DifficultyBand;
}

export interface DifficultyRow {
  club: string;
  /** One per Round ahead (null: no game that Round). */
  cells: (DifficultyCell | null)[];
  /** Average of the cells: higher is an easier run. */
  run: number;
}

export interface Difficulty {
  rounds: number[];
  leagueAverage: number;
  /** Easiest run first. */
  rows: DifficultyRow[];
}

/**
 * The next `ahead` Rounds of every club, each game coloured by what its opponent allows to `pos`: five bands by the
 * opponent's place among all clubs (the fifth that allows least is Very hard).
 */
export function difficulty(ix: StatsIndex, pos: FieldPosition, ahead = 5): Difficulty {
  const allowed = allowedByPosition(ix);
  const { data } = ix;
  const rounds = [...new Set(data.games.filter((g) => !g.played && (ix.nextRound === null || g.round >= ix.nextRound)).map((g) => g.round))]
    .sort((a, b) => a - b)
    .slice(0, ahead);
  const values = [...allowed.values()].map((v) => v[pos]);
  const leagueAverage = values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0;
  const band = (v: number): DifficultyBand =>
    DIFFICULTY_BANDS[Math.min(4, Math.floor((values.filter((x) => x < v).length / Math.max(1, values.length)) * 5))]!;
  const rows = data.clubs.map((c) => {
    const cells = rounds.map((round): DifficultyCell | null => {
      const g = data.games.find((x) => x.round === round && !x.played && (x.home === c.code || x.away === c.code));
      if (!g) return null;
      const opponent = g.home === c.code ? g.away : g.home;
      const v = allowed.get(opponent)?.[pos] ?? 0;
      return { round, opponent, home: g.home === c.code, allowed: v, band: band(v) };
    });
    const got = cells.filter((x): x is DifficultyCell => x !== null);
    return { club: c.code, cells, run: got.length ? got.reduce((s, x) => s + x.allowed, 0) / got.length : 0 };
  });
  return { rounds, leagueAverage, rows: rows.sort((a, b) => b.run - a.run || a.club.localeCompare(b.club)) };
}

export interface KeyPlayer {
  player: StatsPlayer;
  /** That game's FPT (played) or the season average (upcoming). */
  fpt: number;
  played: boolean;
}

/** A side's 3 best: that game's top FPT once played, else the club's 3 best season averages (active, not coaches). */
export function keyPlayers(ix: StatsIndex, gameCode: string, club: string, averages: Map<number, number>, count = 3): KeyPlayer[] {
  const { data } = ix;
  const gi = data.games.findIndex((g) => g.code === gameCode);
  const g = data.games[gi];
  if (!g) return [];
  if (g.played) {
    const home = club === g.home ? 1 : 0;
    return data.lines
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => l[L.game] === gi && l[L.home] === home && l[L.player]! >= 0)
      .sort((a, b) => ix.fpt[b.i]! - ix.fpt[a.i]!)
      .slice(0, count)
      .map(({ l, i }) => ({ player: data.players[l[L.player]!]!, fpt: ix.fpt[i]!, played: true }));
  }
  return data.players
    .map((player, index) => ({ player, index }))
    .filter(({ player }) => player.club === club && player.active && player.position !== 'HC')
    .sort((a, b) => (averages.get(b.index) ?? 0) - (averages.get(a.index) ?? 0))
    .slice(0, count)
    .map(({ player, index }) => ({ player, fpt: averages.get(index) ?? 0, played: false }));
}

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------

/** One decimal, or "–" for no value. */
export const fixed = (v: number | null | undefined, digits = 1) => (v === null || v === undefined || Number.isNaN(v) ? '–' : v.toFixed(digits));

/** A payload player as the player card wants him. */
export function cardPlayer(p: StatsPlayer, club: StatsClub | undefined): TeamPlayerView {
  return {
    id: p.id,
    code: p.code,
    surname: p.surname,
    firstName: p.firstName,
    position: p.position,
    teamCode: p.club,
    teamTag: club?.tvCode || p.club,
    teamName: club?.name ?? p.club,
    crestUrl: club?.crestUrl ?? null,
    headshotUrl: p.headshotUrl,
    price: p.price,
    active: p.active,
    availabilityStatus: p.availabilityStatus,
    availability: p.availability,
  };
}

/** The club's short label: its TV code ("OLY"), else its code. */
export const clubTag = (clubs: Map<string, StatsClub>, code: string) => clubs.get(code)?.tvCode ?? code;

/** Games of a Round in Turn order, then by tip-off. */
export function roundGames(games: readonly StatsGame[], round: number): StatsGame[] {
  return games
    .filter((g) => g.round === round)
    .sort((a, b) => (a.turn ?? 99) - (b.turn ?? 99) || (a.tipOffAt ?? '9999').localeCompare(b.tipOffAt ?? '9999') || a.code.localeCompare(b.code));
}

/** Axis ticks at a round step (1, 2, 2.5 or 5 × a power of ten) covering `lo`–`hi`. */
export function niceTicks(lo: number, hi: number, count = 5): { ticks: number[]; step: number } {
  const span = hi - lo || Math.abs(hi) || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const ticks: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 1e-6; v += step) ticks.push(Number(v.toFixed(6)));
  if (ticks.at(-1)! < hi) ticks.push(Number((ticks.at(-1)! + step).toFixed(6)));
  return { ticks, step };
}

export interface ScatterLabel {
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
}

/**
 * Places a short text label next to each scatter dot without overlapping other labels or dots. Greedy: each label
 * takes the first spot around its dot that is free and inside the plot (right, left, above, below, the diagonals;
 * then the same eight a step farther out), else the spot with the least overlap. Dots are in SVG units; `chars` is
 * the label length. The text box is estimated for a 12 px font (8 units per character, 9 above and 3 below the
 * baseline).
 */
export function placeLabels(
  dots: { cx: number; cy: number; chars: number }[],
  plot: { left: number; right: number; top: number; bottom: number },
  gap = 9,
): ScatterLabel[] {
  type Box = { l: number; r: number; t: number; b: number };
  const area = (a: Box, c: Box) => Math.max(0, Math.min(a.r, c.r) - Math.max(a.l, c.l)) * Math.max(0, Math.min(a.b, c.b) - Math.max(a.t, c.t));
  const dotBoxes: Box[] = dots.map((d) => ({ l: d.cx - 6, r: d.cx + 6, t: d.cy - 6, b: d.cy + 6 }));
  const placed: Box[] = [];
  const ring = (cx: number, cy: number, g: number): [number, number, ScatterLabel['anchor']][] => [
    [cx + g, cy + 4, 'start'],
    [cx - g, cy + 4, 'end'],
    [cx, cy - g - 1, 'middle'],
    [cx, cy + g + 10, 'middle'],
    [cx + g - 3, cy - g + 1, 'start'],
    [cx + g - 3, cy + g + 7, 'start'],
    [cx - g + 3, cy - g + 1, 'end'],
    [cx - g + 3, cy + g + 7, 'end'],
  ];
  return dots.map((d, i) => {
    const w = d.chars * 8;
    const options: (ScatterLabel & { box: Box })[] = [...ring(d.cx, d.cy, gap), ...ring(d.cx, d.cy, gap * 2)].map(([x, y, anchor]) => {
      const left = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
      return { x, y, anchor, box: { l: left, r: left + w, t: y - 9, b: y + 3 } };
    });
    let best = options[0]!;
    let bestCost = Infinity;
    for (const o of options) {
      const outside = o.box.l < plot.left || o.box.r > plot.right || o.box.t < plot.top || o.box.b > plot.bottom ? 1e6 : 0;
      const cost = outside + placed.reduce((s, p) => s + area(o.box, p), 0) + dotBoxes.reduce((s, p, j) => s + (j === i ? 0 : area(o.box, p)), 0);
      if (cost < bestCost) {
        best = o;
        bestCost = cost;
        if (cost === 0) break;
      }
    }
    placed.push(best.box);
    return { x: best.x, y: best.y, anchor: best.anchor };
  });
}
