// Small display helpers for the team builder.
import type { Position } from '@shared/team-rules';
import type { MarketFixture, TeamPlayerView } from '@shared/userteams';

/** Where a link to an own team goes: its overview, or straight to the roster while it was never saved. */
export const teamPath = (team: { id: number; saved: boolean }): string => (team.saved ? `/team/${team.id}` : `/team/${team.id}/roster`);

export const POSITION_NAME: Record<Position, string> = { G: 'guard', F: 'forward', C: 'center', HC: 'head coach' };

/** "OLY vs PAN" (home), "OLY @ PAN" (away), "OLY vs PAN, @ RMB" for two games, or "OLY · No game" this Round. */
export function matchupLabel(teamTag: string, fixtures: MarketFixture[] | undefined): string {
  if (!fixtures?.length) return `${teamTag} · No game`;
  return `${teamTag} ${fixtures.map((g) => `${g.home ? 'vs' : '@'} ${g.opponentTag}`).join(', ')}`;
}

/** "Vezenkov" from "VEZENKOV" (names come upper-case from the EuroLeague feed); "Walker IV" keeps its numeral. */
export function displayName(name: string): string {
  return name
    .toLowerCase()
    .replace(/(^|[\s'-])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase())
    .replace(/\b(Ii|Iii|Iv)\b/g, (n) => n.toUpperCase());
}

export const shortName = (p: Pick<TeamPlayerView, 'surname'>) => displayName(p.surname);
export const fullName = (p: Pick<TeamPlayerView, 'surname' | 'firstName'>) => `${displayName(p.firstName)} ${displayName(p.surname)}`.trim();

/** One decimal with a real minus sign: "23.4", "−5.0". */
export const pointsText = (v: number): string => `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`;

/** "+0.3", "−0.1", "0.0", or "–" for no value. */
export function signed(v: number | null | undefined): string {
  if (v === null || v === undefined) return '–';
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`;
}

/** Seconds as "20:41". */
export const minutesText = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

// Court spots, the same on the own team page and on other teams: guards at the bottom, forwards in the middle, centers
// at the top, spread by count.
const SPOT_X: Record<number, string[]> = { 1: ['left-[50%]'], 3: ['left-[16%]', 'left-[50%]', 'left-[84%]'] };
/** A pair: guards stand further apart than forwards, centers closer (a little less on a narrow court, so they never overlap). */
const PAIR_X = {
  G: ['left-[20%]', 'left-[80%]'],
  F: ['left-[28%]', 'left-[72%]'],
  C: ['left-[32%] 2xl:left-[36%]', 'left-[68%] 2xl:left-[64%]'],
} as const;
const SPOT_Y: Record<'G' | 'F' | 'C', string> = { G: 'top-[83%]', F: 'top-[50%]', C: 'top-[17%]' };

/** Where the starters stand: each with the classes that place him on the court. */
export function courtSpotsOf<T extends { position: string }>(starters: readonly T[]): { slot: T; spot: string }[] {
  return (['G', 'F', 'C'] as const).flatMap((pos) => {
    const list = starters.filter((s) => s.position === pos);
    const x = list.length === 2 ? PAIR_X[pos] : SPOT_X[list.length];
    return list.map((s, i) => ({ slot: s, spot: `${x?.[i] ?? 'left-[50%]'} ${SPOT_Y[pos]}` }));
  });
}
