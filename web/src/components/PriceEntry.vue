<script setup lang="ts">
import { ref } from 'vue';
import { api } from '@/api/client';
import type { GamePlayer } from '@/api/types';
import ToneBadge from '@/components/ToneBadge.vue';
import { credits } from '@/lib/game';
import { useToastStore } from '@/stores/toast';

// Inline price entry for a game player with no price: sets the initial value and the price together (and locks
// the row, as every panel edit does). Used by the New players and Missing prices pages.
const props = defineProps<{ player: Pick<GamePlayer, 'id' | 'name'>; idPrefix: string }>();
const emit = defineEmits<{ saved: [player: GamePlayer] }>();

const toast = useToastStore();
const value = ref('');
const error = ref<string>();
const saving = ref(false);
const inputId = `${props.idPrefix}-price-${props.player.id}`;

async function save() {
  const price = value.value.trim();
  error.value = undefined;
  if (!price) {
    error.value = 'Enter a price.';
    return;
  }
  saving.value = true;
  try {
    // ifNoPrice: the server refuses (409) if someone set a price meanwhile, instead of overwriting it.
    const saved = await api<GamePlayer>(`/api/game-players/${props.player.id}`, {
      method: 'PATCH',
      query: { ifNoPrice: 'true' },
      body: { initialValue: price, price },
    });
    // The saved row's price, not the typed text ("6,5" is saved as 6.5).
    toast.show(`${props.player.name}: price set to ${credits(saved.price)}.`);
    value.value = '';
    emit('saved', saved);
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Could not save the price.';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <form class="flex flex-wrap items-start gap-2" novalidate @submit.prevent="save">
    <ToneBadge tone="warn" label="No price" class="mt-2" />
    <div>
      <label :for="inputId" class="sr-only">Price of {{ player.name }} (credits)</label>
      <input
        :id="inputId"
        v-model="value"
        class="field h-9 w-24"
        inputmode="decimal"
        placeholder="e.g. 6.5"
        :aria-invalid="error ? true : undefined"
        :aria-describedby="error ? `${inputId}-error` : undefined"
      />
      <p v-if="error" :id="`${inputId}-error`" class="mt-1 text-xs text-rose-800">{{ error }}</p>
    </div>
    <button type="submit" class="btn-secondary h-9" :disabled="saving">Save price</button>
  </form>
</template>
