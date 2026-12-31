// What a league's owner may change (settings, a new code, delete) and what the admin may (rename, hide, delete).
import { prisma, type DbClient } from '../db.js';
import type { League, Prisma } from '../generated/prisma/client.js';
import { Conflict, Validation } from '../lib/errors.js';
import { isUniqueError } from '../lib/http.js';
import { formatCode, type UpdateLeague } from '../shared/leagues.js';
import { teamNameKey } from '../shared/userteams.js';
import { LeagueNotFound, lockLeague, NAME_TAKEN, newJoinCode, publicNameTaken, ROUND_STARTED } from './members.js';
import { currentSeason, fillPointsBefore, hasStarted, seasonRounds, startableRounds } from './rounds.js';

async function ownLeague(tx: DbClient, userId: number, leagueId: number): Promise<League> {
  const league = await lockLeague(tx, leagueId);
  if (league.ownerUserId !== userId) throw new LeagueNotFound();
  return league;
}

async function rename(tx: DbClient, league: League, name: string): Promise<{ name: string; nameKey: string }> {
  const nameKey = teamNameKey(name);
  if (league.visibility === 'PUBLIC' && (await publicNameTaken(tx, league.seasonCode, nameKey, league.id))) throw new Validation({ name: [NAME_TAKEN] });
  return { name, nameKey };
}

/** A name taken in the same moment by someone else: the unique index refuses it. */
async function nameRace(run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (err) {
    if (isUniqueError(err)) throw new Validation({ name: [NAME_TAKEN] });
    throw err;
  }
}

export const updateLeague = (userId: number, leagueId: number, body: UpdateLeague): Promise<void> =>
  nameRace(() =>
    prisma.$transaction(async (tx) => {
      const league = await ownLeague(tx, userId, leagueId);
      const data: Prisma.LeagueUncheckedUpdateInput = {};
      if (body.name !== undefined) Object.assign(data, await rename(tx, league, body.name));
      if (body.maxTeams !== undefined) {
        if (body.maxTeams !== null && body.maxTeams < league.memberCount) throw new Validation({ maxTeams: [`The league has ${league.memberCount} teams already.`] });
        data.maxTeams = body.maxTeams;
      }
      let moved = false;
      if (body.firstRound !== undefined) {
        const { currentNumber } = await currentSeason(tx);
        const rounds = await seasonRounds(tx, league.seasonCode);
        const now = rounds.find((r) => r.id === league.firstRoundId);
        if (now?.number !== body.firstRound) {
          if (!now || hasStarted(now, currentNumber)) throw new Conflict('The league has started.');
          const next = startableRounds(rounds, currentNumber).find((r) => r.number === body.firstRound);
          if (!next) throw new Validation({ firstRound: [ROUND_STARTED] });
          data.firstRoundId = next.id;
          moved = true;
        }
      }
      await tx.league.update({ where: { id: league.id }, data });
      if (moved) {
        await tx.leagueMember.updateMany({ where: { leagueId: league.id, leftAt: null }, data: { pointsBefore: null } });
        await fillPointsBefore(tx, league.id);
      }
    }),
  );

/** A new code: the old one stops working, the members stay. */
export async function newCode(userId: number, leagueId: number): Promise<{ code: string }> {
  const code = newJoinCode();
  await prisma.$transaction(async (tx) => {
    const league = await ownLeague(tx, userId, leagueId);
    if (league.visibility !== 'PRIVATE') throw new LeagueNotFound();
    await tx.league.update({ where: { id: league.id }, data: { joinCode: code } });
  });
  return { code: formatCode(code) };
}

/** Closes the league: the rows stay, nobody sees it any more, and its teams have a free place again. */
async function close(tx: DbClient, league: League): Promise<void> {
  const now = new Date();
  await tx.leagueMember.updateMany({ where: { leagueId: league.id, leftAt: null }, data: { leftAt: now } });
  await tx.league.update({ where: { id: league.id }, data: { deletedAt: now, ownerUserId: null, memberCount: 0 } });
}

export const deleteLeague = (userId: number, leagueId: number): Promise<void> =>
  prisma.$transaction(async (tx) => close(tx, await ownLeague(tx, userId, leagueId)));

export const adminUpdateLeague = (leagueId: number, body: { name?: string; hidden?: boolean }): Promise<void> =>
  nameRace(() =>
    prisma.$transaction(async (tx) => {
      const league = await lockLeague(tx, leagueId);
      if (body.hidden !== undefined && league.visibility !== 'PUBLIC') throw new Conflict('Only a public league can be hidden.');
      await tx.league.update({
        where: { id: league.id },
        data: {
          ...(body.name !== undefined && (await rename(tx, league, body.name))),
          ...(body.hidden !== undefined && { hiddenAt: body.hidden ? (league.hiddenAt ?? new Date()) : null }),
        },
      });
    }),
  );

export const adminDeleteLeague = (leagueId: number): Promise<void> => prisma.$transaction(async (tx) => close(tx, await lockLeague(tx, leagueId)));
