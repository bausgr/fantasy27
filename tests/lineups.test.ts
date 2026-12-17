// Expected lineups (src/shared/lineups.ts): G, G, F, F, C by price among fit players, the bench by position.
import { describe, expect, it } from 'vitest';
import { expectedLineup, type LineupPlayer } from '../src/shared/lineups.js';

let id = 0;
const p = (position: LineupPlayer['position'], price: number | null, availabilityStatus = 'READY', surname = `P${id + 1}`): LineupPlayer => ({
  id: ++id,
  position,
  price,
  availabilityStatus,
  surname,
});

describe('expectedLineup', () => {
  it('starts the two most valuable guards and forwards and the most valuable center', () => {
    const g1 = p('G', 20);
    const g2 = p('G', 15);
    const g3 = p('G', 10);
    const f1 = p('F', 18);
    const f2 = p('F', 12);
    const f3 = p('F', 9);
    const c1 = p('C', 16);
    const c2 = p('C', 8);
    const hc = p('HC', 6);
    const lineup = expectedLineup([g3, c2, f3, g1, hc, f2, c1, g2, f1]);
    expect(lineup.starters.map((x) => x.id)).toEqual([g1.id, g2.id, f1.id, f2.id, c1.id]);
    expect(lineup.bench.map((x) => x.id)).toEqual([g3.id, f3.id, c2.id]);
    expect(lineup.coach?.id).toBe(hc.id);
  });

  it('never starts an OUT player, and fills a short position with the most valuable fit player left', () => {
    const c1 = p('C', 20, 'OUT');
    const g1 = p('G', 15);
    const g2 = p('G', 14);
    const g3 = p('G', 13);
    const f1 = p('F', 12);
    const f2 = p('F', 11, 'DOUBTFUL');
    const lineup = expectedLineup([c1, g1, g2, g3, f1, f2]);
    expect(lineup.starters.map((x) => x.id)).toEqual([g1.id, g2.id, f1.id, f2.id, g3.id]);
    expect(lineup.bench.map((x) => x.id)).toEqual([c1.id]);
  });

  it('puts players without a price last and breaks equal prices by surname', () => {
    const a = p('G', 10, 'READY', 'BETA');
    const b = p('G', 10, 'READY', 'ALPHA');
    const c = p('G', null);
    expect(expectedLineup([c, a, b]).starters.map((x) => x.id)).toEqual([b.id, a.id, c.id]);
  });

  it('handles a club with no players', () => {
    expect(expectedLineup([])).toEqual({ starters: [], bench: [], coach: null });
  });
});
