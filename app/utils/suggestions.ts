// Player suggestions (Stats centre, Suggestions tab): who to look at for a Round, and why in words. Pure functions over the
// season stats and the market. The estimate only orders the players and is never shown; a player without a true
// reason is left out. Unit-tested in app/tests/suggestions.test.ts.
import { L, round1, type StatsGame } from '@shared/stats';
import type { MarketPlayer } from '@shared/userteams';
import { allowedByPosition, type FieldPosition, type StatsIndex } from '~/utils/stats';

export interface Suggestion {
  player: MarketPlayer;
  /** His club's and the opponent's names. */
  club: string;
  opponent: string;
  home: boolean;
  /** Expected points (a head coach: expected winning margin). Orders the lists, never shown. */
  value: number;
  /** At most three, the strongest first. */
  reasons: string[];
}

export type ListKey = 'top' | 'value' | 'gems' | 'coaches';
export type SuggestionPosition = 'ALL' | MarketPlayer['position'];

const MIN_GAMES = 5;
const MAX_REASONS = 3;
const CLUB_LIMIT = 2;
/** A game's weight against the next newer one, and how many games the price counts for while he has played few. */
const DECAY = 0.97;
const PRICE_GAMES = 5;
/** Points per credit that keep a price where it is (f27_price_change). */
const BREAK_EVEN = 1.1;
const OPPONENT_SHARE = 0.6;
const OPPONENT_MAX = 0.15;
/** Points a club is worth more at home than away, for the head coaches. */
const HOME_MARGIN = 3.5;
/** "Good players" of the Best value list, and of Hidden gems (how many of the best are looked at). */
const VALUE_MIN = 10;
const GEMS_FROM = { all: 60, position: 30 };
const POOL = { all: 10, position: 6, coaches: 6 };

/** Percent per status: AVAILABILITY_VALUE of src/game/rules.ts (a test keeps them equal). */
export const AVAILABILITY: Readonly<Record<string, number>> = { READY: 100, EXPECTED: 85, GAME_TIME: 65, QUESTIONABLE: 50, UNCERTAIN: 50, DOUBTFUL: 25, OUT: 0 };

const PLURAL: Record<FieldPosition, string> = { G: 'guards', F: 'forwards', C: 'centers' };
const FIELD: readonly FieldPosition[] = ['G', 'F', 'C'];
const WORDS = ['', '', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const words = (n: number) => WORDS[n] ?? String(n);
const mean = (list: readonly number[]) => (list.length ? list.reduce((sum, v) => sum + v, 0) / list.length : 0);

/** The Round to suggest for: the current one while its trades are open, else the next one with games to play. */
export function suggestionRound(ix: StatsIndex, status: string | null, current: number | null): number | null {
  if (current === null) return ix.nextRound;
  if (status === 'TRADES_OPEN') return current;
  const later = ix.data.games.filter((g) => !g.played && g.round > current).map((g) => g.round);
  return later.length ? Math.min(...later) : null;
}

interface Played {
  game: number;
  home: boolean;
  seconds: number;
  fpt: number;
}
interface Reason {
  weight: number;
  text: string;
}

const strongest = (reasons: Reason[]) =>
  [...reasons]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, MAX_REASONS)
    .map((r) => r.text);

/**
 * Everyone worth suggesting for a Round, the highest estimate first. `off`: codes of its games that won't be played in it
 * (postponed or cancelled): their players get an average, so no reason about an opponent holds.
 */
export function buildSuggestions(ix: StatsIndex, players: readonly MarketPlayer[], round: number, off: ReadonlySet<string> = new Set()): Suggestion[] {
  const { data } = ix;
  const upcoming = new Map<string, StatsGame>();
  for (const g of data.games) {
    if (g.round !== round || g.played || off.has(g.code)) continue;
    for (const club of [g.home, g.away]) if (!upcoming.has(club)) upcoming.set(club, g);
  }
  const name = (club: string) => ix.clubs.get(club)?.shortName ?? club;
  const fixture = (p: MarketPlayer) => {
    const g = upcoming.get(p.teamCode);
    if (!g) return null;
    const home = g.home === p.teamCode;
    return { home, opponent: home ? g.away : g.home };
  };

  // The played games of each club, oldest first (games are in date order).
  const clubGames = new Map<string, number[]>(data.clubs.map((c) => [c.code, []]));
  data.games.forEach((g, i) => {
    if (!g.played) return;
    clubGames.get(g.home)?.push(i);
    clubGames.get(g.away)?.push(i);
  });

  // ---- Players ----
  const indexOf = new Map(data.players.map((p, i) => [p.id, i]));
  const games = new Map<number, Played[]>();
  for (const i of ix.order) {
    const l = data.lines[i]!;
    const p = l[L.player]!;
    if (p < 0 || l[L.seconds]! <= 0) continue;
    const list = games.get(p) ?? [];
    list.push({ game: l[L.game]!, home: l[L.home] === 1, seconds: l[L.seconds]!, fpt: ix.fpt[i]! });
    games.set(p, list);
  }
  const gamesOf = (p: MarketPlayer) => games.get(indexOf.get(p.id) ?? -1) ?? [];
  const average = (p: MarketPlayer) => mean(gamesOf(p).map((g) => g.fpt));

  const allowed = allowedByPosition(ix);
  const all = [...games.values()].flat();
  const homeMean = mean(all.filter((g) => g.home).map((g) => g.fpt));
  const awayMean = mean(all.filter((g) => !g.home).map((g) => g.fpt));
  const bothMean = (homeMean + awayMean) / 2;
  const side = (home: boolean) => (bothMean > 0 && homeMean > 0 && awayMean > 0 ? (home ? homeMean : awayMean) / bothMean : 1);

  const perPosition = new Map(
    FIELD.map((pos) => {
      const own = players.filter((p) => p.position === pos);
      return [
        pos,
        {
          mean: mean(own.flatMap((p) => gamesOf(p).map((g) => g.fpt))),
          league: mean([...allowed.values()].map((a) => a[pos])),
          softest: [...allowed].sort((a, b) => b[1][pos] - a[1][pos]).slice(0, 4).map(([club]) => club),
          best: new Set(
            own
              .filter((p) => gamesOf(p).length >= MIN_GAMES)
              .sort((a, b) => average(b) - average(a))
              .slice(0, 10)
              .map((p) => p.id),
          ),
        },
      ];
    }),
  );

  function estimate(p: MarketPlayer, pos: FieldPosition, past: Played[], home: boolean, opponent: string): number {
    const at = perPosition.get(pos)!;
    let weights = 0;
    let sum = 0;
    [...past].reverse().forEach((g, i) => {
      weights += DECAY ** i;
      sum += DECAY ** i * g.fpt;
    });
    const initial = data.players[indexOf.get(p.id)!]?.initialValue;
    const form = (sum + PRICE_GAMES * (initial ? BREAK_EVEN * initial : at.mean)) / (weights + PRICE_GAMES);
    const allows = allowed.get(opponent)?.[pos] ?? at.league;
    const softer = at.league > 0 ? OPPONENT_SHARE * (allows / at.league - 1) : 0;
    return form * (1 + Math.max(-OPPONENT_MAX, Math.min(OPPONENT_MAX, softer))) * side(home) * ((AVAILABILITY[p.availabilityStatus] ?? 100) / 100);
  }

  function playerReasons(p: MarketPlayer, pos: FieldPosition, past: Played[], home: boolean, opponent: string): Reason[] {
    const at = perPosition.get(pos)!;
    const out: Reason[] = [];
    const fpt = past.map((g) => g.fpt);
    const season = mean(fpt);
    const last5 = mean(fpt.slice(-5));
    if (season > 0 && last5 >= season * 1.2 && last5 - season >= 2) out.push({ weight: last5 / season - 1, text: 'In great form: his last five games are well above his season' });

    const soft = at.softest.indexOf(opponent);
    if (soft >= 0) out.push({ weight: 0.38 - 0.03 * soft, text: `${name(opponent)} are among the easiest opponents for ${PLURAL[pos]}` });

    const minutes = mean(past.map((g) => g.seconds));
    const last3 = mean(past.slice(-3).map((g) => g.seconds));
    if (last3 >= minutes * 1.15) out.push({ weight: Math.min(0.36, last3 / minutes - 1), text: 'Playing more minutes than earlier in the season' });

    const atHome = past.filter((g) => g.home).map((g) => g.fpt);
    const away = past.filter((g) => !g.home).map((g) => g.fpt);
    if (home && atHome.length >= 4 && away.length >= 4 && mean(atHome) > 0 && mean(atHome) >= mean(away) * 1.2) out.push({ weight: 0.2, text: 'Plays at home, where he is clearly better' });

    // Rounded: 1.1 × 10 is a little above 11 in floating point, and a score of 11.0 is worth it.
    const worth = p.price === null ? 0 : fpt.slice(-5).filter((v) => v >= round1(BREAK_EVEN * p.price!)).length;
    if (worth >= 4) out.push({ weight: 0.22, text: `Worth his price in ${worth === 5 ? 'each' : 'four'} of his last five games` });

    if (at.best.has(p.id)) out.push({ weight: 0.25, text: `One of the best ${PLURAL[pos]} this season` });
    return out;
  }

  // ---- Head coaches ----
  const margins = new Map([...clubGames].map(([club, list]) => [club, list.map((i) => margin(data.games[i]!, club))]));
  const wins = (club: string) => (margins.get(club) ?? []).filter((m) => m > 0).length;
  const records = [...clubGames.keys()].sort((a, b) => wins(b) - wins(a));

  function coachReasons(club: string, home: boolean, opponent: string): Reason[] {
    const out: Reason[] = [];
    const won = streak(margins.get(club) ?? [], 1);
    const lost = streak(margins.get(opponent) ?? [], -1);
    if (won >= 3) out.push({ weight: 0.3 + won / 50, text: `His team have won their last ${words(won)} games` });
    if (lost >= 3) out.push({ weight: 0.3 + lost / 50, text: `${name(opponent)} have lost their last ${words(lost)} games` });
    if (wins(club) - wins(opponent) >= 5) out.push({ weight: 0.35, text: `His team have won far more games than ${name(opponent)}` });
    if (records.indexOf(club) < 4) out.push({ weight: 0.25, text: 'One of the best records in the league' });
    const atHome = (clubGames.get(club) ?? []).map((i) => data.games[i]!).filter((g) => g.home === club);
    if (home && atHome.length && atHome.filter((g) => margin(g, club) > 0).length / atHome.length >= 0.7) out.push({ weight: 0.28, text: 'Plays at home, where his team have won most of their games' });
    return out;
  }

  const out: Suggestion[] = [];
  for (const p of players) {
    const next = p.active ? fixture(p) : null;
    if (!next) continue;
    const { home, opponent } = next;
    let value: number;
    let reasons: Reason[];
    if (p.position === 'HC') {
      if ((margins.get(p.teamCode) ?? []).length < MIN_GAMES) continue;
      value = mean(margins.get(p.teamCode)!) - mean(margins.get(opponent) ?? []) + (home ? HOME_MARGIN : -HOME_MARGIN);
      reasons = coachReasons(p.teamCode, home, opponent);
    } else {
      const past = gamesOf(p);
      const recent = (clubGames.get(p.teamCode) ?? []).slice(-2);
      // Too few games, out, or not in his club's last two games: nothing to go by.
      if (past.length < MIN_GAMES || AVAILABILITY[p.availabilityStatus] === 0 || !past.some((g) => recent.includes(g.game))) continue;
      value = estimate(p, p.position, past, home, opponent);
      reasons = playerReasons(p, p.position, past, home, opponent);
    }
    if (reasons.length) out.push({ player: p, club: name(p.teamCode), opponent: name(opponent), home, value, reasons: strongest(reasons) });
  }
  return out.sort((a, b) => b.value - a.value || a.player.id - b.player.id);
}

/** A game's points for a club minus those against it. */
function margin(g: StatsGame, club: string): number {
  const diff = (g.homeScore ?? 0) - (g.awayScore ?? 0);
  return g.home === club ? diff : -diff;
}

/** How many of the newest games in a row were won (1) or lost (−1). */
function streak(margins: readonly number[], sign: 1 | -1): number {
  const broken = [...margins].reverse().findIndex((m) => Math.sign(m) !== sign);
  return broken < 0 ? margins.length : broken;
}

/** The best players of each list. A player is in one list only, and a list has at most two of a club. */
export function suggestionPools(list: readonly Suggestion[], position: SuggestionPosition): Record<ListKey, Suggestion[]> {
  const coaches = list.filter((s) => s.player.position === 'HC' && s.value > 0).slice(0, POOL.coaches);
  if (position === 'HC') return { top: [], value: [], gems: [], coaches };

  const everyone = position === 'ALL';
  const field = list.filter((s) => s.player.position !== 'HC' && (everyone || s.player.position === position));
  const size = everyone ? POOL.all : POOL.position;
  const used = new Set<number>();
  const take = (sorted: readonly Suggestion[]) => {
    const perClub = new Map<string, number>();
    const pool: Suggestion[] = [];
    for (const s of sorted) {
      if (pool.length === size) break;
      const club = perClub.get(s.player.teamCode) ?? 0;
      if (used.has(s.player.id) || club === CLUB_LIMIT) continue;
      perClub.set(s.player.teamCode, club + 1);
      used.add(s.player.id);
      pool.push(s);
    }
    return pool;
  };
  const perCredit = (s: Suggestion) => (s.player.price ? s.value / s.player.price : 0);
  return {
    top: take(field),
    value: take(field.filter((s) => s.value >= VALUE_MIN).sort((a, b) => perCredit(b) - perCredit(a))),
    gems: take(field.slice(0, everyone ? GEMS_FROM.all : GEMS_FROM.position).sort((a, b) => a.player.pickedPct - b.player.pickedPct || b.value - a.value)),
    coaches: everyone ? coaches : [],
  };
}

/**
 * `count` of a pool, the better ones more often, in the pool's order. The same seed (user, Round, list) always draws the
 * same ones, so a player keeps his selection all Round and others get another.
 */
export function drawSuggestions<T>(pool: readonly T[], count: number, seed: string): T[] {
  // FNV-1a of the seed, then mulberry32.
  let state = 2166136261;
  for (const ch of seed) state = Math.imul(state ^ ch.charCodeAt(0), 16777619);
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const left = pool.map((item, i) => ({ item, weight: pool.length - i }));
  const drawn = new Set<T>();
  while (drawn.size < count && left.length) {
    let at = random() * left.reduce((sum, x) => sum + x.weight, 0);
    const found = left.findIndex((x) => (at -= x.weight) < 0);
    drawn.add(left.splice(Math.max(0, found), 1)[0]!.item);
  }
  return pool.filter((item) => drawn.has(item));
}
