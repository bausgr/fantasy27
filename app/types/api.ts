// Shapes of the Express API answers the player app reads.
export type { AccountView } from '@shared/accounts';

export interface SessionUser {
  id: number;
  name: string;
  email: string;
  role: 'ADMIN' | 'USER';
}

export interface PublicTeam {
  code: string;
  name: string;
}

// ---------------------------------------------------------------------------
// Public game data for the app shell (/api/public)
// ---------------------------------------------------------------------------

export type GameStatus = 'TRADES_OPEN' | 'GAME_LOCKED' | 'CHECK_LIVE_SCORES' | 'SUBS_OPEN';

export interface PublicGameTeam {
  code: string;
  /** The abbreviation to show ("RMB"); `code` is the key ("MAD"). */
  tag: string;
  name: string;
  shortName: string;
  crestUrl: string | null;
}

export interface GameState {
  status: GameStatus;
  statusChangedAt: string | null;
  round: { number: number; name: string; turnCount: number } | null;
  /** `confirmed: false` = the first game's time isn't confirmed or there is no lock time: show TBC. */
  turn: { number: number; lockAt: string | null; confirmed: boolean } | null;
  /** Games of the current Turn that have tipped off and aren't final yet ("3 games on"). */
  liveGames: number;
  firstGame: { home: PublicGameTeam; away: PublicGameTeam; tipOffAt: string | null } | null;
  sponsor: { text: string; url: string | null } | null;
  /** Sent only while a season simulation is in progress (never in production): the pages ask more often then. */
  simulation?: true;
}

export interface PublicGame {
  gameCode: string;
  home: PublicGameTeam;
  away: PublicGameTeam;
  tipOffAt: string | null;
  confirmed: boolean;
  played: boolean;
  /** The game is on: the scores are those so far. */
  live?: boolean;
  homeScore: number | null;
  awayScore: number | null;
}

export interface Leader {
  playerCode: string;
  surname: string;
  firstName: string;
  /** The club's key, for the jersey's colours. */
  teamCode: string;
  teamTag: string;
  /** His number with that club, when known. */
  jerseyNumber?: string;
  /** The fantasy score, points, rebounds or assists, depending on the list. */
  value: number;
}

/** The top 3 of each category. */
export interface LeaderLists {
  score: Leader[];
  points: Leader[];
  /** Offensive and defensive together. */
  rebounds: Leader[];
  assists: Leader[];
}

export interface NewsCard {
  slug: string;
  title: string;
  summary: string;
  imageUrl: string | null;
  publishedAt: string;
}

export interface NewsItem extends NewsCard {
  body: string;
}

export interface HomeData {
  round: { number: number; name: string; turns: { number: number; gameDate: string; games: PublicGame[] }[] } | null;
  leaders: { night: ({ date: string } & LeaderLists) | null; round: ({ number: number } & LeaderLists) | null };
  news: NewsCard[];
}

export interface NewsPage {
  items: NewsCard[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
}

export interface PublicPrize {
  id: number;
  title: string;
  description: string | null;
  rankFrom: number;
  rankTo: number;
  imageUrl: string | null;
}

export interface RulesData {
  sections: { anchor: string; heading: string; body: string }[];
  values: Record<string, string>;
  tables: {
    pir: { action: string; points: number }[];
    coach: { result: string; win: number; loss: number }[];
    availability: { status: string; label: string; value: number }[];
  };
}
