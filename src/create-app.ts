import 'dotenv/config';
import cookieParser from 'cookie-parser';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { accountRouter } from './account/routes.js';
import { accountFlowsRouter } from './auth/account-flows.js';
import { googleRouter } from './auth/google.js';
import { sessionUserKey } from './auth/middleware.js';
import { authRouter } from './auth/routes.js';
import { contactMessagesRouter } from './content/messages-routes.js';
import { contentSectionsRouter } from './content/sections-routes.js';
import { dashboardRouter } from './dashboard/routes.js';
import { engineAdminRouter } from './engine/admin-routes.js';
import { cronRouter } from './engine/cron-routes.js';
import { syncAdminRouter } from './engine/sync-routes.js';
import { newsRouter, prizesRouter } from './game/content-routes.js';
import { gamePlayersRouter } from './game/players-routes.js';
import { roundsRouter, turnsRouter } from './game/rounds-routes.js';
import { gameSettingsRouter } from './game/settings-routes.js';
import { gamesRouter } from './games/routes.js';
import { injuriesAdminRouter } from './injuries/admin-routes.js';
import { jobsRouter } from './jobs/routes.js';
import { adminLeaguesRouter } from './leagues/admin-routes.js';
import { leaguesRouter, publicLeaguesRouter } from './leagues/routes.js';
import { baseUrl } from './lib/app-url.js';
import { assertEmailConfig } from './lib/email/index.js';
import { AppError } from './lib/errors.js';
import { accountLimitKey, createLimiter, csrfProtection, issueCsrfCookie, securityHeaders } from './lib/security.js';
import { playersRouter } from './players/routes.js';
import { publicContactRouter } from './public/contact-routes.js';
import { publicGameRouter } from './public/game-routes.js';
import { marketRouter } from './public/market-routes.js';
import { rankingsRouter } from './public/rankings-routes.js';
import { statsRouter } from './public/stats-routes.js';
import { publicRouter } from './public/routes.js';
import { rostersRouter } from './rosters/routes.js';
import { MAX_BODY_BYTES } from './shared/limits.js';
import { statLinesRouter } from './stat-lines/routes.js';
import { teamsRouter } from './teams/routes.js';
import { usersRouter } from './users/routes.js';
import { simulationRouter } from './sim/admin-routes.js';
import { adminUserteamsRouter } from './userteams/admin-routes.js';
import { userteamsRouter } from './userteams/routes.js';
import { teamViewRouter } from './userteams/view-routes.js';

export interface AppOptions {
  /** Mounts the Vue app (Vite middleware in development, the built files in production). */
  frontend?: (app: Express) => void;
  /** Development CSP (Vite injects styles and opens a HMR websocket). */
  dev?: boolean;
}

/** Builds the Express app without listening, so tests can start it on a random port. */
export function createApp(options: AppOptions = {}) {
  // Fail at startup, not on the first email: production needs BASE_URL (https) and Brevo.
  baseUrl();
  assertEmailConfig();

  const app = express();

  // On Vercel the edge overwrites X-Forwarded-For with the real client IP, so trust exactly one hop
  // (req.ip then keys the rate limiters per visitor). Elsewhere the Nuxt app in front proxies /api from the
  // same machine: trust X-Forwarded-For only when the connection comes from loopback, so a remote client
  // can't spoof it.
  app.set('trust proxy', process.env.VERCEL ? 1 : 'loopback');

  app.use(securityHeaders({ dev: options.dev }));
  // Limiters run before body parsing and the CSRF check, so malformed, oversized or forged
  // requests are throttled too. A stalled Redis must not take the whole app down: the general limiters and the
  // session refresh then count in memory (memoryFallback); sign-in, sign-up, email and password limits refuse.
  // Routes with a stricter limiter of their own (below) don't also count against the global one: one Redis round
  // trip per request instead of two. Marked with the same path lists the limiters are mounted on, so Express's
  // matching (case, trailing slash, sub-paths) decides both alike.
  const MARKET_PATHS = ['/api/public/market', '/api/public/players'];
  const RANKINGS_PATHS = ['/api/public/rankings', '/api/userteam-views'];
  const STATS_PATHS = ['/api/public/stats', '/api/public/standings', '/api/public/schedule'];
  const CRON_PATHS = ['/api/cron'];
  const EDIT_PATHS = ['/api/userteams/:id/draft', '/api/userteams/:id/save'];
  const LEAGUES_PATHS = ['/api/leagues', '/api/public/leagues'];
  app.use([...LEAGUES_PATHS, ...MARKET_PATHS, ...RANKINGS_PATHS, ...STATS_PATHS, ...CRON_PATHS, ...EDIT_PATHS], (_req, res, next) => {
    res.locals.ownLimiter = true;
    next();
  });
  app.use('/api', createLimiter({ name: 'api', windowMs: 60_000, limit: 300, memoryFallback: true, skip: (_req, res) => res.locals.ownLimiter === true }));
  // One limiter (one counter per IP) for password sign-in and finishing a Google sign-up.
  app.use(
    ['/api/auth/login', '/api/auth/google/complete'],
    createLimiter({
      name: 'login',
      windowMs: 15 * 60_000,
      limit: 10,
      message: 'Too many sign-in attempts. Try again in 15 minutes.',
    }),
  );
  app.use('/api/auth/refresh', createLimiter({ name: 'refresh', windowMs: 60_000, limit: 120, memoryFallback: true }));
  const QUARTER = 15 * 60_000;
  app.use('/api/auth/signup', createLimiter({ name: 'signup', windowMs: 60 * 60_000, limit: 5, message: 'Too many sign-ups from here. Try again in an hour.' }));
  app.use(
    ['/api/auth/resend-verification', '/api/auth/forgot'],
    createLimiter({ name: 'email-links', windowMs: QUARTER, limit: 5, message: 'Too many emails asked for. Try again in 15 minutes.' }),
  );
  app.use(['/api/auth/verify', '/api/auth/reset'], createLimiter({ name: 'links', windowMs: QUARTER, limit: 20 }));
  // Prefix match: also covers /google/callback, /google/pending and /google/complete.
  app.use('/api/auth/google', createLimiter({ name: 'google', windowMs: QUARTER, limit: 20 }));
  app.use(
    '/api/public/contact',
    createLimiter({ name: 'contact', windowMs: 60 * 60_000, limit: 5, message: 'Too many messages from here. Try again in an hour.' }),
  );
  // Creating teams (at most 2 per user and season): stops create-and-delete spam.
  app.post('/api/userteams', createLimiter({ name: 'userteam-create', windowMs: 60 * 60_000, limit: 10, message: 'Too many teams created from here. Try again in an hour.' }));
  // The market and player cards are public and read the season's stats on a cache miss: 60 a minute per IP
  // (the builder loads the market once and a card per click).
  app.use(MARKET_PATHS, createLimiter({ name: 'market', windowMs: 60_000, limit: 60, memoryFallback: true }));
  // Rankings (public, a search box) and team views: 60 a minute per IP; the cron tick: 10 a minute.
  app.use(RANKINGS_PATHS, createLimiter({ name: 'rankings', windowMs: 60_000, limit: 60, memoryFallback: true }));
  // Stats, Standings and Schedule (public; the season stats payload is the heaviest build on a cache miss): 60 a
  // minute per IP. A page reads each once, and the stats store keeps its copy fresh for 60 s.
  app.use(STATS_PATHS, createLimiter({ name: 'stats', windowMs: 60_000, limit: 60, memoryFallback: true }));
  // Private and public leagues (a public list with a search box): 60 a minute per IP.
  app.use(LEAGUES_PATHS, createLimiter({ name: 'leagues', windowMs: 60_000, limit: 60, memoryFallback: true }));
  app.use(CRON_PATHS, createLimiter({ name: 'cron', windowMs: 60_000, limit: 10 }));
  // Drafts are sent at most once a second while a player edits; saves are rare. One counter for both.
  app.use(EDIT_PATHS, createLimiter({ name: 'userteam-edit', windowMs: 60_000, limit: 120, memoryFallback: true }));
  // API responses carry session data: never let a shared cache store them.
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: MAX_BODY_BYTES }));
  // Per account, after body parsing (it needs the email): 20 wrong passwords an hour for one email, whatever the
  // IP, so guessing spread over many addresses is slowed too. Only 401s count: signing in successfully never uses
  // up the allowance. The key is a hash: no email in Redis.
  app.post(
    '/api/auth/login',
    createLimiter({
      name: 'login-account',
      windowMs: 60 * 60_000,
      limit: 20,
      key: accountLimitKey,
      skip: (req) => accountLimitKey(req) === '',
      countStatus: 401,
      message: 'Too many sign-in attempts for this account. Try again in an hour.',
    }),
  );
  app.use(cookieParser());
  app.use(issueCsrfCookie);
  app.use('/api', csrfProtection);
  // Per user, after cookies: 10 wrong current passwords in 15 minutes, one counter for changing the password and
  // deleting the account, so a stolen session can't be used to guess the password. Other form errors don't count.
  const passwordCheckLimiter = createLimiter({
    name: 'password-check',
    windowMs: QUARTER,
    limit: 10,
    key: sessionUserKey,
    skip: (req) => sessionUserKey(req) === '',
    countIf: (res) => res.locals.wrongPassword === true,
    message: 'Too many wrong passwords. Try again in 15 minutes.',
  });
  app.post('/api/account/password', passwordCheckLimiter);
  app.delete('/api/account', passwordCheckLimiter);

  // Leagues, per user: 5 new ones an hour, and 10 wrong codes in 15 minutes, so codes can't be guessed.
  const signedOut = (req: Request) => sessionUserKey(req) === '';
  app.post('/api/leagues', createLimiter({ name: 'league-create', windowMs: 60 * 60_000, limit: 5, key: sessionUserKey, skip: signedOut, message: 'Too many new leagues. Try again in an hour.' }));
  app.post(
    '/api/leagues/join',
    createLimiter({
      name: 'league-code',
      windowMs: QUARTER,
      limit: 10,
      key: sessionUserKey,
      skip: signedOut,
      countIf: (res) => res.locals.wrongCode === true,
      message: 'Too many wrong codes. Try again in 15 minutes.',
    }),
  );

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/auth', accountFlowsRouter);
  app.use('/api/auth', googleRouter);
  app.use('/api/account', accountRouter);
  app.use('/api/public', publicRouter);
  app.use('/api/public', publicGameRouter);
  app.use('/api/public', publicContactRouter);
  app.use('/api/public', marketRouter);
  app.use('/api/public', rankingsRouter);
  app.use('/api/public', statsRouter);
  app.use('/api/public', publicLeaguesRouter);
  app.use('/api/leagues', leaguesRouter);
  app.use('/api/admin-leagues', adminLeaguesRouter);
  app.use('/api/userteam-views', teamViewRouter);
  app.use('/api/cron', cronRouter);
  app.use('/api/userteams', userteamsRouter);
  app.use('/api/users', usersRouter);
  app.use('/api', dashboardRouter);
  app.use('/api/teams', teamsRouter);
  app.use('/api/players', playersRouter);
  app.use('/api/rosters', rostersRouter);
  app.use('/api/games', gamesRouter);
  app.use('/api/stat-lines', statLinesRouter);
  app.use('/api/game-settings', gameSettingsRouter);
  app.use('/api/rounds', roundsRouter);
  app.use('/api/turns', turnsRouter);
  app.use('/api/game-players', gamePlayersRouter);
  app.use('/api/news', newsRouter);
  app.use('/api/prizes', prizesRouter);
  app.use('/api/jobs', jobsRouter);
  app.use('/api/contact-messages', contactMessagesRouter);
  app.use('/api/content-sections', contentSectionsRouter);
  app.use('/api/admin-userteams', adminUserteamsRouter);
  app.use('/api/engine', engineAdminRouter);
  app.use('/api/euroleague-sync', syncAdminRouter);
  app.use('/api/injuries', injuriesAdminRouter);
  app.use('/api/simulation', simulationRouter);

  // Unknown API routes return JSON, not the static 404 page.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  options.frontend?.(app);

  // Express 5 forwards rejected async handlers here.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    // Typed errors from route handlers (NotFound, Conflict, Forbidden, Validation).
    if (err instanceof AppError) {
      res.status(err.status).json(err.body());
      return;
    }
    // Body-parser errors (malformed JSON, body too large) carry their own 4xx status.
    const status = (err as { status?: number }).status;
    if (status && status >= 400 && status < 500) {
      res.status(status).json({ error: 'Invalid request body.' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Something went wrong.' });
  });

  return app;
}
