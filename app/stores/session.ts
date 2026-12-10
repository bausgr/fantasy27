import { defineStore } from 'pinia';
import { ref } from 'vue';
import { apiRequest } from '~/composables/useApi';
import type { SessionUser } from '~/types/api';

/** Who is signed in. Loaded in the browser only (the session cookies never reach Nuxt's page requests). */
export const useSessionStore = defineStore('session', () => {
  const user = ref<SessionUser | null>(null);
  /** True once /api/auth/me has answered, so it is asked once per page load. */
  const checked = ref(false);
  let loading: Promise<SessionUser | null> | undefined;

  function load(): Promise<SessionUser | null> {
    if (checked.value) return Promise.resolve(user.value);
    loading ??= apiRequest<{ user: SessionUser }>('/api/auth/me')
      .then((res) => res.user)
      .catch(() => null)
      .then((found) => {
        user.value = found;
        checked.value = true;
        loading = undefined;
        return found;
      });
    return loading;
  }

  /** After sign-in, verification, a password reset or a Google sign-up: the answer carries the user. */
  function signedIn(found: SessionUser) {
    user.value = found;
    checked.value = true;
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
  }

  return { user, checked, load, signedIn, logout, clear };
});
