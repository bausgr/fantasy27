import 'dotenv/config';
import cookieParser from 'cookie-parser';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { authRouter } from './auth/routes.js';
import { dashboardRouter } from './dashboard/routes.js';
import { newsRouter, prizesRouter } from './game/content-routes.js';
import { gamePlayersRouter } from './game/players-routes.js';
import { roundsRouter, turnsRouter } from './game/rounds-routes.js';
import { gameSettingsRouter } from './game/settings-routes.js';
import { gamesRouter } from './games/routes.js';
import { jobsRouter } from './jobs/routes.js';
import { AppError } from './lib/errors.js';
import { createLimiter, csrfProtection, issueCsrfCookie, securityHeaders } from './lib/security.js';
import { playersRouter } from './players/routes.js';
import { rostersRouter } from './rosters/routes.js';
import { statLinesRouter } from './stat-lines/routes.js';
import { teamsRouter } from './teams/routes.js';
import { usersRouter } from './users/routes.js';

export interface AppOptions {
  /** Mounts the Vue app (Vite middleware in development, the built files in production). */
  frontend?: (app: Express) => void;
  /** Development CSP (Vite injects styles and opens a HMR websocket). */
  dev?: boolean;
}

/** Builds the Express app without listening, so tests can start it on a random port. */
export function createApp(options: AppOptions = {}) {
  const app = express();

  // On Vercel the edge overwrites X-Forwarded-For with the real client IP, so trust exactly one hop
  // (req.ip then keys the rate limiters per visitor). Elsewhere stay off so the header can't be spoofed.
  if (process.env.VERCEL) app.set('trust proxy', 1);

  app.use(securityHeaders({ dev: options.dev }));
  // Limiters run before body parsing and the CSRF check, so malformed, oversized or forged
  // requests are throttled too.
  app.use('/api', createLimiter({ name: 'api', windowMs: 60_000, limit: 300 }));
  app.use(
    '/api/auth/login',
    createLimiter({
      name: 'login',
      windowMs: 15 * 60_000,
      limit: 10,
      message: 'Too many sign-in attempts. Try again in 15 minutes.',
    }),
  );
  app.use('/api/auth/refresh', createLimiter({ name: 'refresh', windowMs: 60_000, limit: 30 }));
  // API responses carry session data: never let a shared cache store them.
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(issueCsrfCookie);
  app.use('/api', csrfProtection);

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/auth', authRouter);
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
