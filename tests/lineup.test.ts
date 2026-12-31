// The one place that knows how a stored lineup's columns make a lineup (src/game/lineup.ts).
import { describe, expect, it } from 'vitest';
import { LINEUP_SELECT, lineupFrom, type LineupRow } from '../src/game/lineup.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { lineupColumns } from './helpers.js';

const row = (over: Partial<LineupRow> = {}): LineupRow => ({
  g1: 101, g2: 102, g3: 103, g4: 104, f1: 105, f2: 106, f3: 107, f4: 108, c1: 109, c2: 110, hc: 111,
  roles: 'SSB6SSBBSBC',
  captainPlayerId: 105,
  bank: new Prisma.Decimal('12.4'),
  ...over,
});

describe('lineupFrom', () => {
  it('gives the 11 slots in order, with their positions and roles, the captain, the bank and the formation', () => {
    expect(lineupFrom(row())).toEqual({
      slots: [
        { slot: 1, position: 'G', role: 'STARTER', playerId: 101 },
        { slot: 2, position: 'G', role: 'STARTER', playerId: 102 },
        { slot: 3, position: 'G', role: 'BENCH', playerId: 103 },
        { slot: 4, position: 'G', role: 'SIXTH', playerId: 104 },
        { slot: 5, position: 'F', role: 'STARTER', playerId: 105 },
        { slot: 6, position: 'F', role: 'STARTER', playerId: 106 },
        { slot: 7, position: 'F', role: 'BENCH', playerId: 107 },
        { slot: 8, position: 'F', role: 'BENCH', playerId: 108 },
        { slot: 9, position: 'C', role: 'STARTER', playerId: 109 },
        { slot: 10, position: 'C', role: 'BENCH', playerId: 110 },
        { slot: 11, position: 'HC', role: 'COACH', playerId: 111 },
      ],
      captainPlayerId: 105,
      formation: '2-2-1',
      bank: 12.4,
    });
  });

  it('takes the formation from the roles', () => {
    expect(lineupFrom(row({ roles: 'SSSBS6BBSBC' })).formation).toBe('3-1-1');
  });

  it('keeps a team without a captain', () => {
    expect(lineupFrom(row({ captainPlayerId: null })).captainPlayerId).toBeNull();
  });

  it.each(['SSX6SSBBSBC', 'SSB6SSBBSB', ''])('refuses roles it does not know (%s)', (roles) => {
    expect(() => lineupFrom(row({ roles }))).toThrow(/roles/);
  });

  it('selects every column it reads', () => {
    expect(Object.keys(LINEUP_SELECT).sort()).toEqual(Object.keys(row()).sort());
  });

  it('is the way back from the fake rows of the tests', () => {
    const l = lineupFrom(row());
    expect(lineupFrom(lineupColumns(l))).toEqual(l);
  });
});
