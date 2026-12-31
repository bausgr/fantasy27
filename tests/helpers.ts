import type { Express } from 'express';
import { readFileSync } from 'node:fs';
import type { LineupRow } from '../src/game/lineup.js';
import { Prisma } from '../src/generated/prisma/client.js';

export function fixtureText(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

export function fixtureJson(name: string): unknown {
  return JSON.parse(fixtureText(name)) as unknown;
}

/** Stand-in for the Vue app in HTTP tests: every non-API path gets the SPA shell. */
export function stubFrontend(app: Express): void {
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.send('<div id="app"></div>');
  });
}

/**
 * The stored columns of a lineup (a fake userteam_turns row). A test may name only the slots it is about: the others get
 * players nobody knows (901–911), who score nothing.
 */
export function lineupColumns(lineup: { slots: { slot: number; role?: string; playerId: number | null }[]; captainPlayerId?: number | null; bank?: number }): LineupRow {
  const letters: Record<string, string> = { STARTER: 'S', SIXTH: '6', BENCH: 'B', COACH: 'C' };
  const bySlot = new Map(lineup.slots.map((s) => [s.slot, s]));
  const id = (slot: number) => bySlot.get(slot)?.playerId ?? 900 + slot;
  return {
    g1: id(1), g2: id(2), g3: id(3), g4: id(4), f1: id(5), f2: id(6), f3: id(7), f4: id(8), c1: id(9), c2: id(10), hc: id(11),
    roles: [...'SSB6SSBBSBC'].map((letter, i) => letters[bySlot.get(i + 1)?.role ?? ''] ?? letter).join(''),
    captainPlayerId: lineup.captainPlayerId ?? null,
    bank: new Prisma.Decimal(lineup.bank ?? 0),
  };
}
