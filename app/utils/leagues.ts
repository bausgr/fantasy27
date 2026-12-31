// Small helpers of the league pages.

/** The "Most teams" field: empty is no limit (null); anything but digits is NaN, which the schema refuses. */
export function parseMaxTeams(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  return /^\d+$/.test(t) ? Number(t) : NaN;
}

export const isFull = (league: { teams: number; maxTeams: number | null }) => league.maxTeams !== null && league.teams >= league.maxTeams;
export const teamsText = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'team' : 'teams'}`;
export const visibilityText = (v: 'PRIVATE' | 'PUBLIC') => (v === 'PRIVATE' ? 'Private' : 'Public');
export const sinceText = (league: { firstRound: number; started: boolean }) => `${league.started ? 'since' : 'starts in'} Round ${league.firstRound}`;
export const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Try again.');
