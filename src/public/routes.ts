// Public, read-only data for the signed-out pages (/api/public). No auth, cached.
import { Router } from 'express';
import { googleConfig } from '../auth/google.js';
import { seasonTeams } from '../auth/season.js';

export const publicRouter = Router();

/** Current-season teams for the favourite-team select. */
publicRouter.get('/teams', async (_req, res) => {
  res.json({ items: await seasonTeams() });
});

/** What the player app may offer: the Google button only once the OAuth client is configured. */
publicRouter.get('/config', (_req, res) => {
  res.json({ googleSignIn: googleConfig() !== null });
});
