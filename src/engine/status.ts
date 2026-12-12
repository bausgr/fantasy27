// The game status as users see it, to the second. The ticker writes GAME_LOCKED a few seconds after a Turn's lock
// time; until it does, an open status whose current Turn has reached its lock time already counts as locked, so
// every write route refuses from 00:00:00 (Chris, 2026-12-12).
import { isLockedStatus, type TeamStatus } from '../shared/team-rules.js';

export type GameStatusValue = TeamStatus;

export const GAME_STATUSES = ['TRADES_OPEN', 'GAME_LOCKED', 'CHECK_LIVE_SCORES', 'SUBS_OPEN'] as const satisfies readonly GameStatusValue[];

export interface StatusSource {
  status: string;
  currentTurn: { lockAt: Date | string | null } | null;
}

/** Whether the Turn's lock time has been reached. */
export function lockReached(lockAt: Date | string | null | undefined, now: Date = new Date()): boolean {
  return lockAt !== null && lockAt !== undefined && new Date(lockAt).getTime() <= now.getTime();
}

/** The stored status, or GAME_LOCKED once the current Turn's lock time has passed in an open status. */
export function effectiveStatus(settings: StatusSource, now: Date = new Date()): GameStatusValue {
  const status = settings.status as GameStatusValue;
  if (isLockedStatus(status)) return status;
  return lockReached(settings.currentTurn?.lockAt, now) ? 'GAME_LOCKED' : status;
}

export { isLockedStatus };
