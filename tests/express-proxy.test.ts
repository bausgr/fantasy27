// The Nuxt middleware that forwards /api and /admin to Express. Runs it in a plain h3 app (h3 is what Nitro
// uses) against a fake upstream that records the headers it receives.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as h3 from 'h3';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { isExpressPath } from '../server/utils/express-path.js';

describe('isExpressPath', () => {
  it.each(['/api', '/api/', '/api/auth/me', '/api?x=1', '/admin', '/admin/', '/admin/players/009846', '/admin?next=1'])(
    'forwards %s',
    (path) => expect(isExpressPath(path)).toBe(true),
  );
  it.each(['/', '/apix', '/administrator', '/login', '/account', '/x/api', '/API/auth', '//api'])('keeps %s in Nuxt', (path) =>
    expect(isExpressPath(path)).toBe(false),
  );
});

describe('express-proxy middleware', () => {
  let upstream: http.Server;
  let front: http.Server;
  let frontUrl: string;
  const seen: { url?: string; headers: http.IncomingHttpHeaders }[] = [];

  beforeAll(async () => {
    upstream = http.createServer((req, res) => {
      seen.push({ url: req.url, headers: req.headers });
      res.setHeader('content-type', 'application/json');
      res.end('{"from":"express"}');
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    vi.stubEnv('API_ORIGIN', `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`);

    // Nitro auto-imports these; the middleware file uses them as globals.
    for (const name of ['defineEventHandler', 'proxyRequest', 'getRequestHeader', 'getRequestProtocol'] as const) {
      vi.stubGlobal(name, h3[name]);
    }
    vi.stubGlobal('isExpressPath', isExpressPath); // auto-imported from server/utils
    // A runtime path keeps tsc (which doesn't know Nitro's globals) out of the Nuxt server file.
    const file = '../server/middleware/express-proxy.ts';
    const { default: proxy } = (await import(file)) as { default: h3.EventHandler };
    const app = h3.createApp();
    app.use(proxy);
    app.use(h3.defineEventHandler(() => 'nuxt page'));
    front = http.createServer(h3.toNodeListener(app));
    await new Promise<void>((resolve) => front.listen(0, '127.0.0.1', resolve));
    frontUrl = `http://127.0.0.1:${(front.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await Promise.all([front, upstream].map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
  });

  it('replaces a spoofed X-Forwarded-For with the socket address and keeps path and query', async () => {
    const res = await fetch(`${frontUrl}/api/auth/me?x=1`, {
      headers: { 'x-forwarded-for': '203.0.113.9', accept: 'application/json' },
    });
    expect(await res.json()).toEqual({ from: 'express' });
    const last = seen.at(-1)!;
    expect(last.url).toBe('/api/auth/me?x=1');
    expect(last.headers['x-forwarded-for']).toMatch(/^(::ffff:)?127\.0\.0\.1$/);
    expect(last.headers['x-forwarded-for']).not.toContain('203.0.113.9');
    expect(last.headers['x-forwarded-proto']).toBe('http');
    expect(last.headers['accept']).toBe('application/json');
  });

  it('leaves other paths to Nuxt', async () => {
    const before = seen.length;
    const res = await fetch(`${frontUrl}/apix`);
    expect(await res.text()).toBe('nuxt page');
    expect(seen.length).toBe(before);
  });
});
