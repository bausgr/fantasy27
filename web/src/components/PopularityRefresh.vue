<!-- When the players' popularity (the share of teams that have them) was last counted, and a button to count it now. -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '@/api/client';
import { useSubmit } from '@/composables/useSubmit';
import { formatDateTime } from '@/lib/format';
import { useToastStore } from '@/stores/toast';

const toast = useToastStore();
/** Undefined until known; null: never counted. */
const updatedAt = ref<string | null>();
const refresh = useSubmit();

onMounted(async () => {
  try {
    updatedAt.value = (await api<{ updatedAt: string | null }>('/api/game-players/popularity')).updatedAt;
  } catch {
    // Only the time is missing: the button works without it.
  }
});

async function refreshNow() {
  const result = await refresh.run(() => api<{ updatedAt: string; changed: number }>('/api/game-players/popularity', { method: 'POST' }));
  if (!result.ok) {
    toast.show(refresh.message.value ?? 'Could not refresh the popularity.', 'error');
    return;
  }
  updatedAt.value = result.value.updatedAt;
  toast.show(`Popularity refreshed: ${result.value.changed} ${result.value.changed === 1 ? 'player' : 'players'} changed.`);
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-slate-600">
    <p>
      Popularity on the player site{{ updatedAt === undefined ? '' : updatedAt ? `: updated ${formatDateTime(updatedAt)}` : ': not counted yet' }}. It refreshes every hour and after each lock.
    </p>
    <button type="button" class="btn-secondary" :disabled="refresh.saving.value" @click="refreshNow">
      <i class="fa-solid fa-rotate" aria-hidden="true"></i>{{ refresh.saving.value ? 'Refreshing…' : 'Refresh now' }}
    </button>
  </div>
</template>
