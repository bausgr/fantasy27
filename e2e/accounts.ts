// The e2e accounts, created by e2e/db-setup.ts in the local fantasy27_e2e database only (never the dev or a hosted
// one). Their password is random per run: db-setup writes it to a file in the OS temp folder (never the repo) and
// the specs read it from there.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PASSWORD_FILE = join(tmpdir(), 'f27-e2e', 'accounts.txt');

/** A new random password for this run (upper, lower, digit and symbol, as the sign-up rules want), saved for the specs. */
export function newE2ePassword(): string {
  const fresh = `E2e-${randomBytes(12).toString('hex')}`;
  mkdirSync(join(tmpdir(), 'f27-e2e'), { recursive: true });
  writeFileSync(PASSWORD_FILE, fresh, { mode: 0o600 });
  return fresh;
}

/** The password db-setup chose for this run. */
export function e2ePassword(): string {
  return readFileSync(PASSWORD_FILE, 'utf8').trim();
}

export const E2E_ADMIN = { email: 'e2e-admin@example.com', firstName: 'Ada', lastName: 'Admin', role: 'ADMIN' } as const;
export const E2E_PLAYER = { email: 'e2e-player@example.com', firstName: 'Petra', lastName: 'Player', role: 'USER' } as const;
// The league spec's own two players: it runs before team.spec, so it mustn't give E2E_PLAYER a team.
export const E2E_LEAGUE_OWNER = { email: 'e2e-league-owner@example.com', firstName: 'Olga', lastName: 'Owner', role: 'USER' } as const;
export const E2E_LEAGUE_MEMBER = { email: 'e2e-league-member@example.com', firstName: 'Manos', lastName: 'Member', role: 'USER' } as const;

/** Addresses the sign-up spec makes up (one per run); the setup deletes them with the other e2e accounts. */
export const SIGNUP_EMAIL_PREFIX = 'e2e-signup-';

/** The ports of the e2e servers, so Chris's own npm run dev (3000/3001) can keep running. */
export const E2E_NUXT_PORT = 3100;
export const E2E_API_PORT = 3101;
