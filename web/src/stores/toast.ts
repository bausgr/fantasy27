import { defineStore } from 'pinia';
import { ref } from 'vue';

export interface Toast {
  id: number;
  text: string;
  kind: 'success' | 'error';
}

export const useToastStore = defineStore('toast', () => {
  const toasts = ref<Toast[]>([]);
  let nextId = 1;

  function dismiss(id: number) {
    toasts.value = toasts.value.filter((t) => t.id !== id);
  }

  function show(text: string, kind: Toast['kind'] = 'success') {
    const id = nextId++;
    toasts.value.push({ id, text, kind });
    setTimeout(() => dismiss(id), kind === 'error' ? 8000 : 4000);
  }

  return { toasts, show, dismiss };
});
