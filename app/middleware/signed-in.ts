import { useSessionStore } from '~/stores/session';

/** Pages for signed-in players (UX only: every API route checks the session itself). */
export default defineNuxtRouteMiddleware(async (to) => {
  if (import.meta.server) return;
  const nuxtApp = useNuxtApp();
  // The first load: the server already rendered this page, and Vue is about to hydrate it.
  const firstLoad = Boolean(nuxtApp.isHydrating && nuxtApp.payload.serverRendered);
  const session = useSessionStore();
  const user = await session.load();
  // Not known yet (the check failed): stay. The store asks again, and the page's own requests need the session anyway.
  if (user || !session.checked) return;
  // A redirect inside the app would hydrate the sign-in page over this one's HTML (hydration mismatch), so on the
  // first load the sign-in page comes from the server (`external`), and this page never starts.
  return navigateTo({ path: '/login', query: { next: to.fullPath } }, { external: firstLoad, replace: firstLoad });
});
