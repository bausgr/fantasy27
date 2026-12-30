import { render } from '@testing-library/vue';
import { http, HttpResponse } from 'msw';
import { createPinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import App from '@/App.vue';
import { createAppRouter } from '@/router';
import { server } from './setup';

/** Absolute API URL (the client resolves paths against the page origin). */
export const url = (path: string) => new URL(path, window.location.origin).toString();

export const ADMIN = { id: 1, name: 'John Doe', email: 'admin@example.com', role: 'ADMIN' };
export const CSRF = 'c'.repeat(43);

/** Signed-in admin, one season, CSRF cookie set. */
export function signedIn() {
  document.cookie = `csrf_token=${CSRF}; path=/`;
  server.use(
    http.get(url('/api/auth/me'), () => HttpResponse.json({ user: ADMIN })),
    http.get(url('/api/seasons'), () => HttpResponse.json(['E2026'])),
    http.get(url('/api/contact-messages/new-count'), () => HttpResponse.json({ count: 0 })),
    http.get(url('/api/simulation/allowed'), () => HttpResponse.json({ allowed: false, reset: false })),
  );
}

/** Renders the whole app at `path` (router guard included) and waits for the first navigation. */
export async function renderApp(path: string) {
  const router = createAppRouter(createMemoryHistory());
  const result = render(App, { global: { plugins: [createPinia(), router] } });
  await router.push(path);
  await router.isReady();
  return { ...result, router };
}
