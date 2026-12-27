import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { MemoryStore, rateLimit, type ClientRateLimitInfo, type Options, type Store } from 'express-rate-limit';
import {
  contentSecurityPolicy,
  crossOriginOpenerPolicy,
  crossOriginResourcePolicy,
  originAgentCluster,
  referrerPolicy,
  strictTransportSecurity,
  xContentTypeOptions,
  xDnsPrefetchControl,
  xDownloadOptions,
  xFrameOptions,
  xPermittedCrossDomainPolicies,
  xPoweredBy,
  xXssProtection,
} from 'helmet';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import { baseUrlHost } from './app-url.js';
import { redisCommand, redisUrl, withTimeout } from './redis.js';

const isProduction = process.env.NODE_ENV === 'production';

export const CSRF_COOKIE = 'csrf_token';
export const CSRF_HEADER = 'x-csrf-token';

/** The same browser features off as nuxt-security's default for the player pages (helmet sets no Permissions-Policy). */
export const PERMISSIONS_POLICY = 'camera=(), display-capture=(), fullscreen=(), geolocation=(), microphone=()';

/**
 * Security headers. The Vue app is built by Vite into files served from this origin (fonts and icons
 * are bundled too), so the CSP allows 'self' only. In development (Vite middleware) Vite injects
 * component styles as <style> tags and connects a HMR websocket, so `dev` allows those two things.
 */
export function securityHeaders(options: { dev?: boolean } = {}): RequestHandler {
  const dev = options.dev ?? false;
  // helmet()'s defaults, built from its named middlewares: Vercel's TypeScript build types the default
  // `helmet` import as the module namespace ("not callable"), while the named exports type the same everywhere.
  const middlewares = [
    contentSecurityPolicy({
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: dev ? ["'self'", "'unsafe-inline'"] : ["'self'"],
        fontSrc: ["'self'", 'data:'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: dev ? ["'self'", 'ws:'] : ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        // Would break plain-http localhost; only upgrade in production.
        upgradeInsecureRequests: isProduction ? [] : null,
      },
    }),
    crossOriginOpenerPolicy(),
    crossOriginResourcePolicy(),
    originAgentCluster(),
    referrerPolicy(),
    strictTransportSecurity(),
    xContentTypeOptions(),
    xDnsPrefetchControl(),
    xDownloadOptions(),
    xFrameOptions(),
    xPermittedCrossDomainPolicies(),
    xPoweredBy(),
    xXssProtection(),
    ((_req, res, next) => {
      res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
      next();
    }) as RequestHandler,
  ];
  return (req, res, next) => {
    let index = 0;
    const run = (err?: unknown) => {
      const middleware = middlewares[index++];
      if (err || !middleware) return next(err);
      middleware(req, res, run);
    };
    run();
  };
}

export { redisUrl };

let warnedMemoryStore = false;

/** How long a limiter with `memoryFallback` waits for Redis before it counts in memory. */
export const LIMITER_REDIS_WAIT_MS = 500;
const FALLBACK_LOG_EVERY_MS = 10_000;
let fallbackLoggedAt = 0;

/**
 * Counts in Redis; when Redis is slow or down, that request counts in this instance's memory instead. The limit
 * still holds, but per instance and from zero, until Redis answers again (hits that had stalled reach it late and
 * count there too, so a stall gives nobody a fresh allowance). Not for limiters that count by outcome
 * (`countStatus`, `countIf`): those take a hit back later, which would have to happen in the store that counted it.
 */
class MemoryFallbackStore implements Store {
  readonly prefix: string | undefined;
  private readonly memory = new MemoryStore();

  constructor(private readonly redis: RedisStore) {
    this.prefix = redis.prefix;
  }

  init(options: Options): void {
    this.memory.init(options);
    this.redis.init(options).catch((err: unknown) => this.log(err)); // loads its scripts again on the next hit
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    try {
      return await withTimeout(this.redis.increment(key), LIMITER_REDIS_WAIT_MS);
    } catch (err) {
      this.log(err);
      return this.memory.increment(key);
    }
  }

  async decrement(key: string): Promise<void> {
    await this.redis.decrement(key);
  }

  async resetKey(key: string): Promise<void> {
    await this.memory.resetKey(key);
    await this.redis.resetKey(key);
  }

  /** One line every 10 s, not one per request. */
  private log(err: unknown): void {
    const now = Date.now();
    if (now - fallbackLoggedAt < FALLBACK_LOG_EVERY_MS) return;
    fallbackLoggedAt = now;
    console.error('Rate limits count in memory, Redis failed:', err instanceof Error ? err.message : err);
  }
}

/**
 * Store for the rate limiters: Redis when a URL is configured, so limits are shared by all serverless
 * instances and survive restarts; otherwise express-rate-limit's in-memory store (local dev and tests).
 * Production without Redis refuses to start, because in-memory limits are per instance and reset on every
 * cold start, unless RATE_LIMIT_STORE=memory accepts that explicitly (e.g. a private demo).
 * `memoryFallback`: count in memory while Redis doesn't answer (see createLimiter).
 */
export function limiterStore(name: string, env: NodeJS.ProcessEnv = process.env, memoryFallback = false): Store | undefined {
  const url = redisUrl(env);
  if (!url) {
    if (env.NODE_ENV === 'production' || env.VERCEL) {
      if (env.RATE_LIMIT_STORE !== 'memory') {
        throw new Error('REDIS_URL is not set. Rate limiting needs Redis in production (or set RATE_LIMIT_STORE=memory).');
      }
      if (!warnedMemoryStore) {
        warnedMemoryStore = true;
        console.warn('RATE_LIMIT_STORE=memory: rate limits are per instance and reset on restart. Use Redis for real use.');
      }
    }
    return undefined;
  }
  const store = new RedisStore({
    prefix: `rl:${name}:`,
    sendCommand: (...args: string[]) => redisCommand<RedisReply>(url, args),
  });
  return memoryFallback ? new MemoryFallbackStore(store) : store;
}

/**
 * Rate limiter answering 429 JSON, per client IP unless `key` says otherwise. `name` keeps each limiter's Redis keys apart.
 * If Redis is unreachable the request fails (500) instead of skipping the limit, unless `memoryFallback` is set.
 */
export function createLimiter(options: {
  name: string;
  windowMs: number;
  limit: number;
  message?: string;
  /** Requests this limiter doesn't count (no store call at all), e.g. ones a stricter limiter of their own counts. */
  skip?: (req: Request, res: Response) => boolean;
  /** Counter key instead of the client IP (e.g. a hashed account), for limiters mounted after body parsing. */
  key?: (req: Request) => string;
  /** Count only the requests that end with this status (e.g. 401 for a wrong password). */
  countStatus?: number;
  /** Count only the requests whose finished response passes this test, where the status alone doesn't tell. */
  countIf?: (res: Response) => boolean;
  /**
   * While Redis is slow or down, count in this instance's memory instead of failing the request. For general routes
   * only: limits that guard passwords, sign-ups and emails stay strict. Not together with countStatus or countIf.
   */
  memoryFallback?: boolean;
}): RequestHandler {
  const { countStatus } = options;
  const counts = options.countIf ?? (countStatus === undefined ? undefined : (res: Response) => res.statusCode === countStatus);
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    ...(options.skip && { skip: options.skip }),
    ...(options.key && { keyGenerator: options.key }),
    ...(counts && {
      skipSuccessfulRequests: true,
      requestWasSuccessful: (_req: Request, res: Response) => !counts(res),
    }),
    store: limiterStore(options.name, process.env, options.memoryFallback),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({ error: options.message ?? 'Too many requests. Please try again later.' });
    },
  });
}

const CSRF_TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

/** Cookie the browser script copies into the X-CSRF-Token header (double-submit). Not httpOnly on purpose. */
function csrfCookieOptions() {
  return { httpOnly: false, secure: isProduction, sameSite: 'lax' as const, path: '/' };
}

/** Gives every client a CSRF token cookie, including on the static pages, so the sign-in page has one. */
export function issueCsrfCookie(req: Request, res: Response, next: NextFunction) {
  // Replace anything that isn't the 43-char base64url token this server issues (e.g. a planted value).
  if (!CSRF_TOKEN_FORMAT.test(req.cookies?.[CSRF_COOKIE] ?? '')) {
    const token = crypto.randomBytes(32).toString('base64url');
    res.cookie(CSRF_COOKIE, token, csrfCookieOptions());
    // Make it visible to the check below if this same request is state-changing.
    req.cookies = { ...req.cookies, [CSRF_COOKIE]: token };
  }
  next();
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function sameOrigin(req: Request): boolean {
  // Browsers send Sec-Fetch-Site on every request; reject anything cross-site.
  const site = req.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.get('origin');
  if (origin) {
    try {
      const host = new URL(origin).host;
      // Behind the Nuxt proxy the Host header is Express's own address, so the public origin (BASE_URL) counts too.
      return host === req.get('host') || host === baseUrlHost();
    } catch {
      return false;
    }
  }
  return true;
}

function tokensMatch(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

/** CSRF protection for state-changing requests: Origin / Sec-Fetch-Site check plus a double-submit token. */
export function csrfProtection(req: Request, res: Response, next: NextFunction) {
  if (SAFE_METHODS.has(req.method)) return next();
  if (!sameOrigin(req) || !tokensMatch(req.get(CSRF_HEADER), req.cookies?.[CSRF_COOKIE])) {
    res.status(403).json({ error: 'Invalid or missing CSRF token. Reload the page and try again.' });
    return;
  }
  next();
}

/** The per-account sign-in counter key: SHA-256 of the email as the login schema reads it (trimmed, lower case).
 * Empty when the body has no usable email (the limiter then skips; the route answers 400). */
export function accountLimitKey(req: Request): string {
  const email: unknown = (req.body as { email?: unknown } | undefined)?.email;
  if (typeof email !== 'string') return '';
  const normalised = email.trim().toLowerCase();
  if (!normalised || normalised.length > 254) return '';
  return crypto.createHash('sha256').update(normalised).digest('hex');
}
