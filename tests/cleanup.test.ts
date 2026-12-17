// Phase 8 housekeeping (src/engine/cleanup.ts) against a fake client: what each delete matches, the hourly gate,
// and the log line. No database.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CLEANUP_EVERY_MS, cleanupIfDue, describeCleanup, resetCleanupClock, runCleanup, UNVERIFIED_DAYS } from '../src/engine/cleanup.js';

vi.mock('../src/db.js', () => ({ prisma: {} }));

const NOW = new Date('2026-12-17T19:00:00Z');
const DAY = 24 * 60 * 60_000;

function fakeDb(counts = { refresh: 2, email: 3, users: 1 }) {
  return {
    refreshToken: { deleteMany: vi.fn(async () => ({ count: counts.refresh })) },
    emailToken: { deleteMany: vi.fn(async () => ({ count: counts.email })) },
    user: { deleteMany: vi.fn(async () => ({ count: counts.users })) },
  };
}
const asDb = (db: ReturnType<typeof fakeDb>) => db as never;

beforeEach(() => resetCleanupClock());

describe('runCleanup', () => {
  it('deletes refresh tokens only once expired (revoked ones stay until then for theft detection)', async () => {
    const db = fakeDb();
    await runCleanup(asDb(db), NOW);
    expect(db.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { expiresAt: { lt: NOW } } });
  });

  it('deletes email links a day past their expiry, used or not', async () => {
    const db = fakeDb();
    await runCleanup(asDb(db), NOW);
    expect(db.emailToken.deleteMany).toHaveBeenCalledWith({ where: { expiresAt: { lt: new Date(NOW.getTime() - DAY) } } });
  });

  it('deletes only old, unverified player sign-ups with no Google link and no team', async () => {
    const db = fakeDb();
    const result = await runCleanup(asDb(db), NOW);
    expect(db.user.deleteMany).toHaveBeenCalledWith({
      where: {
        role: 'USER',
        emailVerifiedAt: null,
        createdAt: { lt: new Date(NOW.getTime() - UNVERIFIED_DAYS * DAY) },
        oauthAccounts: { none: {} },
        userteams: { none: {} },
      },
    });
    expect(result).toEqual({ refreshTokens: 2, emailTokens: 3, unverifiedUsers: 1 });
  });
});

describe('cleanupIfDue', () => {
  it('runs at most once an hour per server', async () => {
    const db = fakeDb();
    let t = NOW.getTime();
    const clock = () => t;
    expect(await cleanupIfDue(asDb(db), clock)).not.toBeNull();
    t += CLEANUP_EVERY_MS - 1;
    expect(await cleanupIfDue(asDb(db), clock)).toBeNull();
    t += 1;
    expect(await cleanupIfDue(asDb(db), clock)).not.toBeNull();
    expect(db.user.deleteMany).toHaveBeenCalledTimes(2);
  });
});

describe('describeCleanup', () => {
  it('says nothing when nothing was deleted', () => {
    expect(describeCleanup({ refreshTokens: 0, emailTokens: 0, unverifiedUsers: 0 })).toBeNull();
    expect(describeCleanup({ refreshTokens: 2, emailTokens: 0, unverifiedUsers: 1 })).toBe(
      'Clean-up: 2 expired session(s), 0 old email link(s), 1 unverified sign-up(s) deleted',
    );
  });
});
