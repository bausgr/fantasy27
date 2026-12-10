import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api } from '@/api/client';
import type { SessionUser } from '@/api/types';

export const useSessionStore = defineStore('session', () => {
  const user = ref<SessionUser | null>(null);
  /** True once /api/auth/me has answered (so the guard asks only once per page load). */
  const checked = ref(false);

  async function load(): Promise<SessionUser | null> {
    if (!checked.value) {
      try {
        user.value = (await api<{ user: SessionUser }>('/api/auth/me')).user;
      } catch {
        user.value = null;
      }
      checked.value = true;
    }
    return user.value;
  }

  async function login(email: string, password: string, remember: boolean) {
    const res = await api<{ user: SessionUser }>('/api/auth/login', { method: 'POST', body: { email, password, remember, area: 'admin' } });
    user.value = res.user;
    checked.value = true;
  }

  async function logout() {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } finally {
      clear();
    }
  }

  function clear() {
    user.value = null;
    checked.value = true;
  }

  return { user, checked, load, login, logout, clear };
});
