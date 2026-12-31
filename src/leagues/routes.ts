// /api/leagues and /api/public/leagues: private and public leagues for the player app. HTTP only: the rules are in
// members.ts, manage.ts and standings.ts. A public league can be read signed out; every write needs a session, and what
// isn't the user's answers 404. During a season simulation leagues can only be read.
import { Router, type Request } from 'express';
import { z } from 'zod';
import { optionalUser, requireAuth } from '../auth/middleware.js';
import { prisma } from '../db.js';
import { notDuringSimulation } from '../game/sim-view.js';
import { parseOrThrow, Unauthorized } from '../lib/errors.js';
import { idParam } from '../lib/http.js';
import { createLeagueSchema, joinLeagueSchema, updateLeagueSchema } from '../shared/leagues.js';
import { deleteLeague, newCode, updateLeague } from './manage.js';
import { createLeague, joinLeague, LeagueNotFound, leaveLeague } from './members.js';
import { currentSeason, seasonRounds, startableRounds } from './rounds.js';
import { leagueView, publicLeagues } from './standings.js';

export const publicLeaguesRouter = Router();
export const leaguesRouter = Router();

const write = [requireAuth, notDuringSimulation('Leagues can be changed')];

/** LIKE wildcards and the escape character are dropped, as in Rankings. */
const searchText = z
  .string()
  .max(30)
  .optional()
  .transform((v) => v?.replace(/[%_\\]/g, '').trim() || undefined);
const page = z.coerce.number().int().min(1).max(10_000).default(1);
/** The page knows a signed-in player: an expired access token then answers 401, so the client refreshes the session instead of
 * showing the player as a visitor (a member would read "No league found" for a private league). */
const signedIn = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');
const listQuery = z.object({ signedIn, q: searchText, hideFull: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'), page });
const viewQuery = z.object({ signedIn, scope: z.enum(['total', 'round']).default('total'), round: z.coerce.number().int().min(1).max(99).optional(), q: searchText, page });

async function viewer(req: Request, expected: boolean): Promise<number | null> {
  const user = await optionalUser(req);
  if (!user && expected) throw new Unauthorized();
  return user?.id ?? null;
}

function leagueId(req: Request, name = 'id'): number {
  const id = idParam.safeParse(req.params[name]);
  if (!id.success) throw new LeagueNotFound();
  return id.data;
}

publicLeaguesRouter.get('/leagues', async (req, res) => {
  const { signedIn, q, hideFull, page } = parseOrThrow(listQuery, req.query, 'Invalid leagues query.');
  res.json(await publicLeagues({ search: q, hideFull, page }, await viewer(req, signedIn)));
});

/** The Rounds a new league may start in, the next one first. */
leaguesRouter.get('/options', requireAuth, async (_req, res) => {
  const { seasonCode, currentNumber } = await currentSeason(prisma);
  res.json({ rounds: startableRounds(await seasonRounds(prisma, seasonCode), currentNumber).map((r) => r.number) });
});

leaguesRouter.post('/', ...write, async (req, res) => {
  res.status(201).json(await createLeague(req.user!.id, parseOrThrow(createLeagueSchema, req.body ?? {})));
});

leaguesRouter.post('/join', ...write, async (req, res) => {
  const body = parseOrThrow(joinLeagueSchema, req.body ?? {});
  try {
    res.json(await joinLeague(req.user!.id, body));
  } catch (err) {
    // Counted by the limiter in createApp().
    if (body.code !== undefined && err instanceof LeagueNotFound) res.locals.wrongCode = true;
    throw err;
  }
});

leaguesRouter.get('/:id', async (req, res) => {
  const id = leagueId(req);
  const { signedIn, q, ...query } = parseOrThrow(viewQuery, req.query, 'Invalid league query.');
  res.json(await leagueView(id, await viewer(req, signedIn), { ...query, search: q }));
});

leaguesRouter.patch('/:id', ...write, async (req, res) => {
  await updateLeague(req.user!.id, leagueId(req), parseOrThrow(updateLeagueSchema, req.body ?? {}));
  res.status(204).end();
});

leaguesRouter.post('/:id/new-code', ...write, async (req, res) => {
  res.json(await newCode(req.user!.id, leagueId(req)));
});

leaguesRouter.delete('/:id/members/:memberId', ...write, async (req, res) => {
  await leaveLeague(req.user!.id, leagueId(req), leagueId(req, 'memberId'));
  res.status(204).end();
});

leaguesRouter.delete('/:id', ...write, async (req, res) => {
  await deleteLeague(req.user!.id, leagueId(req));
  res.status(204).end();
});
