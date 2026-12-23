import { useSessionStore } from '~/stores/session';
import { safeNext } from '~/utils/safe-next';

/** Sign-in and sign-up pages: a player who is already signed in goes on (to ?next=, else the home page). UX only. */
export default defineNuxtRouteMiddleware(async (to) => {
  if (import.meta.server) return;
  const target = safeNext(to.query.next);
  const nuxtApp = useNuxtApp();
  if (nuxtApp.isHydrating && nuxtApp.payload.serverRendered) {
    // On the first load the server already rendered this page: redirecting while Vue hydrates it swaps the
    // layout underneath (hydration mismatch). Go once the page is ready instead.
    onNuxtReady(async () => {
      if (await useSessionStore().load()) await navigateTo(target, { replace: true });
    });
    return;
  }
  if (await useSessionStore().load()) return navigateTo(target);
});
