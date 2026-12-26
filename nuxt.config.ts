// The player app (Nuxt 4, SSR) in app/. The browser talks to Nuxt (port 3000); server/middleware/express-proxy.ts
// forwards /api and /admin to the Express app (API_ORIGIN, default http://127.0.0.1:3001), which owns every state
// change, CSRF, rate limits and auth. Nuxt has no API routes of its own.
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { IMAGE_HOSTS } from './src/shared/images';

const production = process.env.NODE_ENV === 'production';

// Express sends its own security headers for /api and /admin (the admin SPA has its own CSP).
const expressOwned = { security: { headers: false as const, nonce: false } };

export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@pinia/nuxt', 'nuxt-security'],
  devtools: { enabled: false },
  telemetry: false,
  // Express runs on 3001 in development; this is the port people open.
  devServer: { port: 3000 },

  alias: { '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)) },
  css: [
    '@fontsource/ibm-plex-sans/400.css',
    '@fontsource/ibm-plex-sans/500.css',
    '@fontsource/ibm-plex-sans/600.css',
    '@fontsource/ibm-plex-sans/700.css',
    '@fontsource/ibm-plex-sans-condensed/400.css',
    '@fontsource/ibm-plex-sans-condensed/500.css',
    '@fontsource/ibm-plex-sans-condensed/600.css',
    '@fontsource/ibm-plex-sans-condensed/700.css',
    '@fontsource/ibm-plex-sans-condensed/700-italic.css',
    '~/assets/css/main.css',
  ],
  vite: { plugins: [tailwindcss()] },
  // Styles go to CSS files, not <style> tags in the HTML, so the production CSP needs no inline styles.
  features: { inlineStyles: false },

  app: {
    head: {
      htmlAttrs: { lang: 'en' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'color-scheme', content: 'dark' },
        { name: 'theme-color', content: '#101214' },
      ],
      // Files in public/, made by design/mockups/logo/build.mjs.
      link: [
        { rel: 'icon', href: '/favicon.ico', sizes: '32x32' },
        { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
        { rel: 'manifest', href: '/site.webmanifest' },
      ],
    },
  },

  // Country flags (/flags/gr.svg) from the flag-icons package, on our own origin.
  nitro: {
    publicAssets: [{ baseURL: 'flags', dir: fileURLToPath(new URL('./node_modules/flag-icons/flags/4x3', import.meta.url)), maxAge: 60 * 60 * 24 * 7 }],
  },

  routeRules: {
    // Signed-in pages: the refresh cookie (path /api/auth) never reaches a page request, so they render in the browser.
    '/account': { ssr: false },
    '/welcome': { ssr: false },
    '/api/**': expressOwned,
    '/admin': expressOwned,
    '/admin/**': expressOwned,
  },

  security: {
    nonce: true,
    // Its console stripping uses an esbuild option the current Vite (oxc) ignores; keep it off, not silently broken.
    removeLoggers: false,
    // Off on purpose (approved 2026-12-10): Nuxt has no state-changing routes; Express checks CSRF and rate limits.
    csrf: false,
    rateLimiter: false,
    // Request bodies are validated by Express (Zod); the XSS validator would reject legitimate admin text.
    xssValidator: false,
    // Same origin only: no CORS headers at all.
    corsHandler: false,
    headers: {
      // Same values as helmet's defaults in src/lib/security.ts, plus a nonce-based strict CSP.
      contentSecurityPolicy: {
        'default-src': ["'self'"],
        'base-uri': ["'none'"],
        'font-src': ["'self'", 'data:'],
        'form-action': ["'self'"],
        'frame-ancestors': ["'none'"],
        // Crests, headshots, news and prize images from the EuroLeague image CDNs (approved by Chris 2026-12-11);
        // the admin image fields accept only these hosts too (src/shared/images.ts).
        'img-src': ["'self'", 'data:', ...IMAGE_HOSTS.map((host) => `https://${host}`)],
        'object-src': ["'none'"],
        'script-src-attr': ["'none'"],
        'script-src': ["'self'", "'strict-dynamic'", "'nonce-{{nonce}}'"],
        // Development: Vite injects component styles as <style> tags and opens a HMR websocket.
        'style-src': production ? ["'self'", "'nonce-{{nonce}}'"] : ["'self'", "'unsafe-inline'"],
        'connect-src': production ? ["'self'"] : ["'self'", 'ws:'],
        'upgrade-insecure-requests': production,
      },
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: 'same-origin',
      crossOriginResourcePolicy: 'same-origin',
      originAgentCluster: '?1',
      referrerPolicy: 'no-referrer',
      strictTransportSecurity: { maxAge: 31536000, includeSubdomains: true },
      xContentTypeOptions: 'nosniff',
      xDNSPrefetchControl: 'off',
      xDownloadOptions: 'noopen',
      xFrameOptions: 'SAMEORIGIN',
      xPermittedCrossDomainPolicies: 'none',
      xXSSProtection: '0',
    },
  },
});
