import { useSessionStore } from '~/stores/session';

/** Pages for signed-in players (UX only: every API route checks the session itself). */
export default defineNuxtRouteMiddleware(async (to) => {
  if (import.meta.server) return;
  const user = await useSessionStore().load();
  if (!user) return navigateTo({ path: '/login', query: { next: to.fullPath } });
});
