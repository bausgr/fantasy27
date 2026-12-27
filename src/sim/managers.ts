// The season simulation's managers (Chris, 2026-12-18): ten sim users (sim01…sim10@example.com) plus every
// account that can sign in (Chris, 2026-12-23: all accounts have two teams), two teams each, created through the same code as the player app's "Create team". Created once; later runs
// reuse them. The users share one random password, hashed as the app hashes (argon2id) and written to a file in
// the OS temp folder (owner-only), never printed or logged.
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hash } from '@node-rs/argon2';
import type { Db } from '../db.js';
import { seasonTeams } from '../auth/season.js';
import { ACTIVE_TEAM, DEFAULT_COMPETITION } from '../game/rules.js';
import { AppError } from '../lib/errors.js';
import { MAX_TEAMS, teamNameKey } from '../shared/userteams.js';
import { createTeam } from '../userteams/save.js';
import { pick, type Random } from './decide.js';
import { FIRST_NAMES, LAST_NAMES, TEAM_FIRST, TEAM_SECOND } from './names.js';

export const SIM_USERS = 10;
export const simEmail = (n: number) => `sim${String(n).padStart(2, '0')}@example.com`;
export const SIM_EMAILS = Array.from({ length: SIM_USERS }, (_, i) => simEmail(i + 1));
/** The password file (F27_SIM_PASSWORD_FILE overrides it, so the tests never touch a real run's file). */
export const passwordFilePath = () => process.env['F27_SIM_PASSWORD_FILE'] || join(tmpdir(), 'f27-sim-password.txt');

/** The users added during a run (load-users.ts) have an address here: a reserved domain, so nothing can reach them. */
export const LOAD_DOMAIN = '@load.example.com';
export const isLoadUser = (email: string) => email.endsWith(LOAD_DOMAIN);

export interface Managers {
  /** Who manages teams: the real accounts, then the sim users. The added users are not listed (there may be 100,000): their address tells them. */
  users: number[];
  emails: string[];
  /** Sim users created by this run. */
  created: number;
  /** Teams created by this run. */
  teamsCreated: number;
  /** The password file, when this run set a new password. */
  passwordFile: string | null;
}

/** Creates the missing sim users and tops every account that can sign in up to two teams (the added users keep their one or two, and are left out). Needs Trades open. */
export async function ensureManagers(db: Db, season: string, rand: Random): Promise<Managers> {
  const existing = await db.user.findMany({ where: { email: { in: SIM_EMAILS } }, select: { email: true } });
  const missing = SIM_EMAILS.filter((e) => !existing.some((u) => u.email === e));
  let passwordFile: string | null = null;
  if (missing.length > 0) {
    // One new password for every sim user (old and new), so the file always opens all of them.
    const password = randomBytes(18).toString('base64url');
    const passwordHash = await hash(password);
    const now = new Date();
    for (const email of missing) {
      const firstName = pick(rand, FIRST_NAMES);
      const lastName = pick(rand, LAST_NAMES);
      await db.user.create({
        data: {
          email,
          name: `${firstName} ${lastName}`,
          firstName,
          lastName,
          passwordHash,
          role: 'USER',
          status: 'ACTIVE',
          emailVerifiedAt: now,
          termsAcceptedAt: now,
          roundReminders: false,
          marketingOptIn: false,
        },
      });
    }
    await db.user.updateMany({ where: { email: { in: SIM_EMAILS } }, data: { passwordHash } });
    passwordFile = passwordFilePath();
    await writeFile(passwordFile, `${password}\n`, { mode: 0o600 });
  }

  // Active admins, and active users with a verified email: the others can't sign in.
  const accounts = await db.user.findMany({
    where: { status: 'ACTIVE', email: { notIn: SIM_EMAILS }, NOT: { email: { endsWith: LOAD_DOMAIN } }, OR: [{ role: 'ADMIN' }, { emailVerifiedAt: { not: null } }] },
    orderBy: { id: 'asc' },
    select: { id: true, email: true },
  });
  const sims = await db.user.findMany({ where: { email: { in: SIM_EMAILS } }, orderBy: { email: 'asc' }, select: { id: true, email: true } });
  const managers = [...accounts, ...sims];
  const clubs = (await seasonTeams()).map((t) => t.code);
  if (clubs.length === 0) throw new Error(`Season ${season} has no clubs with a roster.`);

  let teamsCreated = 0;
  for (const user of managers) {
    const have = await db.userteam.count({ where: { ...ACTIVE_TEAM, userId: user.id, competition: DEFAULT_COMPETITION, seasonCode: season } });
    for (let n = have; n < MAX_TEAMS; n++) {
      await createWithFreeName(user.id, clubs, rand);
      teamsCreated += 1;
    }
  }
  return { users: managers.map((u) => u.id), emails: managers.map((u) => u.email), created: missing.length, teamsCreated, passwordFile };
}

/** The list without the added users: a run paused before 2026-12-27's change listed them too. */
export function withoutLoadUsers<T extends Pick<Managers, 'users' | 'emails'>>(managers: T): T {
  const own = managers.emails.map((email) => !isLoadUser(email));
  return { ...managers, users: managers.users.filter((_, i) => own[i]), emails: managers.emails.filter((_, i) => own[i]) };
}

/** The ids of this season's teams with these names (as the app compares names); an unknown name is an error. */
export async function findTeamsByName(db: Db, names: string[]): Promise<number[]> {
  const settings = await db.gameSettings.findUnique({ where: { competition: DEFAULT_COMPETITION }, select: { seasonCode: true } });
  if (!settings) throw new Error('There are no game settings yet.');
  const ids: number[] = [];
  for (const name of names) {
    const team = await db.userteam.findFirst({
      where: { ...ACTIVE_TEAM, competition: DEFAULT_COMPETITION, seasonCode: settings.seasonCode, nameKey: teamNameKey(name) },
      select: { id: true },
    });
    if (!team) throw new Error(`There is no team called "${name}".`);
    ids.push(team.id);
  }
  return ids;
}

/** "<word> <word>", with two digits after 25 tries. */
function simTeamName(rand: Random, attempt: number): string {
  const base = `${pick(rand, TEAM_FIRST)} ${pick(rand, TEAM_SECOND)}`;
  return attempt < 25 ? base : `${base} ${Math.floor(rand() * 90) + 10}`;
}

/** A new team under random names until one is free (a taken name answers 400, as in the app). */
async function createWithFreeName(userId: number, clubs: string[], rand: Random): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const name = simTeamName(rand, attempt);
    try {
      await createTeam(userId, { name, favouriteTeamCode: pick(rand, clubs) });
      return;
    } catch (err) {
      if (err instanceof AppError && err.status === 400) continue;
      throw err;
    }
  }
  throw new Error('No free team name found after 50 tries.');
}
