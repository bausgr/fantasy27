import { setUnauthorizedHandler } from '~/composables/useApi';
import { useSessionStore } from '~/stores/session';

/** A session that can't be refreshed any more: forget the user and, on a signed-in page, go to sign-in. */
export default defineNuxtPlugin(() => {
  const session = useSessionStore();
  const router = useRouter();
  setUnauthorizedHandler(() => {
    // A visitor who was never signed in (e.g. /api/auth/me on a public page) just stays signed out.
    // After a failed check nobody knows: a signed-in page that is open then goes to sign-in too.
    const mayBeSignedIn = session.user !== null || session.failed;
    session.clear();
    if (!mayBeSignedIn) return;
    const route = router.currentRoute.value;
    const middleware = [route.meta.middleware].flat();
    if (middleware.includes('signed-in')) {
      void navigateTo({ path: '/login', query: { next: route.fullPath, expired: '1' } });
    }
  });
});
