import { cleanup } from '@testing-library/vue';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll } from 'vitest';

// jsdom has no scrollTo (the router's scrollBehavior calls it): a no-op keeps the test output clean.
window.scrollTo = () => {};

/**
 * One MSW server for all component tests; each test adds its handlers with server.use().
 * Most pages read the clubs for their abbreviations: none by default, so codes show as they are.
 */
// No season simulation and no squad changes unless a test says so (the Missing prices page asks).
export const server = setupServer(http.get('*/api/game-players/popularity', () => HttpResponse.json({ updatedAt: null })), http.get('*/api/game-players/squad-changes', () => HttpResponse.json({ round: null, latest: null, changes: null })), http.get('*/api/game-players/simulated-round', () => HttpResponse.json({ round: null })), http.get('*/api/teams', () => HttpResponse.json({ items: [], total: 0, page: 1, pageSize: 100, pages: 1 })));

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  localStorage.clear();
  document.cookie = 'csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
});
afterAll(() => server.close());
