import { ref, shallowRef, watch } from 'vue';
import { api, type RequestOptions } from '@/api/client';
import type { Page } from '@/api/types';

/**
 * Loads one page of a list endpoint. Reloads when the filters change (back to page 1) or the page changes.
 * Exposes the error instead of showing it, so the page decides how to display it.
 */
export function useList<T>(path: string, filters: () => RequestOptions['query'], pageSize = 20) {
  const page = ref(1);
  const data = shallowRef<Page<T> | null>(null);
  const loading = ref(false);
  const error = ref<string | null>(null);
  let latest = 0;

  async function reload() {
    const request = ++latest;
    loading.value = true;
    error.value = null;
    try {
      const result = await api<Page<T>>(path, { query: { ...filters(), page: page.value, pageSize } });
      if (request !== latest) return;
      // Deleting the last row of the last page: step back one page.
      if (result.items.length === 0 && page.value > 1) {
        page.value = result.pages;
        return;
      }
      data.value = result;
    } catch (err) {
      if (request === latest) error.value = err instanceof Error ? err.message : 'Could not load the list.';
    } finally {
      if (request === latest) loading.value = false;
    }
  }

  watch(
    () => JSON.stringify(filters()),
    () => {
      if (page.value === 1) void reload();
      else page.value = 1;
    },
  );
  watch(page, () => void reload());
  void reload();

  return { data, loading, error, page, reload };
}
