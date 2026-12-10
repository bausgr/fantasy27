import { cleanup } from '@testing-library/vue';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll } from 'vitest';

// jsdom has no scrollTo (the router's scrollBehavior calls it): a no-op keeps the test output clean.
window.scrollTo = () => {};

/** One MSW server for all component tests; each test adds its handlers with server.use(). */
export const server = setupServer();

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  localStorage.clear();
  document.cookie = 'csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
});
afterAll(() => server.close());
