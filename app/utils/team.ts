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

/** The same without a ".0": "23.4", "8", "−5". */
export const shortPoints = (v: number): string => pointsText(v).replace(/\.0$/, '');

/** "+0.3", "−0.1", "0.0", or "–" for no value. */
export function signed(v: number | null | undefined): string {
  if (v === null || v === undefined) return '–';
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`;
}

/** Seconds as "20:41". */
export const minutesText = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

// Court spots, the same on the own team page and on other teams: centers at the top, forwards in the middle, guards at the
// bottom, one in the middle, a pair at the sides, three across. The places themselves are in main.css (.spot-*).
const SIDES: Record<number, string[]> = { 2: ['spot-left', 'spot-right'], 3: ['spot-left', '', 'spot-right'] };

/** Where the starters stand: each with the classes that place him on the court. */
export function courtSpotsOf<T extends { position: string }>(starters: readonly T[]): { slot: T; spot: string }[] {
  return (['G', 'F', 'C'] as const).flatMap((pos) => {
    const list = starters.filter((s) => s.position === pos);
    return list.map((s, i) => ({ slot: s, spot: `spot spot-${pos.toLowerCase()} ${SIDES[list.length]?.[i] ?? ''}`.trim() }));
  });
}
