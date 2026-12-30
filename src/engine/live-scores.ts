// Player and team scores for one Turn, as the player app shows them.
//   Completed Turn: the final base scores (players_performance) and the stored team points.
//   Otherwise: live, from each game's latest snapshot (elg_live_games / elg_live_stats): PIR, the win bonus for
//   the side currently leading, the coach band from the current margin. From his game's tip-off a player without
//   minutes has 0; before it he has no score. No ranks (those change only at completion). Cached 60 s per Turn
//   (live:turn:{id}); cleared by every poll, lock and completion.
import { prisma } from '../db.js';
import { DEFAULT_COMPETITION } from '../game/rules.js';
import { baseScore, coachScore, lineupPoints, pirFromStats, round1, sideWon } from '../game/scoring.js';
import { cached } from '../lib/cache.js';

export const LIVE_TTL = 60;

export interface PlayerTurnScore {
  /** Base score (before captain and bench): 0 from tip-off. A player whose game hasn't tipped off has no entry. */
  base: number;
  dnp: boolean;
  /** PLAYED, POSTPONED or CANCELLED. */
  outcome: string;
  /** His game is on now: tipped off and not final yet (left out otherwise). */
  playing?: boolean;
}

export interface TurnScores {
  turnId: number;
  final: boolean;
  /** By game player id (JSON keys are strings). */
  players: Record<string, PlayerTurnScore>;
  /** The latest score of each game that has one, by game code (left out for a completed Turn). */
  games?: Record<string, { home: number; away: number }>;
}

interface LiveLine {
  game_code: string;
  player_code: string;
  is_home: boolean;
  time_played: number;
  points: number;
  total_rebounds: number;
  assistances: number;
  steals: number;
  blocks_favour: number;
  fouls_received: number;
  turnovers: number;
  blocks_against: number;
  fouls_commited: number;
  field_goals_made_2: number;
  field_goals_attempted_2: number;
  field_goals_made_3: number;
  field_goals_attempted_3: number;
  free_throws_made: number;
  free_throws_attempted: number;
}

interface LiveHead {
  game_code: string;
  home_score: number | null;
  away_score: number | null;
  overtimes: number;
}

/** The latest live snapshot of each of these games: its score and its players' lines (nothing for a game without one). */
export async function latestSnapshots(codes: string[]): Promise<{ heads: LiveHead[]; lines: LiveLine[] }> {
  const [heads, lines] = await Promise.all([
    prisma.$queryRaw<LiveHead[]>`
      SELECT DISTINCT ON (game_code) game_code, home_score, away_score, overtimes
        FROM elg_live_games WHERE game_code = ANY(${codes}::text[])
       ORDER BY game_code, fetched_at DESC`,
    // Each game's latest snapshot only (a player missing from it has no line yet).
    prisma.$queryRaw<LiveLine[]>`
      WITH latest AS (
        SELECT game_code, max(fetched_at) AS at FROM elg_live_stats WHERE game_code = ANY(${codes}::text[]) GROUP BY game_code
      )
      SELECT s.game_code, s.player_code, s.is_home, s.time_played, s.points, s.total_rebounds, s.assistances, s.steals,
             s.blocks_favour, s.fouls_received, s.turnovers, s.blocks_against, s.fouls_commited, s.field_goals_made_2,
             s.field_goals_attempted_2, s.field_goals_made_3, s.field_goals_attempted_3, s.free_throws_made, s.free_throws_attempted
        FROM elg_live_stats s JOIN latest l ON l.game_code = s.game_code AND l.at = s.fetched_at`,
  ]);
  return { heads, lines };
}

async function finalScores(turnId: number): Promise<TurnScores> {
  const rows = await prisma.playerPerformance.findMany({ where: { turnId }, select: { playerId: true, baseScore: true, dnp: true, outcome: true } });
  const players: Record<string, PlayerTurnScore> = {};
  for (const r of rows) {
    const prev = players[r.playerId];
    const base = Number(r.baseScore);
    // A club with two games in one Turn (a moved game): the scores add up.
    players[r.playerId] = prev ? { ...prev, base: round1(prev.base + base), dnp: prev.dnp && r.dnp } : { base, dnp: r.dnp, outcome: r.outcome };
  }
  return { turnId, final: true, players };
}

async function liveScores(turnId: number, seasonCode: string): Promise<TurnScores> {
  const games = await prisma.turnGame.findMany({
    where: { turnId, outcome: 'PLAYED' },
    select: { gameCode: true, finalAt: true, game: { select: { homeCode: true, awayCode: true, tipOffAt: true } } },
  });
  const players: Record<string, PlayerTurnScore> = {};
  if (games.length === 0) return { turnId, final: false, players };
  // A player without minutes is DNP only once his game is final; from tip-off until then he has 0 so far.
  const finalGames = new Set(games.filter((g) => g.finalAt !== null).map((g) => g.gameCode));
  const codes = games.map((g) => g.gameCode);
  const { heads, lines } = await latestSnapshots(codes);
  const head = new Map(heads.map((h) => [h.game_code, h]));
  const scores: NonNullable<TurnScores['games']> = {};
  for (const h of heads) if (h.home_score !== null && h.away_score !== null) scores[h.game_code] = { home: h.home_score, away: h.away_score };
  // Tipped off: by its time, or by a live snapshot (the first one can come a few minutes after tip-off).
  const now = new Date();
  const started = games.filter((g) => head.has(g.gameCode) || (g.game.tipOffAt !== null && g.game.tipOffAt <= now));
  if (started.length === 0) return { turnId, final: false, players };

  // A club can have two games in one Turn (a moved game): each started game counts, and the scores add up, as in
  // finalScores.
  const clubs = new Map<string, { gameCode: string; isHome: boolean }[]>();
  const addClub = (code: string, game: { gameCode: string; isHome: boolean }) => clubs.set(code, [...(clubs.get(code) ?? []), game]);
  for (const g of started) {
    addClub(g.game.homeCode, { gameCode: g.gameCode, isHome: true });
    addClub(g.game.awayCode, { gameCode: g.gameCode, isHome: false });
  }
  const gamePlayers = await prisma.player.findMany({
    where: { competition: DEFAULT_COMPETITION, seasonCode, OR: [{ teamCode: { in: [...clubs.keys()] } }, { playerCode: { in: lines.map((l) => l.player_code) } }] },
    select: { id: true, playerCode: true, teamCode: true, position: true, active: true },
  });
  const byCode = new Map(gamePlayers.map((p) => [p.playerCode, p]));
  const lineOf = new Map(lines.map((l) => [`${l.game_code}:${l.player_code}`, l]));

  /** One player in one game that has tipped off: his base so far, or DNP once that game is final. */
  const inGame = (p: (typeof gamePlayers)[number], club: { gameCode: string; isHome: boolean }): PlayerTurnScore | null => {
    const h = head.get(club.gameCode) ?? { home_score: null, away_score: null, overtimes: 0 };
    const playing = !finalGames.has(club.gameCode);
    if (p.position === 'HC') {
      const own = club.isHome ? h.home_score : h.away_score;
      const opp = club.isHome ? h.away_score : h.home_score;
      return { base: coachScore(own, opp, h.overtimes), dnp: false, outcome: 'PLAYED', playing };
    }
    const line = lineOf.get(`${club.gameCode}:${p.playerCode}`);
    if (!line && !p.active) return null;
    if (!line || line.time_played <= 0) {
      return { base: 0, dnp: !playing, outcome: 'PLAYED', playing };
    }
    return { base: liveBase(line, h), dnp: false, outcome: 'PLAYED', playing };
  };

  for (const p of gamePlayers) {
    for (const club of clubs.get(p.teamCode) ?? []) {
      const score = inGame(p, club);
      if (!score) continue;
      players[p.id] = players[p.id] ? addGames(players[p.id]!, score) : score;
    }
  }
  // Lines of players whose game player row sits on another club (moved mid-season): scored for their line's game.
  for (const line of lines) {
    const p = byCode.get(line.player_code);
    if (!p || players[p.id] || p.position === 'HC' || line.time_played <= 0) continue;
    const h = head.get(line.game_code);
    if (h) players[p.id] = { base: liveBase(line, h), dnp: false, outcome: 'PLAYED', playing: !finalGames.has(line.game_code) };
  }
  return { turnId, final: false, players, games: scores };
}

/** Two games of one Turn: the bases add up; DNP only when DNP in both; playing while either is on. */
function addGames(a: PlayerTurnScore, b: PlayerTurnScore): PlayerTurnScore {
  return { base: round1(a.base + b.base), dnp: a.dnp && b.dnp, outcome: 'PLAYED', playing: a.playing || b.playing };
}

/** The base score of a live line so far. */
export function liveBase(line: LiveLine, h: { home_score: number | null; away_score: number | null }): number {
  const pir = pirFromStats({
    points: line.points,
    totalRebounds: line.total_rebounds,
    assistances: line.assistances,
    steals: line.steals,
    blocksFavour: line.blocks_favour,
    foulsReceived: line.fouls_received,
    turnovers: line.turnovers,
    blocksAgainst: line.blocks_against,
    foulsCommited: line.fouls_commited,
    fieldGoalsMade2: line.field_goals_made_2,
    fieldGoalsAttempted2: line.field_goals_attempted_2,
    fieldGoalsMade3: line.field_goals_made_3,
    fieldGoalsAttempted3: line.field_goals_attempted_3,
    freeThrowsMade: line.free_throws_made,
    freeThrowsAttempted: line.free_throws_attempted,
  });
  // Live, the win bonus goes to the side currently leading.
  return baseScore(pir, sideWon(line.is_home, h.home_score, h.away_score));
}

/** The Turn's player scores: final once the Turn is completed, live before. */
export async function turnScores(turnId: number): Promise<TurnScores> {
  return cached(`live:turn:${turnId}`, LIVE_TTL, async () => {
    const turn = await prisma.turn.findUnique({ where: { id: turnId }, select: { status: true, round: { select: { seasonCode: true } } } });
    if (!turn) return { turnId, final: false, players: {} };
    return turn.status === 'COMPLETED' ? finalScores(turnId) : liveScores(turnId, turn.round.seasonCode);
  });
}

export interface LineupSlot {
  slot: number;
  position: string;
  role: string;
  playerId: number;
}

export interface Lineup {
  slots: LineupSlot[];
  captainPlayerId: number | null;
  formation?: string;
  bank?: number;
}

/** Each slot's points for a lineup snapshot, and the team total (null until a player of the team has a score). */
export function lineupScores(lineup: Lineup, scores: TurnScores): { slots: (LineupSlot & { base: number | null; points: number | null; dnp: boolean; playing: boolean })[]; total: number | null } {
  let total: number | null = null;
  const slots = lineup.slots.map((s) => {
    const score = scores.players[String(s.playerId)];
    if (!score) return { ...s, base: null, points: null, dnp: false, playing: false };
    const points = lineupPoints(score.base, s.role, s.playerId === lineup.captainPlayerId, score.outcome);
    total = round1((total ?? 0) + points);
    return { ...s, base: score.base, points, dnp: score.dnp, playing: score.playing === true };
  });
  return { slots, total };
}

/** A player's points in the Round's earlier Turns, counted from his place in the latest lineup. */
export interface EarlierPoints {
  turns: number[];
  base: number;
  points: number;
  /** He had a game in each of those Turns and played in none. */
  dnp: boolean;
}

/**
 * Each player's points in the Turns of a Round before `turnNumber` (locked or completed only), for one team:
 * the Turn 1 players of a Round shown during Turn 2, say. Keyed by game player id. The roles and the captain are
 * those of `lineup`, the team's latest snapshot: a player benched after he played counts half (f27_rescore_round).
 */
export async function earlierTurnPoints(userteamId: number, roundId: number, turnNumber: number, lineup: Lineup): Promise<Map<number, EarlierPoints>> {
  const rows =
    (await prisma.userteamTurn.findMany({
      where: { userteamId, turn: { roundId, number: { lt: turnNumber }, status: { in: ['LOCKED', 'COMPLETED'] } } },
      select: { turn: { select: { id: true, number: true } } },
      orderBy: { turn: { number: 'asc' } },
    })) ?? [];
  const out = new Map<number, EarlierPoints>();
  for (const row of rows) {
    const scored = lineupScores(lineup, await turnScores(row.turn.id));
    for (const s of scored.slots) {
      if (s.points === null || s.base === null) continue;
      const prev = out.get(s.playerId);
      out.set(
        s.playerId,
        prev
          ? { turns: [...prev.turns, row.turn.number], base: round1(prev.base + s.base), points: round1(prev.points + s.points), dnp: prev.dnp && s.dnp }
          : { turns: [row.turn.number], base: s.base, points: s.points, dnp: s.dnp },
      );
    }
  }
  return out;
}

/** The Round so far for one slot: earlier Turns plus this one (null while he has no points yet). */
export function roundPointsOf(slot: { points: number | null; dnp: boolean }, earlier: EarlierPoints | undefined): { roundPoints: number | null; roundDnp: boolean } {
  if (slot.points === null && !earlier) return { roundPoints: null, roundDnp: false };
  const roundPoints = round1((earlier?.points ?? 0) + (slot.points ?? 0));
  const roundDnp = (slot.points === null || slot.dnp) && (!earlier || earlier.dnp);
  return { roundPoints, roundDnp };
}
