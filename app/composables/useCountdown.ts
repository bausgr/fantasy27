// A ticking countdown to `target` (an ISO instant). `text` changes every second; `words` (for screen readers)
// only when the minute changes. `onZero` runs once when the countdown reaches zero.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { countdownParts, countdownText, countdownWords } from '~/utils/game';

export function useCountdown(target: () => string | null | undefined, onZero?: () => void) {
  const now = ref(Date.now());
  let timer: ReturnType<typeof setInterval> | undefined;
  onMounted(() => {
    now.value = Date.now();
    timer = setInterval(() => (now.value = Date.now()), 1000);
  });
  onBeforeUnmount(() => clearInterval(timer));

  const remaining = computed(() => {
    const value = target();
    if (!value) return null;
    const at = new Date(value).getTime();
    return Number.isNaN(at) ? null : Math.max(0, at - now.value);
  });
  const parts = computed(() => (remaining.value === null ? null : countdownParts(remaining.value)));
  const text = computed(() => (parts.value ? countdownText(parts.value) : ''));
  const words = computed(() => (parts.value ? countdownWords(parts.value) : ''));

  watch(remaining, (ms, previous) => {
    if (ms === 0 && previous !== null && previous !== undefined && previous > 0) onZero?.();
  });

  return { remaining, parts, text, words };
}
