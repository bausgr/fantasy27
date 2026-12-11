// Unsaved team drafts (Phase 5): f27:draft:ut:{userteamId} in Redis (memory in development and tests; nothing in
// production without Redis). A draft belongs to one status window: when the status, the current Turn or the
// time the status changed differ, it is ignored, which is how drafts are dropped at the lock without a job.
// A Redis failure never blocks anything: Save always uses the request body.
import type { Draft } from '../shared/team-rules.js';
import { kv } from '../lib/cache.js';

const MIN_TTL = 60;
const MAX_TTL = 7 * 24 * 60 * 60;

export interface StoredDraft {
  windowKey: string;
  draft: Draft;
}

export interface Window {
  status: string;
  currentTurnId: number | null;
  statusChangedAt: Date | string | null;
}

/** Identifies one status window: a draft from another window is stale. */
export function windowKey(w: Window): string {
  const changed = w.statusChangedAt === null ? '-' : new Date(w.statusChangedAt).toISOString();
  return `${w.status}:${w.currentTurnId ?? '-'}:${changed}`;
}

/** Seconds until the current Turn locks: at least 60 s, at most 7 days, and 7 days without a lock time. */
export function draftTtl(lockAt: Date | string | null | undefined, now: Date = new Date()): number {
  if (!lockAt) return MAX_TTL;
  const seconds = Math.floor((new Date(lockAt).getTime() - now.getTime()) / 1000);
  return Math.min(MAX_TTL, Math.max(MIN_TTL, seconds));
}

const key = (userteamId: number) => `draft:ut:${userteamId}`;

export const draftsEnabled = () => kv.enabled();

export async function getDraft(userteamId: number): Promise<StoredDraft | null> {
  try {
    const raw = await kv.get(key(userteamId));
    return raw ? (JSON.parse(raw) as StoredDraft) : null;
  } catch (err) {
    console.error('Draft read failed:', (err as Error).message);
    return null;
  }
}

export async function setDraft(userteamId: number, value: StoredDraft, ttlSeconds: number): Promise<void> {
  try {
    await kv.set(key(userteamId), JSON.stringify(value), ttlSeconds);
  } catch (err) {
    console.error('Draft write failed:', (err as Error).message);
  }
}

export async function deleteDraft(userteamId: number): Promise<void> {
  try {
    await kv.delete(key(userteamId));
  } catch (err) {
    console.error('Draft delete failed:', (err as Error).message);
  }
}
