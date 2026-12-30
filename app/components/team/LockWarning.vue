<!--
  The last 5 minutes before the lock, only while the team has unsaved changes: they are dropped at the lock (Chris,
  2026-12-30). Fixed under the header, so it never moves the court, and it takes no clicks. Screen readers hear it when
  it appears and once more in the last minute, not every second.
-->
<script setup lang="ts">
import { computed } from 'vue';
import { useCountdown } from '~/composables/useCountdown';

const props = defineProps<{
  lockAt: string | null | undefined;
  /** Unsaved changes, and the team can still be changed. */
  active: boolean;
  /** An incomplete team can't be saved yet. */
  incomplete: boolean;
}>();

const WARN_MS = 5 * 60_000;
const LAST_MS = 60_000;

const { remaining, parts } = useCountdown(() => (props.active ? props.lockAt : null));
const shown = computed(() => remaining.value !== null && remaining.value > 0 && remaining.value <= WARN_MS);
const clock = computed(() => (parts.value ? `${parts.value.minutes}:${String(parts.value.seconds).padStart(2, '0')}` : ''));
const advice = computed(() =>
  props.incomplete ? 'Complete your team and save it, or your changes will be lost.' : 'Save your changes or they will be lost.',
);
const spoken = computed(() => (shown.value ? `Your team locks in less than ${remaining.value! <= LAST_MS ? 'a minute' : '5 minutes'}. ${advice.value}` : ''));
</script>

<template>
  <div class="fixed inset-x-0 top-20 z-30 px-4 lg:pl-64 xl:pr-[26.5rem] flex justify-center pointer-events-none">
    <p class="sr-only" aria-live="polite">{{ spoken }}</p>
    <p v-if="shown" class="w-full max-w-md bg-(--panel-2) border-l-4 border-(--orange) px-4 py-3 shadow-2xl" aria-hidden="true" data-testid="lock-warning">
      <strong class="tabular-nums">Locks in {{ clock }}.</strong> {{ advice }}
    </p>
  </div>
</template>
