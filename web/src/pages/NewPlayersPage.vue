<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { api } from '@/api/client';
import type { GamePlayer, GameSettings, RoundsResponse } from '@/api/types';
import LoadState from '@/components/LoadState.vue';
import PaginationBar from '@/components/PaginationBar.vue';
import ToneBadge from '@/components/ToneBadge.vue';
import { useList } from '@/composables/useList';
import { seasonLabel } from '@/lib/format';
import { credits, POSITIONS } from '@/lib/game';
import { useSeasonStore } from '@/stores/season';
import { useToastStore } from '@/stores/toast';

// Players who joined a club during the season: the Build game players job marks each row it creates with the
// Round current at the time. They need a price before they show in the market (buying still needs Trades open).
const toast = useToastStore();
const season = useSeasonStore();

const rounds = ref<{ id: number; name: string }[]>([]);
const round = ref('');
const missingOnly = ref(false);

onMounted(async () => {
  try {
    const [settings, list] = await Promise.all([
      api<GameSettings>('/api/game-settings'),
      api<RoundsResponse>('/api/rounds', { query: { season: season.current } }),
    ]);
    rounds.value = list.items.map((r) => ({ id: r.id, name: r.name }));
    // The current Round by default: the players added since the previous one.
    if (settings.currentRoundId && settings.seasonCode === season.current) round.value = String(settings.currentRoundId);
  } catch {
    // The filter still works on "All Rounds".
  }
});

const { data, loading, error, page, reload } = useList<GamePlayer>('/api/game-players', () => ({
  season: season.current,
  added: 'true',
  addedRound: round.value,
  noPrice: missingOnly.value ? 'true' : '',
  sort: 'team',
}));

const positionLabel = (code: string) => POSITIONS.find((p) => p.value === code)?.label ?? code;

// Inline price entry: sets the initial value and the price together (and locks the row, as every panel edit does).
const prices = reactive<Record<number, string>>({});
const errors = reactive<Record<number, string | undefined>>({});
const saving = reactive<Record<number, boolean>>({});
async function savePrice(player: GamePlayer) {
  const value = (prices[player.id] ?? '').trim();
  errors[player.id] = undefined;
  if (!value) {
    errors[player.id] = 'Enter a price.';
    return;
  }
  saving[player.id] = true;
  try {
    await api<GamePlayer>(`/api/game-players/${player.id}`, { method: 'PATCH', body: { initialValue: value, price: value } });
    toast.show(`${player.name}: price set to ${Number(value).toFixed(1)} cr.`);
    delete prices[player.id];
    void reload();
  } catch (err) {
    errors[player.id] = err instanceof Error ? err.message : 'Could not save the price.';
  } finally {
    saving[player.id] = false;
  }
}
</script>

<template>
  <h1 class="sr-only">New players</h1>
  <section class="card min-w-0" aria-labelledby="np-title">
    <div class="border-b border-slate-200 px-4 pt-4">
      <h2 id="np-title" class="font-semibold text-slate-900">New players · {{ seasonLabel(season.current) }}</h2>
      <p class="mt-1 max-w-3xl text-sm text-slate-600">
        Players who joined a club during the season, added by “Build game players” while a Round was current. Give each a price: they show in the
        market as soon as they have one. Rounds before they joined show “–” in their statistics.
      </p>
    </div>
    <div class="flex flex-wrap items-end gap-3 border-b border-slate-200 p-4">
      <div>
        <label for="np-round" class="mb-1.5 block text-sm font-medium text-slate-700">Added in</label>
        <select id="np-round" v-model="round" class="field">
          <option value="">All Rounds</option>
          <option v-for="r in rounds" :key="r.id" :value="String(r.id)">{{ r.name }}</option>
        </select>
      </div>
      <label class="flex h-10 items-center gap-2 text-sm text-slate-700">
        <input v-model="missingOnly" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> Missing a price only
      </label>
    </div>
    <div class="relative overflow-x-auto">
      <table class="w-full text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">Player</th>
            <th scope="col" class="th">Club</th>
            <th scope="col" class="th hidden sm:table-cell">Position</th>
            <th scope="col" class="th hidden md:table-cell">Added</th>
            <th scope="col" class="th">Price</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="p in data?.items" :key="p.id" :class="{ 'bg-amber-50': p.price === null }">
            <td class="td">
              <RouterLink :to="`/players/${p.playerCode}`" class="font-medium text-slate-900 hover:text-brand-700">{{ p.name }}</RouterLink>
              <p class="text-xs text-slate-600">{{ p.playerCode }}<template v-if="!p.active"> · inactive</template></p>
            </td>
            <td class="td">{{ p.teamName }}</td>
            <td class="td hidden sm:table-cell">{{ positionLabel(p.position) }}</td>
            <td class="td hidden md:table-cell">{{ p.addedRound ? `Round ${p.addedRound.number}` : '—' }}</td>
            <td class="td">
              <div v-if="p.price !== null" class="flex items-center gap-2">
                <span class="num font-medium text-slate-900">{{ credits(p.price) }}</span>
              </div>
              <form v-else class="flex flex-wrap items-start gap-2" novalidate @submit.prevent="savePrice(p)">
                <ToneBadge tone="warn" label="No price" class="mt-2" />
                <div>
                  <label :for="`np-price-${p.id}`" class="sr-only">Price of {{ p.name }} (credits)</label>
                  <input
                    :id="`np-price-${p.id}`"
                    v-model="prices[p.id]"
                    class="field h-9 w-24"
                    inputmode="decimal"
                    placeholder="e.g. 6.5"
                    :aria-invalid="errors[p.id] ? true : undefined"
                    :aria-describedby="errors[p.id] ? `np-price-${p.id}-error` : undefined"
                  />
                  <p v-if="errors[p.id]" :id="`np-price-${p.id}-error`" class="mt-1 text-xs text-rose-800">{{ errors[p.id] }}</p>
                </div>
                <button type="submit" class="btn-secondary h-9" :disabled="saving[p.id]">Save price</button>
              </form>
            </td>
          </tr>
        </tbody>
      </table>
      <LoadState :loading="loading" :error="error" :empty="!data?.items.length" empty-text="No players added during the season yet." />
    </div>
    <PaginationBar v-if="data" v-model="page" :pages="data.pages" :total="data.total" label="new players" />
  </section>
</template>
