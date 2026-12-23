// The Nuxt middleware that forwards /api and /admin to Express. Runs it in a plain h3 app (h3 is what Nitro
// uses) against a fake upstream that records the headers it receives.
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import * as h3 from 'h3';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { isExpressPath } from '../server/utils/express-path.js';
import { readLimitedBody } from '../server/utils/limited-body.js';
import { MAX_CSV_LENGTH } from '../src/game/csv.js';
import { stubFrontend } from './helpers.js';

/** Express's JSON body limit ('100kb'), written out here so changing the shared constant fails a test. */
const LIMIT = 102_400;

/** What the fake upstream redirects with: a URL on another host (one that never resolves) and two cookies, like Google sign-in. */
const REDIRECT_TO = 'https://accounts.invalid/o/oauth2/v2/auth?client_id=x&state=y';
const REDIRECT_COOKIES = [
  'google_oauth=abc.def; Max-Age=600; Path=/api/auth/google; Expires=Wed, 23 Dec 2026 15:00:00 GMT; HttpOnly; SameSite=Lax',
  'google_pending=; Path=/api/auth/google; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax',
];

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
  const seen: { method?: string; url?: string; headers: http.IncomingHttpHeaders; bytes: number }[] = [];

  beforeAll(async () => {
    upstream = http.createServer((req, res) => {
      let bytes = 0;
      req.on('data', (chunk: Buffer) => (bytes += chunk.length));
      req.on('end', () => {
        seen.push({ method: req.method, url: req.url, headers: req.headers, bytes });
        if (req.url === '/api/redirect-out') {
          res.writeHead(303, { location: REDIRECT_TO, 'set-cookie': REDIRECT_COOKIES }).end('See Other');
          return;
        }
        if (req.url === '/api/redirect-in') {
          res.writeHead(307, { location: '/api/target' }).end();
          return;
        }
        res.setHeader('content-type', 'application/json');
        res.end('{"from":"express"}');
      });
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    vi.stubEnv('API_ORIGIN', `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`);

    // Nitro auto-imports these; the middleware file uses them as globals.
    for (const name of ['defineEventHandler', 'proxyRequest', 'getRequestHeader', 'getRequestProtocol', 'setResponseHeader', 'setResponseStatus'] as const) {
      vi.stubGlobal(name, h3[name]);
    }
    vi.stubGlobal('isExpressPath', isExpressPath); // auto-imported from server/utils
    vi.stubGlobal('readLimitedBody', readLimitedBody);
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
    front.closeAllConnections(); // a failed test may leave one open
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

  it('hands a redirect to the browser unchanged, with its Location and every cookie', async () => {
    const res = await fetch(`${frontUrl}/api/redirect-out`, { redirect: 'manual' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(REDIRECT_TO);
    expect(res.headers.getSetCookie()).toEqual(REDIRECT_COOKIES);
  });

  it('forwards a redirected POST once, with its body, and never calls the target itself', async () => {
    const before = seen.length;
    const res = await fetch(`${frontUrl}/api/redirect-in`, { method: 'POST', body: '{"a":1}', redirect: 'manual' });
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('/api/target');
    expect(seen.slice(before).map(({ method, url, bytes }) => ({ method, url, bytes }))).toEqual([
      { method: 'POST', url: '/api/redirect-in', bytes: 7 },
    ]);
  });

  describe('request bodies', () => {
    /** Sends a body with a Content-Length, or chunked without one. */
    function send(
      body: string | Buffer,
      { chunked = false, method = 'POST', url = `${frontUrl}/api/x` } = {},
    ): Promise<{ status?: number; body: string }> {
      return new Promise((resolve, reject) => {
        const headers: http.OutgoingHttpHeaders = { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' };
        if (chunked) headers['transfer-encoding'] = 'chunked';
        else headers['content-length'] = Buffer.byteLength(body);
        const req = http.request(url, { method, headers, agent: false }, (res) => {
          let text = '';
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () => resolve({ status: res.statusCode, body: text }));
        });
        req.on('error', reject);
        req.end(body);
      });
    }

    /** Opens a raw connection, so a request can be left unfinished; `answer()` is what came back so far. */
    async function connect() {
      const socket = net.connect(Number(new URL(frontUrl).port), '127.0.0.1');
      let text = '';
      socket.on('data', (chunk) => (text += chunk));
      socket.on('error', () => undefined);
      await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
      return { socket, answer: () => text };
    }

    it.each([
      ['with a Content-Length', false],
      ['chunked, without a Content-Length', true],
    ])('refuses a body over the limit %s', async (_name, chunked) => {
      const before = seen.length;
      const res = await send(Buffer.alloc(LIMIT + 1, 'a'), { chunked });
      expect(res.status).toBe(413);
      expect(JSON.parse(res.body)).toEqual({ error: 'Invalid request body.' });
      expect(seen.length).toBe(before);
    });

    it.each(['PUT', 'PATCH', 'DELETE'])('limits %s too', async (method) => {
      expect((await send(Buffer.alloc(LIMIT + 1, 'a'), { method })).status).toBe(413);
    });

    it('answers from the Content-Length alone, before any of the body arrives', async () => {
      const { socket, answer } = await connect();
      socket.write('POST /api/x HTTP/1.1\r\nHost: x\r\nContent-Length: 999999999\r\n\r\n');
      await vi.waitFor(() => expect(answer()).toMatch(/^HTTP\/1\.1 413 /));
      socket.destroy();
    });

    it('answers a chunked body as soon as it passes the limit, without waiting for its end', async () => {
      const { socket, answer } = await connect();
      socket.write('POST /api/x HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n');
      socket.write(`${(LIMIT + 1).toString(16)}\r\n${'a'.repeat(LIMIT + 1)}\r\n`);
      await vi.waitFor(() => expect(answer()).toMatch(/^HTTP\/1\.1 413 /));
      socket.destroy();
    });

    it.each([
      ['with a Content-Length', false],
      ['chunked', true],
    ])('forwards a body of exactly the limit %s', async (_name, chunked) => {
      const res = await send(Buffer.alloc(LIMIT, 'a'), { chunked });
      expect(res).toEqual({ status: 200, body: '{"from":"express"}' });
      expect(seen.at(-1)!.bytes).toBe(LIMIT);
    });

    it('forwards the largest CSV import', async () => {
      const csv = '009846,12.5\n'.repeat(MAX_CSV_LENGTH).slice(0, MAX_CSV_LENGTH);
      const body = JSON.stringify({ season: 'E2026', csv, confirm: true });
      expect((await send(body)).status).toBe(200);
      expect(seen.at(-1)!.bytes).toBe(body.length);
    });

    it.each([
      ['with a Content-Length', false],
      ['chunked', true],
    ])('forwards an empty body %s', async (_name, chunked) => {
      expect((await send('', { chunked })).status).toBe(200);
      expect(seen.at(-1)!.bytes).toBe(0);
    });

    it('still replaces X-Forwarded-For on a request with a body', async () => {
      await send('{"a":1}');
      const { headers } = seen.at(-1)!;
      expect(headers['x-forwarded-for']).toMatch(/^(::ffff:)?127\.0\.0\.1$/);
      expect(headers['content-type']).toBe('application/json');
    });

    it('forwards nothing when the client leaves halfway through the body', async () => {
      const before = seen.length;
      const { socket } = await connect();
      socket.write('POST /api/x HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n');
      await new Promise((resolve) => setTimeout(resolve, 50));
      socket.destroy();
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(seen.length).toBe(before);
    });

    it('has the same limit and the same 413 as Express', async () => {
      vi.stubEnv('JWT_SECRET', 'test-secret-for-vitest-only-0123456789abcdef');
      vi.stubEnv('DATABASE_URL', 'postgresql://unused:unused@127.0.0.1:1/unused');
      const { createApp } = await import('../src/create-app.js');
      const express = createApp({ frontend: stubFrontend }).listen(0, '127.0.0.1');
      await new Promise((resolve) => express.once('listening', resolve));
      const url = `http://127.0.0.1:${(express.address() as AddressInfo).port}/api/x`;
      // Valid JSON of the exact size: a string of a's in quotes.
      const json = (bytes: number) => `"${'a'.repeat(bytes - 2)}"`;
      const over = await send(json(LIMIT + 1), { url });
      expect(over.status).toBe(413);
      expect(JSON.parse(over.body)).toEqual({ error: 'Invalid request body.' });
      expect((await send(json(LIMIT), { url })).status).not.toBe(413);
      await new Promise<void>((resolve) => express.close(() => resolve()));
    });
  });
});
