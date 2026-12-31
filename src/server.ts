// Entry point: builds the app, mounts the Vue admin app at /admin and listens on PORT.
// Development (`npm run dev`, running this .ts file through tsx): Vite in middleware mode, same origin as the API.
// Production (`npm start`, the compiled dist/server.js): the built SPA from dist/web.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import { createApp } from './create-app.js';
import { startTicker, tickerEnabled } from './engine/ticker.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dev = import.meta.url.endsWith('.ts');

async function viteFrontend(): Promise<(app: Express) => void> {
  const { createServer } = await import('vite');
  const vite = await createServer({
    configFile: path.resolve(here, '..', 'web', 'vite.config.ts'),
    // Nuxt's own Vite uses the default HMR port (24678).
    server: { middlewareMode: true, hmr: { port: 24679 } },
    appType: 'spa',
  });
  return (app) => {
    adminRedirects(app);
    app.use(vite.middlewares);
  };
}

/** The player app (Nuxt) owns `/`; reached directly, Express points to the admin panel. */
function adminRedirects(app: Express): void {
  // RegExps: Express 5 string paths ignore a trailing slash, so '/admin' would also match '/admin/' and loop.
  app.get(/^\/$/, (_req, res) => res.redirect(302, '/admin/'));
  app.get(/^\/admin$/, (_req, res) => res.redirect(302, '/admin/'));
}

function builtFrontend(app: Express): void {
  const webDir = path.join(here, 'web');
  adminRedirects(app);
  app.use('/admin', express.static(webDir, { index: false }));
  // Client-side routes (e.g. /admin/players/009846) all load the SPA shell.
  app.get(/^\/admin\/.*/, (_req, res) => {
    // With `root`: an absolute path answers 404 when the project itself is in a dot folder (a git worktree in .claude).
    res.sendFile('index.html', { root: webDir });
  });
}

const app: Express = createApp({ dev, frontend: dev ? await viteFrontend() : builtFrontend });

// `||`, not `??`: an empty PORT= (as in .env.example) would otherwise become port 0, a random port.
// The Nuxt player app listens on 3000 and forwards /api and /admin here.
const port = Number(process.env['PORT'] || 3001);
// Loopback only by default: off Vercel, Nuxt on the same machine is the one way in (it sets X-Forwarded-For, which
// Express trusts from loopback). API_HOST=0.0.0.0 (or another address) opens it up on purpose.
const host = process.env['API_HOST'] || '127.0.0.1';
app.listen(port, host, () => {
  console.log(`Fantasy27 API and admin running at http://${host}:${port}${dev ? ' (development)' : ''}`);
  // The Turn engine's clock (lock, live scores, Check results, reminders): every 15 s, one server at a time.
  if (tickerEnabled()) {
    startTicker();
    console.log('Turn engine ticker running (every 15 s; ENGINE_TICKER=off to stop it).');
  }
});

export default app;
