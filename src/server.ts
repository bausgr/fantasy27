// Entry point: builds the app, mounts the Vue front end and listens on PORT.
// Development (`npm run dev`, running this .ts file through tsx): Vite in middleware mode, same origin as the API.
// Production (`npm start`, the compiled dist/server.js): the built SPA from dist/web.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import { createApp } from './create-app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dev = import.meta.url.endsWith('.ts');

async function viteFrontend(): Promise<(app: Express) => void> {
  const { createServer } = await import('vite');
  const vite = await createServer({
    configFile: path.resolve(here, '..', 'vite.config.ts'),
    server: { middlewareMode: true },
    appType: 'spa',
  });
  return (app) => app.use(vite.middlewares);
}

function builtFrontend(app: Express): void {
  const webDir = path.join(here, 'web');
  app.use(express.static(webDir, { index: false }));
  // Client-side routes (e.g. /players/009846) all load the SPA shell.
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.sendFile(path.join(webDir, 'index.html'));
  });
}

const app: Express = createApp({ dev, frontend: dev ? await viteFrontend() : builtFrontend });

const port = Number(process.env['PORT'] ?? 3000);
app.listen(port, () => {
  console.log(`Fantasy27 Admin running at http://localhost:${port}${dev ? ' (development)' : ''}`);
});

export default app;
