<!-- The player market, most expensive first: search, position chips, club and max price, each row with his average and the share of teams that have him (AVG FPT and POP), then Buy (price; dimmed when he costs too much, and it opens his card) or Sell per row. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { Market, MarketPlayer, TeamPlayerView } from '@shared/userteams';
import AvailabilityBar from '~/components/AvailabilityBar.vue';
import HotBadge from '~/components/team/HotBadge.vue';
import InjuryBadge from '~/components/team/InjuryBadge.vue';
import PlayerPhoto from '~/components/team/PlayerPhoto.vue';
import { fullName, matchupLabel, shortName } from '~/utils/team';

const props = defineProps<{ market: Market | null; error: string; inTeam: ReadonlySet<number>; canTrade: boolean; closedText: string; /** Credits left. */ bank: number }>();
const emit = defineEmits<{ buy: [player: MarketPlayer]; sell: [player: TeamPlayerView]; open: [player: TeamPlayerView] }>();
/** The position chip: the page sets it when an empty slot is clicked. */
const position = defineModel<'ALL' | 'G' | 'F' | 'C' | 'HC'>('position', { required: true });

const POSITIONS = ['ALL', 'G', 'F', 'C', 'HC'] as const;
const search = ref('');
const club = ref('');
const maxPrice = ref<number | null>(null);
const searchInput = ref<HTMLInputElement | null>(null);

/** Not Ready: the injury badge at the end of his name row. */
const isHurt = (p: MarketPlayer) => p.position !== 'HC' && p.availabilityStatus !== 'READY';

const priceCeiling = computed(() => Math.ceil(Math.max(0, ...(props.market?.players.map((p) => p.price ?? 0) ?? [0]))));
const maxShown = computed(() => maxPrice.value ?? priceCeiling.value);
const clubs = computed(() => {
  const seen = new Map<string, string>();
  for (const p of props.market?.players ?? []) seen.set(p.teamCode, p.teamName);
  return [...seen].sort((a, b) => a[1].localeCompare(b[1]));
});

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase();
  const list = (props.market?.players ?? []).filter(
    (p) =>
      (position.value === 'ALL' ? p.position !== 'HC' : p.position === position.value) &&
      (!club.value || p.teamCode === club.value) &&
      (p.price ?? 0) <= maxShown.value &&
      (!q || `${p.firstName} ${p.surname}`.toLowerCase().includes(q)),
  );
  return list.sort((a, b) => (b.price ?? 0) - (a.price ?? 0) || a.surname.localeCompare(b.surname));
});
const countText = computed(() => {
  const n = filtered.value.length;
  const noun = position.value === 'HC' ? (n === 1 ? 'coach' : 'coaches') : n === 1 ? 'player' : 'players';
  return `${n} ${noun}`;
});

/** While trades are open: he costs more than the credits left (compared in tenths). His price is dimmed and opens his card. */
const tooExpensive = (p: MarketPlayer) => props.canTrade && p.price !== null && Math.round(p.price * 10) > Math.round(props.bank * 10);

// Screen readers hear the count once typing pauses, not after every keystroke.
const ANNOUNCE_DELAY_MS = 800;
const announced = ref('');
let announceTimer: ReturnType<typeof setTimeout> | undefined;
watch(countText, (text) => {
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => (announced.value = text), ANNOUNCE_DELAY_MS);
});
onBeforeUnmount(() => clearTimeout(announceTimer));

function focusSearch() {
  searchInput.value?.focus();
}
defineExpose({ focusSearch });
</script>

<template>
  <!-- From xl up it never moves: it sticks where it starts (header and back link, 117px), always as high as the window allows, few players or many; only the list scrolls. -->
  <section aria-labelledby="market-h" class="min-w-0 slab xl:sticky xl:top-[117px] xl:self-start xl:flex xl:flex-col xl:h-[max(30rem,calc(100dvh-141px))]">
    <div class="p-4 border-b border-(--line) grid gap-3">
      <div class="flex items-baseline justify-between gap-3">
        <h2 id="market-h" class="display font-bold text-3xl">Players</h2>
        <p v-if="!canTrade" class="text-sm text-(--muted)">{{ closedText }}</p>
      </div>
      <label class="sr-only" for="market-q">Search players</label>
      <input id="market-q" ref="searchInput" v-model="search" class="field" type="search" placeholder="Search by name" autocomplete="off" />
      <div class="flex gap-1" role="group" aria-label="Position">
        <button v-for="p in POSITIONS" :key="p" type="button" class="chip tag px-3 aria-pressed:bg-(--orange) aria-pressed:text-(--on-orange)" :aria-pressed="position === p" @click="position = p">
          {{ p === 'ALL' ? 'All' : p }}
        </button>
      </div>
      <div>
        <label class="text-xs text-(--muted)" for="market-club">Team</label>
        <select id="market-club" v-model="club" class="field">
          <option value="">All teams</option>
          <option v-for="[code, name] in clubs" :key="code" :value="code">{{ name }}</option>
        </select>
      </div>
      <label class="flex items-center gap-3 text-sm text-(--muted)">
        Max price
        <input type="range" min="0" :max="priceCeiling" step="0.5" :value="maxShown" class="flex-1 accent-(--orange)" @input="maxPrice = Number(($event.target as HTMLInputElement).value)" />
        <output class="num text-lg text-(--text) w-10">{{ maxShown.toFixed(1) }}</output>
      </label>
    </div>
    <p class="px-4 py-2 text-sm text-(--muted) border-b border-(--line)">{{ market ? countText : error || 'Loading players…' }}</p>
    <p class="sr-only" aria-live="polite">{{ announced }}</p>
    <ul class="max-h-[70dvh] xl:max-h-none xl:min-h-0 xl:flex-1 relative overflow-y-auto xl:overscroll-contain divide-y divide-(--line)" aria-label="Player list">
      <li v-if="market && !filtered.length" class="p-6 text-(--muted)">No players match these filters. Clear the search or change a filter.</li>
      <!-- Every match is listed; the browser skips drawing the rows out of view. -->
      <li v-for="p in filtered" :key="p.id" class="[content-visibility:auto] [contain-intrinsic-size:auto_66px] flex items-center gap-3 px-4 py-2.5" :class="{ 'bg-(--panel-2)': inTeam.has(p.id) }">
        <button type="button" class="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer" @click="emit('open', p)">
          <span class="sr-only">{{ 'Open player card: ' }}</span>
          <PlayerPhoto :url="p.headshotUrl" :crest="p.position === 'HC' ? p.crestUrl : null" :label="p.position" size="md" />
          <span class="min-w-0 flex-1">
            <span class="flex items-center gap-1.5 font-semibold min-w-0"><span class="text-(--orange) display font-bold">{{ p.position }}</span> <span class="truncate text-sm uppercase">{{ fullName(p) }}</span><HotBadge v-if="p.hot" small /><InjuryBadge v-if="isHurt(p)" class="ml-auto shrink-0" :status="p.availabilityStatus" :label="p.availability" :note="p.availabilityNote" /></span>
            <!-- A head coach is always available. Not Ready: the injury badge already says it. -->
            <AvailabilityBar line stretch :aria-hidden="isHurt(p) || undefined" :status="p.position === 'HC' ? 'READY' : p.availabilityStatus" :label="p.position === 'HC' ? 'Ready' : p.availability" />
            <span class="flex flex-wrap items-baseline justify-between gap-x-2 text-xs text-(--muted)">
              <span>{{ matchupLabel(p.teamTag, market?.fixtures[p.teamCode]) }}</span>
              <span title="Average fantasy points per game"><span aria-hidden="true">AVG<span class="max-sm:hidden"> FPT</span></span><span class="sr-only">Average fantasy points</span> <span class="font-semibold text-(--text) tabular-nums">{{ p.avgScore?.toFixed(1) ?? '–' }}</span></span>
              <span title="Popularity: the share of teams that have him"><span aria-hidden="true">POP</span><span class="sr-only">Popularity</span> <span class="font-semibold text-(--text) tabular-nums">{{ p.pickedPct }}%</span></span>
            </span>
          </span>
        </button>
        <button v-if="inTeam.has(p.id)" type="button" :disabled="!canTrade" class="btn btn-ghost !min-h-11 w-20" :aria-label="`Sell ${shortName(p)}`" @click="emit('sell', p)">Sell</button>
        <button
          v-else-if="tooExpensive(p)"
          type="button"
          class="btn !min-h-11 w-20 tag bg-(--raise) text-(--muted) hover:text-(--text)"
          title="Not enough credits: see his stats"
          :aria-label="`${shortName(p)} costs ${p.price?.toFixed(1)} credits, more than you have left: open player card`"
          @click="emit('open', p)"
        >
          {{ p.price?.toFixed(1) }}
        </button>
        <button v-else type="button" :disabled="!canTrade" class="btn btn-orange !min-h-11 w-20 tag" :aria-label="`Buy ${shortName(p)} for ${p.price?.toFixed(1) ?? '–'} credits`" @click="emit('buy', p)">
          {{ p.price?.toFixed(1) ?? '–' }}
        </button>
      </li>
    </ul>
  </section>
</template>
