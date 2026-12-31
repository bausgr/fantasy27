<!--
  Suggestions (Stats centre): players and head coaches worth a place for the next lock, each with the reasons in words, never
  a number. Each player of the game sees a selection of his own from every list, the same all Round; "Show all" opens the whole
  list. The rules are in app/utils/suggestions.ts; design: design/mockups/suggestions.
-->
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import type { ScheduleResponse } from '@shared/stats';
import type { Market, MarketPlayer } from '@shared/userteams';
import ClubJersey from '~/components/team/ClubJersey.vue';
import { useGameMoved, useGameState } from '~/composables/useGameState';
import { usePublicContent } from '~/composables/usePublicContent';
import { useSessionStore } from '~/stores/session';
import type { StatsIndex } from '~/utils/stats';
import { buildSuggestions, drawSuggestions, suggestionPools, suggestionRound, type ListKey, type SuggestionPosition } from '~/utils/suggestions';
import { displayName } from '~/utils/team';

const props = defineProps<{ stats: StatsIndex }>();
defineEmits<{ open: [player: MarketPlayer] }>();

const LISTS: { key: ListKey; title: string; sub: string; show: number }[] = [
  { key: 'top', title: 'Top picks', sub: 'Who should score the most this Round.', show: 5 },
  { key: 'value', title: 'Best value', sub: 'Good players for a low price.', show: 5 },
  { key: 'gems', title: 'Hidden gems', sub: 'Good players that few teams have.', show: 5 },
  { key: 'coaches', title: 'Head coaches', sub: 'Whose team should win.', show: 3 },
];
/** `name` for screen readers, where the short text on a phone isn't part of the label (WCAG 2.5.3). */
const POSITIONS: { key: SuggestionPosition; label: string; short: string; name?: string }[] = [
  { key: 'ALL', label: 'All', short: 'All' },
  { key: 'G', label: 'Guards', short: 'G' },
  { key: 'F', label: 'Forwards', short: 'F' },
  { key: 'C', label: 'Centers', short: 'C' },
  { key: 'HC', label: 'Coaches', short: 'HC', name: 'HC, head coaches' },
];
const POSITION: Record<MarketPlayer['position'], string> = { G: 'Guard', F: 'Forward', C: 'Center', HC: 'Head coach' };
/** The cross of a player who isn't Ready, as in InjuryBadge. */
const CROSS: Record<string, string> = { EXPECTED: 'bg-[#c2e57f]', GAME_TIME: 'bg-[#f2d16b]', DOUBTFUL: 'bg-[#ff9466]' };
// Bootstrap Icons "house-door-fill" and "airplane-fill" (MIT), as in FixtureTag.
const HOME = 'M6.5 14.5v-3.505c0-.245.25-.495.5-.495h2c.25 0 .5.25.5.5v3.5a.5.5 0 0 0 .5.5h4a.5.5 0 0 0 .5-.5v-7a.5.5 0 0 0-.146-.354L13 5.793V2.5a.5.5 0 0 0-.5-.5h-1a.5.5 0 0 0-.5.5v1.293L8.354 1.146a.5.5 0 0 0-.708 0l-6 6A.5.5 0 0 0 1.5 7.5v7a.5.5 0 0 0 .5.5h4a.5.5 0 0 0 .5-.5';
const AWAY = 'M6.428 1.151C6.708.591 7.213 0 8 0s1.292.592 1.572 1.151C9.861 1.73 10 2.431 10 3v3.691l5.17 2.585a1.5 1.5 0 0 1 .83 1.342V12a.5.5 0 0 1-.582.493l-5.507-.918-.375 2.253 1.318 1.318A.5.5 0 0 1 10.5 16h-5a.5.5 0 0 1-.354-.854l1.319-1.318-.376-2.253-5.507.918A.5.5 0 0 1 0 12v-1.382a1.5 1.5 0 0 1 .83-1.342L6 6.691V3c0-.568.14-1.271.428-1.849';

const session = useSessionStore();
const { state: game, loaded } = useGameState();
// The market has the prices, jerseys, injuries and popularity; the schedule says which games are postponed.
const market = usePublicContent<Market>(() => '/api/public/market', () => session.load());
const schedule = usePublicContent<ScheduleResponse>(() => '/api/public/schedule');
useGameMoved(() => {
  void market.refresh();
  void schedule.refresh();
});

const position = ref<SuggestionPosition>('ALL');
const opened = reactive(new Set<ListKey>());
const error = computed(() => market.error.value || schedule.error.value);
const ready = computed(() => loaded.value && market.data.value !== null && schedule.data.value !== null);

const round = computed(() => suggestionRound(props.stats, game.value?.status ?? null, game.value?.round?.number ?? null));
const suggestions = computed(() => {
  if (!ready.value || round.value === null) return [];
  const games = schedule.data.value!.rounds.flatMap((r) => r.turns.flatMap((t) => t.games));
  const off = new Set(games.filter((g) => g.outcome !== 'PLAYED').map((g) => g.code));
  return buildSuggestions(props.stats, market.data.value!.players, round.value, off);
});
const lists = computed(() => {
  const pools = suggestionPools(suggestions.value, position.value);
  return LISTS.filter((l) => pools[l.key].length).map((l) => {
    const pool = pools[l.key];
    const open = opened.has(l.key);
    return { ...l, pool, open, shown: open ? pool : drawSuggestions(pool, l.show, `${session.user?.id ?? ''}:${round.value}:${l.key}`) };
  });
});

function choose(next: SuggestionPosition) {
  position.value = next;
  opened.clear();
}
function toggle(key: ListKey) {
  if (!opened.delete(key)) opened.add(key);
}
</script>

<template>
  <p v-if="error && !ready" role="alert" class="slab p-6 text-(--bad) font-semibold">{{ error }}</p>
  <p v-else-if="!ready" role="status" class="slab p-6 text-(--muted)">Loading the suggestions…</p>
  <p v-else-if="round === null" class="slab p-6 text-(--muted)">No games to come, so there is nobody to suggest.</p>
  <template v-else>
    <div class="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 mb-6">
      <div class="max-w-[65ch]">
        <h2 class="display font-bold text-3xl leading-tight">Suggestions for Round {{ round }}</h2>
        <p class="mt-1 text-(--muted)">
          Players worth a place in your team, and why.
          <template v-if="session.user">Not everyone sees the same ones: this is your selection.</template>
          <template v-else-if="session.checked"><NuxtLink to="/login?next=%2Fstats%23suggestions" class="underline underline-offset-4 text-(--text)">Sign in</NuxtLink> to get a selection of your own.</template>
          Any game can turn out differently.
        </p>
      </div>
      <div class="flex flex-wrap gap-1" role="group" aria-label="Position">
        <button v-for="p in POSITIONS" :key="p.key" type="button" class="chip tag px-4" :aria-pressed="position === p.key" :aria-label="p.name ?? p.label" @click="choose(p.key)">
          <span class="sm:hidden">{{ p.short }}</span><span class="max-sm:hidden">{{ p.label }}</span>
        </button>
      </div>
    </div>

    <p v-if="!lists.length" class="slab p-6 text-(--muted)">Nobody to suggest here yet: suggestions start once the players have five games.</p>
    <div v-else class="grid gap-x-6 gap-y-8 items-start" :class="lists.length > 1 ? 'xl:grid-cols-2' : 'max-w-[680px]'">
      <section v-for="l in lists" :key="l.key" :aria-labelledby="`suggest-${l.key}`" class="min-w-0">
        <div class="flex items-end justify-between gap-4 mb-2.5">
          <div class="min-w-0">
            <h3 :id="`suggest-${l.key}`" class="display font-bold text-2xl leading-tight">{{ l.title }}</h3>
            <p class="text-sm text-(--muted)">{{ l.sub }}</p>
          </div>
          <button
            v-if="l.pool.length > l.show"
            type="button"
            :aria-expanded="l.open"
            :aria-label="`${l.open ? 'Show fewer' : `Show all ${l.pool.length}`}: ${l.title}`"
            class="btn btn-ghost rounded-md !px-3 !text-base shrink-0 whitespace-nowrap"
            @click="toggle(l.key)"
          >
            {{ l.open ? 'Show fewer' : `Show all ${l.pool.length}` }}
          </button>
        </div>
        <ul class="grid gap-1.5" :aria-labelledby="`suggest-${l.key}`">
          <li v-for="s in l.shown" :key="s.player.id" class="relative bg-(--panel) hover:bg-(--panel-2) rounded-[10px] px-3 sm:px-4 py-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 sm:gap-x-4">
            <ClubJersey :team-code="s.player.teamCode" :tag="s.player.teamTag" :number="s.player.jerseyNumber" :coach="s.player.position === 'HC'" size="court" />
            <div class="min-w-0">
              <div class="flex items-start justify-between gap-3">
                <!-- ::after makes the whole row open the pop-up. -->
                <button type="button" class="min-w-0 text-left cursor-pointer display font-normal text-base leading-tight uppercase after:absolute after:inset-0 after:rounded-[10px]" @click="$emit('open', s.player)">
                  <span class="font-bold text-[17px]">{{ displayName(s.player.surname) }}</span> {{ displayName(s.player.firstName) }}
                </button>
                <span class="shrink-0 whitespace-nowrap display font-bold text-[17px] leading-tight">{{ s.player.price?.toFixed(1) }} <span class="text-xs font-semibold text-(--muted)">CR</span></span>
              </div>
              <p class="mt-0.5 text-sm text-(--muted) flex flex-wrap gap-x-1.5">
                <span>{{ POSITION[s.player.position] }}, {{ s.club }}</span>
                <span class="venue text-(--text)">
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" class="overflow-visible" aria-hidden="true">
                    <path :d="s.home ? HOME : AWAY" :transform="s.home ? undefined : 'rotate(45 8 8)'" />
                  </svg>
                  {{ s.home ? 'home to' : 'away at' }} {{ s.opponent }}
                </span>
              </p>
              <ul class="mt-2 grid gap-0.5 leading-snug" aria-label="Why">
                <li v-for="(reason, i) in s.reasons" :key="reason" class="flex items-start gap-2" :class="{ 'text-(--muted)': i > 0 }">
                  <svg width="16" height="16" viewBox="0 0 16 16" class="mt-[3px] shrink-0 text-(--orange)" aria-hidden="true">
                    <circle cx="8" cy="8" r="8" fill="currentColor" opacity="0.18" />
                    <path d="m4.8 8.3 2.2 2.2 4.3-4.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                  <span>{{ reason }}</span>
                </li>
              </ul>
              <p v-if="s.player.position !== 'HC' && s.player.availabilityStatus !== 'READY'" class="mt-2 text-sm flex items-start gap-2">
                <span class="w-4 h-4 mt-0.5 shrink-0 rounded-sm grid place-items-center text-white" :class="CROSS[s.player.availabilityStatus] ?? 'bg-[#ffb347]'">
                  <svg width="10" height="10" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" /></svg>
                </span>
                <span><strong>{{ s.player.availability }}</strong><template v-if="s.player.availabilityNote">: {{ s.player.availabilityNote }}</template></span>
              </p>
            </div>
          </li>
        </ul>
      </section>
    </div>
  </template>
</template>
