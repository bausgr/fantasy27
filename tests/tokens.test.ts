import jwt from 'jsonwebtoken';
import { beforeAll, describe, expect, it } from 'vitest';

// Test-only secret, set before tokens.ts reads it. Not used anywhere else.
const TEST_SECRET = 'test-secret-for-vitest-only-0123456789abcdef';
let tokens: typeof import('../src/auth/tokens.js');

beforeAll(async () => {
  process.env.JWT_SECRET = TEST_SECRET;
  // tokens.ts imports db.ts, which needs a URL to construct the client; no query runs here.
  process.env.DATABASE_URL ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
  tokens = await import('../src/auth/tokens.js');
});

describe('access tokens', () => {
  it('round-trips user id and role', () => {
    const token = tokens.signAccessToken({ id: 42, role: 'ADMIN' });
    expect(tokens.verifyAccessToken(token)).toEqual({ sub: '42', role: 'ADMIN' });
  });

  it('rejects missing, garbage and tampered tokens', () => {
    expect(tokens.verifyAccessToken(undefined)).toBeNull();
    expect(tokens.verifyAccessToken('not-a-jwt')).toBeNull();
    const token = tokens.signAccessToken({ id: 1, role: 'ADMIN' });
    const [header, , signature] = token.split('.');
    const forgedPayload = Buffer.from(JSON.stringify({ sub: '1', role: 'ADMIN', exp: 9999999999 })).toString('base64url');
    expect(tokens.verifyAccessToken(`${header}.${forgedPayload}.${signature}`)).toBeNull();
  });

  it('rejects a token signed with another secret', () => {
    const other = jwt.sign({ role: 'ADMIN' }, 'a-completely-different-secret-value-123456', {
      subject: '1',
      issuer: 'admin-panel',
      audience: 'admin-panel-api',
    });
    expect(tokens.verifyAccessToken(other)).toBeNull();
  });

  it('rejects a token with the wrong audience', () => {
    const wrongAudience = jwt.sign({ role: 'ADMIN' }, TEST_SECRET, { subject: '1', issuer: 'admin-panel', audience: 'other' });
    expect(tokens.verifyAccessToken(wrongAudience)).toBeNull();
  });

  it('rejects an expired token', () => {
    const expired = jwt.sign({ role: 'ADMIN' }, TEST_SECRET, {
      subject: '1',
      issuer: 'admin-panel',
      audience: 'admin-panel-api',
      expiresIn: -10,
    });
    expect(tokens.verifyAccessToken(expired)).toBeNull();
  });

  it('refuses to sign with a short secret', () => {
    const saved = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'short';
    try {
      expect(() => tokens.signAccessToken({ id: 1, role: 'ADMIN' })).toThrow(/JWT_SECRET/);
    } finally {
      process.env.JWT_SECRET = saved;
    }
  });
});

describe('refresh token helpers', () => {
  it('hashes deterministically and never returns the raw token', () => {
    const hash = tokens.hashToken('abc');
    expect(hash).toBe(tokens.hashToken('abc'));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain('abc');
  });

  it('detects remember-me from the token lifetime', () => {
    const created = new Date('2026-01-01T00:00:00Z');
    const day = 24 * 60 * 60 * 1000;
    expect(tokens.wasRemembered(created, new Date(created.getTime() + 7 * day))).toBe(false);
    expect(tokens.wasRemembered(created, new Date(created.getTime() + 30 * day))).toBe(true);
  });
});
