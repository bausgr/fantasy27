// Expected lineups for the Lineups page (pure, shared with the Nuxt app; tests in tests/lineups.test.ts).
// Per club: the starting five is G, G, F, F, C, each the most valuable (highest price) player of that position who
// is not OUT. A position without enough fit players is filled with the most valuable fit player left. Everyone else
// is on the bench, guards first, then forwards, then centers, each by price. The head coach is kept apart.

export interface LineupPlayer {
  id: number;
  position: 'G' | 'F' | 'C' | 'HC';
  price: number | null;
  availabilityStatus: string;
  /** Tie-break on equal prices. */
  surname: string;
}

export interface ClubLineup<P extends LineupPlayer> {
  starters: P[];
  bench: P[];
  coach: P | null;
}

export const STARTING_SHAPE = ['G', 'G', 'F', 'F', 'C'] as const;
const POSITION_ORDER: Record<string, number> = { G: 0, F: 1, C: 2 };

const byValue = <P extends LineupPlayer>(a: P, b: P) => (b.price ?? -1) - (a.price ?? -1) || a.surname.localeCompare(b.surname) || a.id - b.id;

export function expectedLineup<P extends LineupPlayer>(players: readonly P[]): ClubLineup<P> {
  const coach = [...players].filter((p) => p.position === 'HC').sort(byValue)[0] ?? null;
  const pool = players.filter((p) => p.position !== 'HC').sort(byValue);
  const fit = pool.filter((p) => p.availabilityStatus !== 'OUT');
  const taken = new Set<number>();
  const starters: (P | undefined)[] = STARTING_SHAPE.map((pos) => {
    const pick = fit.find((p) => p.position === pos && !taken.has(p.id));
    if (pick) taken.add(pick.id);
    return pick;
  });
  // Too few fit players at a position: the most valuable fit player left takes the spot.
  for (let i = 0; i < starters.length; i++) {
    if (starters[i]) continue;
    const pick = fit.find((p) => !taken.has(p.id));
    if (pick) {
      taken.add(pick.id);
      starters[i] = pick;
    }
  }
  const bench = pool
    .filter((p) => !taken.has(p.id))
    .sort((a, b) => (POSITION_ORDER[a.position] ?? 9) - (POSITION_ORDER[b.position] ?? 9) || byValue(a, b));
  return { starters: starters.filter((p): p is P => p !== undefined), bench, coach };
}
