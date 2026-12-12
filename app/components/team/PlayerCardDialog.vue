<!-- Player card: price, availability, season averages, the last 5 games (base score) and the next 5. -->
<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import type { PlayerCard, TeamPlayerView } from '@shared/userteams';
import AvailabilityBar from '~/components/AvailabilityBar.vue';
import HotBadge from '~/components/team/HotBadge.vue';
import PlayerPhoto from '~/components/team/PlayerPhoto.vue';
import { apiRequest } from '~/composables/useApi';
import { formatDay } from '~/utils/game';
import { fullName } from '~/utils/team';

const props = defineProps<{
  player: TeamPlayerView | null;
  /** Where this player of my team can go: the non-drag way to swap (WCAG 2.5.7). Empty: no "Move to". */
  moves?: { slot: number; label: string }[];
}>();
const emit = defineEmits<{ close: []; move: [slot: number] }>();

const dialog = ref<HTMLDialogElement | null>(null);
const card = ref<PlayerCard | null>(null);
const error = ref('');

watch(
  () => props.player,
  async (player) => {
    if (!player) {
      dialog.value?.close();
      return;
    }
    card.value = null;
    error.value = '';
    await nextTick();
    if (!dialog.value?.open) dialog.value?.showModal();
    try {
      const next = await apiRequest<PlayerCard>(`/api/public/players/${encodeURIComponent(player.code)}/card`);
      if (props.player?.code === player.code) card.value = next;
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'The player card could not be loaded.';
    }
  },
);

const avg = (v: number | null) => (v === null ? '–' : v.toFixed(1));
</script>

<template>
  <dialog ref="dialog" aria-labelledby="pc-title" @close="emit('close')" @click.self="dialog?.close()">
    <div v-if="player" class="slab p-6 grid gap-5">
      <div class="flex items-start gap-4">
        <PlayerPhoto :url="player.headshotUrl" :label="player.position" size="lg" />
        <div class="min-w-0 flex-1">
          <h2 id="pc-title" class="display font-bold text-3xl leading-none">{{ fullName(player) }}</h2>
          <p v-if="player.hot" class="flex items-center gap-1.5 text-sm font-semibold text-[#f2c14e] mt-1"><span aria-hidden="true"><HotBadge small /></span>Hot: beat his price 3 Rounds in a row</p>
          <p class="text-sm text-(--muted) mt-1">{{ player.position }} · {{ player.teamName }}</p>
          <p v-if="player.position !== 'HC'" class="mt-1"><AvailabilityBar :status="player.availabilityStatus" :label="player.availability" /></p>
        </div>
        <button type="button" class="w-10 h-10 grid place-items-center text-(--muted) hover:text-(--text) cursor-pointer" aria-label="Close" @click="dialog?.close()">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      <dl class="grid grid-cols-3 sm:grid-cols-6 gap-px bg-(--line) border border-(--line)">
        <div class="bg-(--panel) px-3 py-2"><dt class="text-xs text-(--muted)">Price</dt><dd class="num text-2xl">{{ player.price?.toFixed(1) ?? '–' }}</dd></div>
        <template v-if="card">
          <div class="bg-(--panel) px-3 py-2"><dt class="text-xs text-(--muted)">Avg score</dt><dd class="num text-2xl text-(--orange)">{{ avg(card.averages.score) }}</dd></div>
          <div class="bg-(--panel) px-3 py-2"><dt class="text-xs text-(--muted)">Points</dt><dd class="num text-2xl">{{ avg(card.averages.points) }}</dd></div>
          <div class="bg-(--panel) px-3 py-2"><dt class="text-xs text-(--muted)">Rebounds</dt><dd class="num text-2xl">{{ avg(card.averages.rebounds) }}</dd></div>
          <div class="bg-(--panel) px-3 py-2"><dt class="text-xs text-(--muted)">Assists</dt><dd class="num text-2xl">{{ avg(card.averages.assists) }}</dd></div>
          <div class="bg-(--panel) px-3 py-2"><dt class="text-xs text-(--muted)">Minutes</dt><dd class="num text-2xl">{{ avg(card.averages.minutes) }}</dd></div>
        </template>
      </dl>
      <section v-if="moves?.length" aria-labelledby="pc-move">
        <h3 id="pc-move" class="display font-bold text-xl mb-2">Move to</h3>
        <ul class="flex flex-wrap gap-2">
          <li v-for="m in moves" :key="m.slot">
            <button type="button" class="btn btn-ghost !min-h-11 !px-3 text-sm" @click="emit('move', m.slot)">{{ m.label }}</button>
          </li>
        </ul>
      </section>
      <p v-if="error" role="alert" class="text-sm text-(--bad) font-semibold">{{ error }}</p>
      <p v-else-if="!card" class="text-sm text-(--muted)" role="status">Loading the player card…</p>
      <div v-else class="grid gap-5 sm:grid-cols-2">
        <section aria-labelledby="pc-last">
          <h3 id="pc-last" class="display font-bold text-xl mb-2">Last games</h3>
          <p v-if="!card.last.length" class="text-sm text-(--muted)">No games played yet.</p>
          <table v-else class="w-full text-sm">
            <caption class="sr-only">Last games: date, opponent and base score</caption>
            <thead><tr class="text-left text-(--muted)"><th scope="col" class="py-1">Date</th><th scope="col" class="py-1">Opponent</th><th scope="col" class="py-1 text-right">Score</th></tr></thead>
            <tbody>
              <tr v-for="g in card.last" :key="g.gameCode" class="border-t border-(--line)">
                <td class="py-1.5">{{ formatDay(g.date) }}</td>
                <td class="py-1.5">{{ g.home ? 'v' : '@' }} {{ g.opponent.shortName }}</td>
                <td class="py-1.5 text-right num text-lg">{{ g.score.toFixed(1) }}</td>
              </tr>
            </tbody>
          </table>
        </section>
        <section aria-labelledby="pc-next">
          <h3 id="pc-next" class="display font-bold text-xl mb-2">Next games</h3>
          <p v-if="!card.next.length" class="text-sm text-(--muted)">No games scheduled.</p>
          <table v-else class="w-full text-sm">
            <caption class="sr-only">Next games: Round, date and opponent</caption>
            <thead><tr class="text-left text-(--muted)"><th scope="col" class="py-1">Round</th><th scope="col" class="py-1">Date</th><th scope="col" class="py-1">Opponent</th></tr></thead>
            <tbody>
              <tr v-for="g in card.next" :key="g.gameCode" class="border-t border-(--line)">
                <td class="py-1.5">R{{ g.round }}</td>
                <td class="py-1.5">{{ formatDay(g.date) }}</td>
                <td class="py-1.5">{{ g.home ? 'v' : '@' }} {{ g.opponent.shortName }}</td>
              </tr>
            </tbody>
          </table>
        </section>
      </div>
    </div>
  </dialog>
</template>
