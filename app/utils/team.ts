// Small display helpers for the team builder.
import type { Position } from '@shared/team-rules';
import type { MarketFixture, TeamPlayerView } from '@shared/userteams';

export const POSITION_NAME: Record<Position, string> = { G: 'guard', F: 'forward', C: 'center', HC: 'head coach' };

/** "T1 v PAN", "T2 @ OLY", or "No game" when his club has no game this Round. */
export function fixtureLabel(fixtures: Record<string, MarketFixture[]> | undefined, teamCode: string): string {
  const games = fixtures?.[teamCode] ?? [];
  if (!games.length) return 'No game';
  return games.map((g) => `T${g.turn} ${g.home ? 'v' : '@'} ${g.opponentCode}`).join(', ');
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
