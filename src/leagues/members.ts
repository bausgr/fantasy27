// Creating, joining and leaving private and public leagues. Every write runs in one transaction: an advisory lock per
// user (so both of a user's teams, or two tabs, wait for each other), then the league's row FOR UPDATE (several: in the
// order of their ids). Never the team's row: f27_rank holds those while a Turn is completed, and joining would wait.
import { randomInt } from 'node:crypto';
import { prisma, type DbClient } from '../db.js';
import type { League, LeagueMember } from '../generated/prisma/client.js';
import { ACTIVE_TEAM, DEFAULT_COMPETITION } from '../game/rules.js';
import { Conflict, NotFound, Validation } from '../lib/errors.js';
import { isUniqueError } from '../lib/http.js';
import { CODE_ALPHABET, CODE_LENGTH, CREATED_PER_TEAM, formatCode, LEAGUES_PER_TEAM, normalizeCode, type CreateLeague, type JoinLeague } from '../shared/leagues.js';
import { teamNameKey } from '../shared/userteams.js';
import { currentSeason, fillPointsBefore, seasonRounds, startableRounds } from './rounds.js';

/** First key of the per-user lock: two-number advisory locks never meet the one-number ones (tick, delete team). */
const USER_LOCK_KEY = 4_627_003;

/** The same answer for a wrong code and for a private, hidden, deleted or unknown league, so nothing is given away. */
export class LeagueNotFound extends NotFound {
  constructor() {
    super('No league found.');
  }
}

export const NAME_TAKEN = 'This name is taken. Try another one.';
export const ROUND_STARTED = 'Pick a Round that hasn\'t started.';

export async function lockUser(tx: DbClient, userId: number): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${USER_LOCK_KEY}::int, ${userId}::int)`;
}

/** The league as it is once its row is locked; 404 when it is gone. */
export async function lockLeague(tx: DbClient, leagueId: number): Promise<League> {
  await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId}::int FOR UPDATE`;
  const league = await tx.league.findUnique({ where: { id: leagueId } });
  if (!league || league.deletedAt) throw new LeagueNotFound();
  return league;
}

export const newJoinCode = () => Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

/** Is a public league's name free this season? The unique index decides in a race (isUniqueError). */
export async function publicNameTaken(db: DbClient, seasonCode: string, nameKey: string, exceptId?: number): Promise<boolean> {
  const found = await db.league.findFirst({
    where: { competition: DEFAULT_COMPETITION, seasonCode, nameKey, visibility: 'PUBLIC', deletedAt: null, ...(exceptId !== undefined && { id: { not: exceptId } }) },
    select: { id: true },
  });
  return found !== null;
}

/** The user's own, saved team of this season with room for one more league. */
async function teamToEnter(tx: DbClient, userId: number, teamId: number, seasonCode: string, creating: boolean): Promise<number> {
  const team = await tx.userteam.findFirst({ where: { id: teamId, userId, competition: DEFAULT_COMPETITION, seasonCode, ...ACTIVE_TEAM }, select: { id: true, firstSavedAt: true } });
  if (!team) throw new NotFound('Team not found.');
  if (team.firstSavedAt === null) throw new Conflict('Save your team first, then join a league.');
  const memberships = await tx.leagueMember.findMany({ where: { userteamId: team.id, leftAt: null }, select: { createdLeague: true } });
  if (memberships.length >= LEAGUES_PER_TEAM) throw new Conflict(`Your team is already in ${LEAGUES_PER_TEAM} leagues.`);
  if (creating && memberships.filter((m) => m.createdLeague).length >= CREATED_PER_TEAM) throw new Conflict(`Your team has already created ${CREATED_PER_TEAM} leagues.`);
  return team.id;
}

const SEASON_OVER = 'The season is over.';

export async function createLeague(userId: number, body: CreateLeague): Promise<{ id: number; code: string | null }> {
  const code = body.visibility === 'PRIVATE' ? newJoinCode() : null;
  const nameKey = teamNameKey(body.name);
  try {
    return await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId);
      const { seasonCode, currentNumber } = await currentSeason(tx);
      const teamId = await teamToEnter(tx, userId, body.teamId, seasonCode, true);
      const rounds = await seasonRounds(tx, seasonCode);
      if (rounds.at(-1)?.status === 'COMPLETED') throw new Conflict(SEASON_OVER);
      const first = startableRounds(rounds, currentNumber).find((r) => r.number === body.firstRound);
      if (!first) throw new Validation({ firstRound: [ROUND_STARTED] });
      if (body.visibility === 'PUBLIC' && (await publicNameTaken(tx, seasonCode, nameKey))) throw new Validation({ name: [NAME_TAKEN] });
      const league = await tx.league.create({
        data: {
          competition: DEFAULT_COMPETITION,
          seasonCode,
          name: body.name,
          nameKey,
          visibility: body.visibility,
          ownerUserId: userId,
          firstRoundId: first.id,
          maxTeams: body.maxTeams,
          memberCount: 1,
          joinCode: code,
          members: { create: { userteamId: teamId, userId, createdLeague: true } },
        },
        select: { id: true },
      });
      await fillPointsBefore(tx, league.id);
      return { id: league.id, code: code && formatCode(code) };
    });
  } catch (err) {
    // Someone else took the public name in the same moment. (Two equal codes: 32^10 of them.)
    if (isUniqueError(err) && body.visibility === 'PUBLIC') throw new Validation({ name: [NAME_TAKEN] });
    throw err;
  }
}

export async function joinLeague(userId: number, body: JoinLeague): Promise<{ id: number }> {
  return prisma.$transaction(async (tx) => {
    await lockUser(tx, userId);
    const { seasonCode } = await currentSeason(tx);
    const teamId = await teamToEnter(tx, userId, body.teamId, seasonCode, false);
    const code = body.code === undefined ? null : normalizeCode(body.code);
    if (body.code !== undefined && code === null) throw new LeagueNotFound();
    const found = await tx.league.findFirst({ where: code !== null ? { joinCode: code } : { id: body.leagueId ?? 0 }, select: { id: true } });
    if (!found) throw new LeagueNotFound();
    // Checked on the locked row: the code may have changed, or the admin hidden the league, a moment ago.
    const league = await lockLeague(tx, found.id);
    const open = code !== null ? league.joinCode === code : league.visibility === 'PUBLIC' && league.hiddenAt === null;
    if (!open || league.seasonCode !== seasonCode) throw new LeagueNotFound();
    const before = await tx.leagueMember.findMany({ where: { leagueId: league.id, userId }, select: { leftAt: true, removedAt: true } });
    if (before.some((m) => m.leftAt === null)) throw new Conflict('One of your teams is already in this league.');
    if (before.some((m) => m.removedAt !== null)) throw new Conflict('You can\'t join this league again.');
    if (league.maxTeams !== null && league.memberCount >= league.maxTeams) throw new Conflict('The league is full.');
    if ((await seasonRounds(tx, seasonCode)).at(-1)?.status === 'COMPLETED') throw new Conflict(SEASON_OVER);
    await tx.leagueMember.create({ data: { leagueId: league.id, userteamId: teamId, userId } });
    await tx.league.update({ where: { id: league.id }, data: { memberCount: { increment: 1 } } });
    await fillPointsBefore(tx, league.id);
    return { id: league.id };
  });
}

/**
 * Ends one stay in a locked league. When the owner goes, the member who joined first takes over; when nobody is left,
 * the league is deleted.
 */
async function detach(tx: DbClient, league: League, member: LeagueMember, removed: boolean): Promise<void> {
  const now = new Date();
  await tx.leagueMember.update({ where: { id: member.id }, data: { leftAt: now, removedAt: removed ? now : null } });
  const next = await tx.leagueMember.findFirst({ where: { leagueId: league.id, leftAt: null }, orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }], select: { userId: true } });
  await tx.league.update({
    where: { id: league.id },
    data: {
      memberCount: { decrement: 1 },
      ...(next === null ? { deletedAt: now, ownerUserId: null } : member.userId === league.ownerUserId && { ownerUserId: next.userId }),
    },
  });
}

/** The member's own team leaves, or the owner removes someone else's. Anyone else gets 404. */
export async function leaveLeague(userId: number, leagueId: number, memberId: number): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId);
    const league = await lockLeague(tx, leagueId);
    const member = await tx.leagueMember.findFirst({ where: { id: memberId, leagueId, leftAt: null } });
    if (!member || (member.userId !== userId && league.ownerUserId !== userId)) throw new LeagueNotFound();
    await detach(tx, league, member, member.userId !== userId);
  });
}

/** Every league of a team that is being deleted, or of a user whose account is. The caller has called lockUser. */
export async function leaveAllLeagues(tx: DbClient, who: { userId: number } | { userteamId: number }): Promise<void> {
  const stays = await tx.leagueMember.findMany({ where: { ...who, leftAt: null }, orderBy: { leagueId: 'asc' }, select: { id: true, leagueId: true } });
  for (const stay of stays) {
    const league = await lockLeague(tx, stay.leagueId);
    // Read again under the lock: the owner may have removed the team meanwhile.
    const member = await tx.leagueMember.findFirst({ where: { id: stay.id, leftAt: null } });
    if (member) await detach(tx, league, member, false);
  }
}
