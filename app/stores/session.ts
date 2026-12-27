import { defineStore } from 'pinia';
import { ref } from 'vue';
import { ApiError, apiRequest } from '~/composables/useApi';
import type { SessionUser } from '~/types/api';

/** After a failed check (server error, no connection) the session is asked for again this much later. */
export const SESSION_RETRY_MS = 10_000;

/** Who is signed in. Loaded in the browser only (the session cookies never reach Nuxt's page requests). */
export const useSessionStore = defineStore('session', () => {
  const user = ref<SessionUser | null>(null);
  /** True once it is known whether someone is signed in, so /api/auth/me is asked once per page load. A failed
   * check leaves it false: a server error doesn't mean signed out. */
  const checked = ref(false);
  /** True after a failed check, until one succeeds. */
  const failed = ref(false);
  let loading: Promise<SessionUser | null> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;

  function load(): Promise<SessionUser | null> {
    if (checked.value) return Promise.resolve(user.value);
    loading ??= apiRequest<{ user: SessionUser }>('/api/auth/me')
      .then((res) => settle(res.user))
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 401) return settle(null);
        failed.value = true;
        retry ??= setTimeout(() => {
          retry = undefined;
          void load();
        }, SESSION_RETRY_MS);
      })
      .then(() => {
        loading = undefined;
        return user.value;
      });
    return loading;
  }

  /** The answer of the check, unless the player signed in or out while it was on its way. */
  function settle(found: SessionUser | null) {
    failed.value = false;
    if (checked.value) return;
    user.value = found;
    checked.value = true;
  }

  /** After sign-in, verification, a password reset or a Google sign-up: the answer carries the user. */
  function signedIn(found: SessionUser) {
    user.value = found;
    checked.value = true;
    failed.value = false;
  }

  async function logout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } finally {
      clear();
    }
  }

  function clear() {
    user.value = null;
    checked.value = true;
    failed.value = false;
  }

  return { user, checked, failed, load, signedIn, logout, clear };
});
