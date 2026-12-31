// Private and public leagues: request schemas, the join code's format and response shapes, shared by the server and
// the player app. No server imports. (Country and club leagues are filters: OverviewLeague in userteams.ts.)
import { z } from 'zod';

export const LEAGUES_PER_TEAM = 20;
export const CREATED_PER_TEAM = 5;
export const LEAGUES_PAGE_SIZE = 50;
export const LEAGUE_NAME_MIN = 3;
export const LEAGUE_NAME_MAX = 30;

/** Without 0, 1, I and O, which are easy to misread: 32 characters. */
export const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const CODE_LENGTH = 10;
const CODE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

/** The stored form of a typed code (any case, with or without the dash and spaces), or null when it can't be one. */
export function normalizeCode(input: string): string | null {
  const code = input.replace(/[\s-]/g, '').toUpperCase();
  return CODE.test(code) ? code : null;
}

/** As shown: K7QM2-XB9TR. */
export const formatCode = (code: string) => `${code.slice(0, CODE_LENGTH / 2)}-${code.slice(CODE_LENGTH / 2)}`;

const MAX_INT4 = 2_147_483_647;
const id = z.number().int().positive().max(MAX_INT4);

export const leagueNameField = z
  .string({ error: 'Enter a league name.' })
  .trim()
  .min(LEAGUE_NAME_MIN, `Use at least ${LEAGUE_NAME_MIN} characters.`)
  .max(LEAGUE_NAME_MAX, `Use at most ${LEAGUE_NAME_MAX} characters.`)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} .'&-]*$/u, 'Use letters, numbers, spaces and . \' & -');
const firstRound = z.number({ error: 'Pick a Round.' }).int().min(1).max(99);
const maxTeams = z.number({ error: 'Enter a number, or leave it empty.' }).int('Enter a whole number.').min(2, 'Use at least 2 teams.').max(1_000_000, 'Use at most 1,000,000 teams.').nullable();

export const createLeagueSchema = z.object({ teamId: id, name: leagueNameField, visibility: z.enum(['PRIVATE', 'PUBLIC']), firstRound, maxTeams });
export type CreateLeague = z.output<typeof createLeagueSchema>;

/** With the code of a private league, or the id of a public one. */
export const joinLeagueSchema = z
  .object({ teamId: id, code: z.string().trim().min(1, 'Enter the code.').max(40, 'This is too long for a code.').optional(), leagueId: id.optional() })
  .refine((v) => (v.code === undefined) !== (v.leagueId === undefined), { path: ['code'], message: 'Enter the code.' });
export type JoinLeague = z.output<typeof joinLeagueSchema>;

/** Only what changes (no defaults: Zod keeps them in a partial). */
export const updateLeagueSchema = z
  .object({ name: leagueNameField.optional(), firstRound: firstRound.optional(), maxTeams: maxTeams.optional() })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to change.');
export type UpdateLeague = z.output<typeof updateLeagueSchema>;

export interface PublicLeagueItem {
  id: number;
  name: string;
  firstRound: number;
  started: boolean;
  teams: number;
  maxTeams: number | null;
  /** One of the signed-in player's teams is in it. */
  mine: boolean;
}

export interface PublicLeagues {
  items: PublicLeagueItem[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
}

/** A league in the team overview's list. */
export interface TeamLeague {
  id: number;
  name: string;
  visibility: 'PRIVATE' | 'PUBLIC';
  firstRound: number;
  started: boolean;
  /** null until the league's first Round has started. */
  rank: number | null;
  teams: number;
}

export interface LeagueStanding {
  memberId: number;
  teamId: number;
  rank: number;
  name: string;
  ownerName: string;
  favouriteTeamTag: string | null;
  crestUrl: string | null;
  points: number;
}

/** GET /api/leagues/:id */
export interface LeagueView {
  id: number;
  name: string;
  visibility: 'PRIVATE' | 'PUBLIC';
  firstRound: number;
  started: boolean;
  maxTeams: number | null;
  teams: number;
  /** The Rounds with ranks, from the league's first one on. */
  rounds: { number: number; name: string }[];
  /** The signed-in player's place (always the total, also in the Round view); null when not in the league. */
  you: { memberId: number; teamId: number; owner: boolean; rank: number | null; points: number; toFirst: number } | null;
  /** The formatted code: only for the owner of a private league. */
  code: string | null;
  scope: 'total' | 'round';
  round: { number: number; name: string; provisional: boolean } | null;
  items: LeagueStanding[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
}
