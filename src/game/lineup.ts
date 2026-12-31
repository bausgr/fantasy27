// A team's lineup at a Turn's lock, as stored in userteam_turns: one column per slot, the roles as one letter each. The
// slot gives the position and the roles the formation, so neither is stored. SQL reads the same rows through the view
// userteam_turn_slots; nothing else knows the columns.
import type { Prisma } from '../generated/prisma/client.js';
import { formationOf, SLOT_LAYOUT, type Position, type Role } from '../shared/team-rules.js';

export interface LineupSlot {
  slot: number;
  position: Position;
  role: Role;
  playerId: number;
}

export interface Lineup {
  slots: LineupSlot[];
  captainPlayerId: number | null;
  formation?: string;
  bank?: number;
}

export const LINEUP_SELECT = {
  g1: true, g2: true, g3: true, g4: true, f1: true, f2: true, f3: true, f4: true, c1: true, c2: true, hc: true,
  roles: true,
  captainPlayerId: true,
  bank: true,
} as const satisfies Prisma.UserteamTurnSelect;

export type LineupRow = Prisma.UserteamTurnGetPayload<{ select: typeof LINEUP_SELECT }>;

/** The columns of slots 1–11, in order. */
const COLUMNS = ['g1', 'g2', 'g3', 'g4', 'f1', 'f2', 'f3', 'f4', 'c1', 'c2', 'hc'] as const;
const ROLES: Readonly<Record<string, Role>> = { S: 'STARTER', '6': 'SIXTH', B: 'BENCH', C: 'COACH' };

export function lineupFrom(row: LineupRow): Lineup {
  const slots = SLOT_LAYOUT.map(({ slot, position }, i) => {
    const role = ROLES[row.roles.charAt(i)];
    if (!role) throw new Error(`Stored lineup: unknown roles "${row.roles}".`);
    return { slot, position, role, playerId: row[COLUMNS[i]!] };
  });
  return { slots, captainPlayerId: row.captainPlayerId, formation: formationOf(slots), bank: Number(row.bank) };
}
