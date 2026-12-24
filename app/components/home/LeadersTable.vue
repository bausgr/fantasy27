<!-- Top 5 players by base score (PIR + 10% on a win). -->
<script setup lang="ts">
import { useId } from 'vue';
import type { Leader } from '~/types/api';

defineProps<{ title: string; subtitle?: string; items: Leader[] }>();
const id = useId();
</script>

<template>
  <section :aria-labelledby="id" class="slab min-w-0">
    <h3 :id="id" class="display font-bold text-xl uppercase px-4 pt-3 pb-2">
      {{ title }} <span v-if="subtitle" class="text-sm font-normal normal-case text-(--muted) font-[Barlow]">{{ subtitle }}</span>
    </h3>
    <table v-if="items.length" class="w-full text-sm table-fixed">
      <colgroup><col /><col class="w-20" /></colgroup>
      <thead class="sr-only">
        <tr><th scope="col">Player</th><th scope="col">Score</th></tr>
      </thead>
      <tbody>
        <tr v-for="(p, i) in items" :key="p.playerCode" class="border-t border-(--line)">
          <td class="px-4 py-2 min-w-0">
            <span class="flex items-center gap-2 min-h-9 min-w-0 max-w-full">
              <span class="num w-5" :class="i === 0 ? 'text-(--orange)' : 'text-(--muted)'">{{ i + 1 }}</span>
              <span class="font-semibold uppercase tracking-wide truncate">{{ p.surname }} <span class="normal-case">{{ p.firstName }}</span></span>
              <span class="text-(--muted)">({{ p.teamTag }})</span>
            </span>
          </td>
          <td class="px-4 py-2 text-right num text-xl">{{ p.score.toFixed(1) }}</td>
        </tr>
      </tbody>
    </table>
    <p v-else class="px-4 pb-4 text-sm text-(--muted)">No games played yet.</p>
  </section>
</template>
