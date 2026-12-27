// The users Chris adds to a paused season simulation (2026-12-27), a number of his choice each Round and up to 100,000 at
// once, to see how the app copes with more data. Everything about them is random, from node:crypto and not from the run's
// seed, so the other teams' decisions stay repeatable. They are written in batches, not through Sign up and Create team:
// one hash and a few queries per user would take an hour for 100,000 of them. All users added together share one random
// password, hashed as the app hashes (argon2id); the plain one is only in a file in the OS temp folder (owner-only), never
// printed, logged or returned. Their addresses are on a reserved domain and they get no emails.
import { randomBytes, randomInt } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { hash } from '@node-rs/argon2';
import { seasonTeams } from '../auth/season.js';
import type { Db } from '../db.js';
import { effectiveStatus } from '../engine/status.js';
import { ACTIVE_TEAM, DEFAULT_COMPETITION } from '../game/rules.js';
import { loadGameSettings } from '../game/settings-routes.js';
import { isUniqueError } from '../lib/http.js';
import { COUNTRY_CODES } from '../shared/countries.js';
import { MAX_TEAMS, teamNameKey } from '../shared/userteams.js';
import { CREATE_CLOSED } from '../userteams/save.js';
import { lateJoin } from '../userteams/state.js';
import { pick, type Random } from './decide.js';
import { LOAD_DOMAIN, passwordFilePath } from './managers.js';
import { FIRST_NAMES, LAST_NAMES, LOAD_TEAM_FIRST, LOAD_TEAM_SECOND } from './names.js';

/** The most users one addition takes (the panel's field). */
export const MAX_NEW_USERS = 100_000;
/** Users written in one transaction. */
export const USER_BATCH = 500;

/** One "email,password" line per added user, next to the sim users' password file. */
export const loadUsersFilePath = () => join(dirname(passwordFilePath()), 'f27-load-users.txt');

const random: Random = () => randomInt(2 ** 32) / 2 ** 32;

/** "<word> <word> <number>": about 36 million names of at most 24 characters. */
const loadTeamName = () => `${pick(random, LOAD_TEAM_FIRST)} ${pick(random, LOAD_TEAM_SECOND)} ${randomInt(10, 10_000)}`;

/** `count` different names, by their key, that no team of the season has. */
async function freeNames(db: Db, seasonCode: string, count: number): Promise<{ name: string; nameKey: string }[]> {
  const free = new Map<string, string>();
  while (free.size < count) {
    const tried = new Map<string, string>();
    while (free.size + tried.size < count) {
      const name = loadTeamName();
      const key = teamNameKey(name);
      if (!free.has(key)) tried.set(key, name);
    }
    const taken = await db.userteam.findMany({
      where: { ...ACTIVE_TEAM, competition: DEFAULT_COMPETITION, seasonCode, nameKey: { in: [...tried.keys()] } },
      select: { nameKey: true },
    });
    for (const { nameKey } of taken) tried.delete(nameKey);
    for (const [key, name] of tried) free.set(key, name);
  }
  return [...free].map(([nameKey, name]) => ({ name, nameKey }));
}

/**
 * Creates `count` users with one or two new, empty teams each, at today's late-join budget. `added` hears of every
 * batch once it is written: a batch is there completely or not at all. Needs Trades open.
 */
export async function addLoadUsers(db: Db, count: number, added: (users: number, teams: number) => Promise<void>): Promise<void> {
  const clubs = (await seasonTeams()).map((t) => t.code);
  if (clubs.length === 0) throw new Error('The season has no clubs with a roster.');
  const settings = await loadGameSettings();
  if (effectiveStatus(settings) !== 'TRADES_OPEN') throw new Error(CREATE_CLOSED);
  const { seasonCode } = settings;
  const { budget } = await lateJoin(settings);
  const password = randomBytes(18).toString('base64url');
  const passwordHash = await hash(password);

  for (let done = 0; done < count; done += USER_BATCH) {
    const now = new Date();
    const people = Array.from({ length: Math.min(USER_BATCH, count - done) }, () => {
      const firstName = pick(random, FIRST_NAMES);
      const lastName = pick(random, LAST_NAMES);
      return {
        email: `${firstName}.${lastName}.${randomBytes(8).toString('hex')}`.toLowerCase() + LOAD_DOMAIN,
        name: `${firstName} ${lastName}`,
        firstName,
        lastName,
        countryCode: pick(random, COUNTRY_CODES),
        favouriteTeamCode: pick(random, clubs),
        passwordHash,
        role: 'USER' as const,
        status: 'ACTIVE' as const,
        emailVerifiedAt: now,
        termsAcceptedAt: now,
        roundReminders: false,
        marketingOptIn: false,
      };
    });
    // Before the users exist: nobody is ever there without a line in the file.
    await appendFile(loadUsersFilePath(), people.map((p) => `${p.email},${password}\n`).join(''), { mode: 0o600 });
    const teamsOf = people.map(() => randomInt(1, MAX_TEAMS + 1));
    const teams = teamsOf.reduce((sum, n) => sum + n, 0);

    const write = async () => {
      const names = await freeNames(db, seasonCode, teams);
      await db.$transaction(
        async (tx) => {
          const users = await tx.user.createManyAndReturn({ data: people, select: { id: true } });
          await tx.userteam.createMany({
            data: users.flatMap(({ id: userId }, i) =>
              Array.from({ length: teamsOf[i]! }, (_, n) => ({
                competition: DEFAULT_COMPETITION,
                seasonCode,
                userId,
                teamNumber: n + 1,
                ...names.pop()!,
                favouriteTeamCode: pick(random, clubs),
                budget,
                bank: budget,
              })),
            ),
          });
        },
        { timeout: 60_000 },
      );
    };
    // Someone may take one of the names in between: the whole batch is tried again with others.
    await write().catch((err: unknown) => {
      if (isUniqueError(err)) return write();
      throw err;
    });
    await added(people.length, teams);
  }
}
