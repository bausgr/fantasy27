// Forwards /api/* and /admin/* to the Express app (API_ORIGIN). Not a routeRules proxy: that one copies the
// visitor's own X-Forwarded-For header unchanged, and Express trusts X-Forwarded-For from loopback, so anyone
// could pick their rate-limit key. Here the header is always replaced with the socket address.
const DEFAULT_ORIGIN = 'http://127.0.0.1:3001';

export default defineEventHandler((event) => {
  if (!isExpressPath(event.path)) return;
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
  });
});
