import { ref } from 'vue';
import { ApiError } from '@/api/client';

/** Runs a save/delete request and keeps its state: saving flag, form-level message and field errors. */
export function useSubmit() {
  const saving = ref(false);
  const message = ref<string | null>(null);
  const errors = ref<Record<string, string | undefined>>({});

  function reset() {
    message.value = null;
    errors.value = {};
  }

  async function run<T>(request: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
    saving.value = true;
    reset();
    try {
      return { ok: true, value: await request() };
    } catch (err) {
      if (err instanceof ApiError) {
        message.value = err.message;
        errors.value = Object.fromEntries(Object.entries(err.fields).map(([field, list]) => [field, list?.[0]]));
      } else {
        message.value = 'Something went wrong. Check your connection and try again.';
      }
      return { ok: false };
    } finally {
      saving.value = false;
    }
  }

  return { saving, message, errors, run, reset };
}
