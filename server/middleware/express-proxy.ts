// Forwards /api/* and /admin/* to the Express app (API_ORIGIN). Not a routeRules proxy: that one copies the
// visitor's own X-Forwarded-For header unchanged, and Express trusts X-Forwarded-For from loopback, so anyone
// could pick their rate-limit key. Here the header is always replaced with the socket address.
//
// proxyRequest reads the whole body into memory before it forwards anything, and nuxt-security's size limiter runs
// after this middleware. So the body is read here first, up to Express's own limit, and a longer one gets Express's 413.
import { MAX_BODY_BYTES } from '../../src/shared/limits';

const DEFAULT_ORIGIN = 'http://127.0.0.1:3001';
/** The methods whose body proxyRequest forwards. */
const BODY_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];

export default defineEventHandler(async (event) => {
  if (!isExpressPath(event.path)) return;
  if (BODY_METHODS.includes(event.method)) {
    const body = await readLimitedBody(event.node.req, MAX_BODY_BYTES);
    if (typeof body === 'string') {
      setResponseStatus(event, body === 'too-large' ? 413 : 400);
      setResponseHeader(event, 'cache-control', 'no-store');
      return { error: 'Invalid request body.' };
    }
    event._requestBody = body; // where h3 looks for a body that was already read
  }
  const origin = process.env.API_ORIGIN || DEFAULT_ORIGIN;
  const socketIp = event.node.req.socket?.remoteAddress || '127.0.0.1';
  return proxyRequest(event, `${origin}${event.path}`, {
    headers: {
      'x-forwarded-for': socketIp,
      'x-forwarded-host': getRequestHeader(event, 'host'),
      'x-forwarded-proto': getRequestProtocol(event, { xForwardedProto: false }),
      // h3 drops Accept by default; Vite's SPA fallback for the admin app needs it.
      accept: getRequestHeader(event, 'accept'),
    },
    // fetch follows redirects by default: the browser would get the target's page as a 200, without the redirect's
    // Location and cookies (Google sign-in needs both).
    fetchOptions: { redirect: 'manual' },
  });
});
