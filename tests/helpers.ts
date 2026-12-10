import type { Express } from 'express';
import { readFileSync } from 'node:fs';

export function fixtureText(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

export function fixtureJson(name: string): unknown {
  return JSON.parse(fixtureText(name)) as unknown;
}

/** Stand-in for the Vue app in HTTP tests: every non-API path gets the SPA shell. */
export function stubFrontend(app: Express): void {
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.send('<div id="app"></div>');
  });
}
