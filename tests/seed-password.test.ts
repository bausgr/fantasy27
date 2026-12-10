import { describe, expect, it } from 'vitest';
import { LOCAL_DEMO_PASSWORD, seedPassword } from '../prisma/seed-password.js';

describe('seedPassword', () => {
  it('uses the demo password for a database on this machine', () => {
    for (const host of ['localhost', '127.0.0.1', '[::1]']) {
      expect(seedPassword(`postgresql://u:p@${host}:5432/fantasy27`, undefined)).toBe(LOCAL_DEMO_PASSWORD);
    }
  });

  it('refuses the demo password for any other database', () => {
    expect(() => seedPassword('postgres://u:p@db.prisma.io:5432/postgres', undefined)).toThrow(/SEED_ADMIN_PASSWORD/);
    expect(() => seedPassword('postgres://u:p@db.prisma.io:5432/postgres', '  ')).toThrow(/SEED_ADMIN_PASSWORD/);
  });

  it('uses SEED_ADMIN_PASSWORD when set, anywhere', () => {
    expect(seedPassword('postgres://u:p@db.prisma.io/postgres', 'long-enough-secret')).toBe('long-enough-secret');
    expect(seedPassword('postgresql://u:p@localhost/fantasy27', 'long-enough-secret')).toBe('long-enough-secret');
  });

  it('rejects a short SEED_ADMIN_PASSWORD', () => {
    expect(() => seedPassword('postgres://u:p@db.prisma.io/postgres', 'short')).toThrow(/at least 12/);
  });
});
