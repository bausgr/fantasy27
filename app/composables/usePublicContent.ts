// Loads public content (/api/public/…) in the browser, never during SSR (see CLAUDE.md: one rate-limit bucket).
import { onMounted, ref, shallowRef, watch, type Ref } from 'vue';
import { ApiError, apiRequest } from '~/composables/useApi';

/** `before` runs once before the first load (e.g. the session check, when the path depends on who is signed in). */
export function usePublicContent<T>(path: () => string, before?: () => Promise<unknown>) {
  const data = shallowRef<T | null>(null);
  const loading = ref(true);
  const error = ref('');
  const notFound = ref(false);
  let latest = 0;

  /** `quiet`: a refresh in the background; when it fails, what the page shows stays. */
  async function load(quiet = false) {
    const request = ++latest;
    loading.value = true;
    error.value = '';
    notFound.value = false;
    try {
      const result = await apiRequest<T>(path());
      if (request === latest) data.value = result;
    } catch (err) {
      if (request !== latest || (quiet && data.value !== null)) return;
      data.value = null;
      if (err instanceof ApiError && err.status === 404) notFound.value = true;
      else error.value = 'This could not be loaded. Check your connection and reload the page.';
    } finally {
      if (request === latest) loading.value = false;
    }
  }

  if (before) {
    let ready = false;
    onMounted(async () => {
      await before();
      ready = true;
      void load();
    });
    watch(path, () => {
      if (ready) void load();
    });
  } else {
    onMounted(() => {
      void load();
      watch(path, () => void load());
    });
  }

  return { data: data as Ref<T | null>, loading, error, notFound, reload: () => load(), refresh: () => load(true) };
}
