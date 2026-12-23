/**
 * Largest request body, in bytes (100 kB). Express's JSON parser (src/create-app.ts) and the Nuxt proxy in front of it
 * (server/middleware/express-proxy.ts) both use it, so the proxy never holds more than Express would accept.
 */
export const MAX_BODY_BYTES = 100 * 1024;
