import { useSessionStore } from '~/stores/session';

/** Pages for signed-in players (UX only: every API route checks the session itself). */
export default defineNuxtRouteMiddleware(async (to) => {
  if (import.meta.server) return;
  const session = useSessionStore();
  const user = await session.load();
  // Not known yet (the check failed): stay. The store asks again, and the page's own requests need the session anyway.
  if (!user && session.checked) return navigateTo({ path: '/login', query: { next: to.fullPath } });
});
