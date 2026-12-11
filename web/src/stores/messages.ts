import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api } from '@/api/client';

/** How many contact messages are still new (the nav badge). Refreshed on navigation and after changes. */
export const useMessagesStore = defineStore('messages', () => {
  const newCount = ref(0);

  async function refresh() {
    try {
      newCount.value = (await api<{ count: number }>('/api/contact-messages/new-count')).count;
    } catch {
      // The badge is a hint only; the Messages page shows its own errors.
    }
  }

  return { newCount, refresh };
});
