<!-- The top 5 players of one category. A click anywhere on a row opens the player pop-up (the button covers the row). -->
<script setup lang="ts">
import { useId } from 'vue';
import PlayerPhoto from '~/components/team/PlayerPhoto.vue';
import type { Leader } from '~/types/api';

const { decimals = 0 } = defineProps<{ title: string; items: Leader[]; decimals?: number }>();
const emit = defineEmits<{ open: [player: Leader] }>();
const id = useId();
</script>

<template>
  <section :aria-labelledby="id" class="slab min-w-0">
    <h3 :id="id" class="display font-bold text-xl uppercase px-4 pt-3 pb-2">
      {{ title }}
    </h3>
    <table v-if="items.length" class="w-full text-sm table-fixed">
      <colgroup><col /><col class="w-14" /></colgroup>
      <thead class="sr-only">
        <tr><th scope="col">Player</th><th scope="col">{{ title }}</th></tr>
      </thead>
      <tbody>
        <tr v-for="(p, i) in items" :key="p.playerCode" class="relative border-t border-(--line) hover:bg-(--panel-2)/60">
          <td class="pl-4 py-2 min-w-0">
            <button type="button" class="flex items-center gap-2 min-h-9 w-full min-w-0 text-left cursor-pointer after:absolute after:inset-0" @click="emit('open', p)">
              <span class="num w-3 shrink-0" :class="i === 0 ? 'text-(--orange)' : 'text-(--muted)'">{{ i + 1 }}</span>
              <!-- The photos show the player down to the waist: zoomed in on the face. -->
              <span class="shrink-0 rounded-full overflow-hidden bg-(--panel-2) [&>img]:scale-[1.8] [&>img]:origin-top">
                <PlayerPhoto :url="p.headshotUrl" :label="p.surname.charAt(0)" size="xs" />
              </span>
              <span class="min-w-0 leading-tight">
                <span class="block uppercase truncate"><span class="font-bold">{{ p.surname }}</span> {{ p.firstName }}</span>
                <span class="block text-xs text-(--muted)">{{ p.teamTag }}</span>
              </span>
            </button>
          </td>
          <td class="pr-4 py-2 text-right num !not-italic !font-normal text-xl">{{ p.value.toFixed(decimals) }}</td>
        </tr>
      </tbody>
    </table>
    <p v-else class="px-4 pb-4 text-sm text-(--muted)">No games played yet.</p>
  </section>
</template>
