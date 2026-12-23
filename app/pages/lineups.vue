<script setup lang="ts">
// Lineups: the games of the game's current Round (else the Round being played or next), grouped by Turn. For the selected game (#gameCode in the
// address), each club's expected starting five (G, G, F, F, C: the most valuable players who aren't Out,
// src/shared/lineups.ts) and bench, with prices and the latest injury report. From the season stats payload.
import { computed, onMounted, ref } from 'vue';
import { expectedLineup } from '@shared/lineups';
import type { StatsGame, StatsPlayer } from '@shared/stats';
import type { TeamPlayerView } from '@shared/userteams';
import AvailabilityBar from '~/components/AvailabilityBar.vue';
import TeamCrest from '~/components/home/TeamCrest.vue';
import PlayerCardDialog from '~/components/team/PlayerCardDialog.vue';
import { useGameState } from '~/composables/useGameState';
import { useSeasonStatsStore } from '~/stores/seasonStats';
import { formatDay, formatTime } from '~/utils/game';
import { cardPlayer, clubTag, fixed, roundGames } from '~/utils/stats';
import { displayName, POSITION_NAME } from '~/utils/team';

definePageMeta({ layout: 'app' });
useHead({ title: 'Lineups' });

const LEGEND = [
  ['READY', 'Ready'],
  ['EXPECTED', 'Expected'],
  ['GAME_TIME', 'Game-time decision'],
  ['QUESTIONABLE', 'Questionable'],
  ['UNCERTAIN', 'Uncertain'],
  ['DOUBTFUL', 'Doubtful'],
  ['OUT', 'Out'],
] as const;

const store = useSeasonStatsStore();
const stats = computed(() => store.stats);
const route = useRoute();
const card = ref<TeamPlayerView | null>(null);
onMounted(() => void store.load());

const { state: game } = useGameState();
// The game's current Round when it has games; else the one the box scores point to (a postponed game of an old Round
// doesn't count there either).
const round = computed(() => {
  const current = game.value?.round?.number;
  if (current && stats.value?.data.games.some((g) => g.round === current)) return current;
  return stats.value?.nextRound ?? null;
});
const games = computed(() => (stats.value && round.value !== null ? roundGames(stats.value.data.games, round.value) : []));
const turns = computed(() => {
  const out: { turn: number | null; games: StatsGame[] }[] = [];
  for (const g of games.value) {
    const last = out.at(-1);
    if (last && last.turn === g.turn) last.games.push(g);
    else out.push({ turn: g.turn, games: [g] });
  }
  return out;
});
const selected = computed(() => games.value.find((g) => `#${g.code}` === route.hash) ?? games.value[0] ?? null);

const clubName = (code: string) => stats.value?.clubs.get(code)?.shortName ?? code;
const crest = (code: string) => stats.value?.clubs.get(code)?.crestUrl ?? null;
const time = (g: StatsGame) => (g.tipOffAt && g.confirmed ? formatTime(g.tipOffAt) : 'TBC');

function lineup(club: string) {
  const players = (stats.value?.data.players ?? []).filter((p) => p.club === club && p.active && p.price !== null);
  return expectedLineup(players);
}
const sides = computed(() => {
  const g = selected.value;
  return g ? [{ club: g.home, right: false, ...lineup(g.home) }, { club: g.away, right: true, ...lineup(g.away) }] : [];
});
function open(p: StatsPlayer) {
  card.value = cardPlayer(p, stats.value?.clubs.get(p.club));
}
</script>

<template>
  <div class="mx-auto max-w-[1200px] px-4 md:px-6 py-8">
    <div class="flex flex-wrap items-end justify-between gap-3 mb-5">
      <h1 class="display font-bold text-4xl md:text-5xl leading-none">
        Lineups{{ round !== null ? ' ' : '' }}<span v-if="round !== null" class="text-(--muted)">Round {{ round }}</span>
      </h1>
      <p class="text-sm text-(--muted) max-w-[52ch]">Expected starters are each club's most valuable available players per position. Bars show the latest injury report.</p>
    </div>

    <p v-if="store.error && !stats" role="alert" class="slab p-6 text-(--bad) font-semibold">{{ store.error }}</p>
    <p v-else-if="!stats" role="status" class="slab p-6 text-(--muted)">Loading the lineups…</p>
    <p v-else-if="!selected" class="slab p-6 text-(--muted)">No games to come this season.</p>
    <template v-else>
      <nav :aria-label="`Round ${round} games`" class="relative flex gap-4 overflow-x-auto scroll-x pb-3 mb-6">
        <div v-for="t in turns" :key="t.turn ?? 'none'" class="shrink-0">
          <p class="text-xs font-bold uppercase tracking-wider text-(--muted) mb-1.5">
            {{ t.turn ? `Turn ${t.turn}` : 'Not in a Turn' }}<template v-if="t.games[0]?.tipOffAt"> · {{ formatDay(t.games[0].tipOffAt) }}</template>
          </p>
          <ul class="flex gap-1.5">
            <li v-for="g in t.games" :key="g.code">
              <NuxtLink
                :to="{ hash: `#${g.code}` }"
                replace
                :aria-current="g.code === selected.code ? 'true' : undefined"
                class="flex flex-col items-center gap-1 px-2.5 py-2 min-w-[92px]"
                :class="g.code === selected.code ? 'bg-(--text) text-(--ink)' : 'bg-(--panel) hover:bg-(--panel-2)'"
              >
                <span class="text-[11px] font-semibold" :class="{ 'text-(--muted)': g.code !== selected.code }">{{ time(g) }}</span>
                <span class="flex items-center gap-1.5" aria-hidden="true">
                  <TeamCrest :code="clubTag(stats.clubs, g.home)" :url="crest(g.home)" size="w-6 h-6" />
                  <TeamCrest :code="clubTag(stats.clubs, g.away)" :url="crest(g.away)" size="w-6 h-6" />
                </span>
                <span class="display font-bold text-sm" aria-hidden="true">{{ clubTag(stats.clubs, g.home) }} · {{ clubTag(stats.clubs, g.away) }}</span>
                <span class="sr-only">{{ clubName(g.home) }} against {{ clubName(g.away) }}, {{ time(g) }}</span>
              </NuxtLink>
            </li>
          </ul>
        </div>
      </nav>

      <section aria-labelledby="game-h" class="slab mb-6">
        <h2 id="game-h" class="sr-only">{{ clubName(selected.home) }} against {{ clubName(selected.away) }}</h2>
        <div class="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 px-4 py-4">
          <span class="flex items-center gap-3 min-w-0">
            <TeamCrest :code="clubTag(stats.clubs, selected.home)" :url="crest(selected.home)" size="w-12 h-12" />
            <span class="display font-bold text-xl sm:text-2xl truncate"><span class="sm:hidden">{{ clubTag(stats.clubs, selected.home) }}</span><span class="hidden sm:inline">{{ clubName(selected.home) }}</span></span>
          </span>
          <span class="text-center">
            <span class="block text-sm text-(--muted)">{{ selected.tipOffAt ? formatDay(selected.tipOffAt, { weekday: 'long', day: 'numeric', month: 'short' }) : 'Date TBC' }}</span>
            <span class="block num text-3xl">{{ time(selected) }}</span>
            <span v-if="selected.turn" class="block text-xs text-(--muted)">Turn {{ selected.turn }}</span>
          </span>
          <span class="flex items-center gap-3 min-w-0 flex-row-reverse text-right">
            <TeamCrest :code="clubTag(stats.clubs, selected.away)" :url="crest(selected.away)" size="w-12 h-12" />
            <span class="display font-bold text-xl sm:text-2xl truncate"><span class="sm:hidden">{{ clubTag(stats.clubs, selected.away) }}</span><span class="hidden sm:inline">{{ clubName(selected.away) }}</span></span>
          </span>
        </div>
      </section>

      <div class="grid gap-8 sm:grid-cols-2">
        <section v-for="s in sides" :key="s.club" :aria-labelledby="`side-${s.club}`" class="min-w-0">
          <h3 :id="`side-${s.club}`" class="flex items-center gap-2 mb-3" :class="{ 'sm:flex-row-reverse sm:text-right': s.right }">
            <TeamCrest :code="clubTag(stats.clubs, s.club)" :url="crest(s.club)" size="w-8 h-8" />
            <span class="display font-bold text-2xl">{{ clubName(s.club) }}</span>
          </h3>
          <template v-for="part in [{ title: 'Starting five', list: s.starters }, { title: 'Bench', list: s.bench }]" :key="part.title">
            <h4 class="text-xs font-bold uppercase tracking-wider text-(--muted) mb-1.5">{{ part.title }}</h4>
            <ul class="grid gap-1.5 mb-5">
              <li v-for="p in part.list" :key="p.id">
                <button
                  type="button"
                  class="w-full grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 bg-(--panel) hover:bg-(--panel-2) px-3 py-2 text-left cursor-pointer min-h-14"
                  @click="open(p)"
                >
                  <span class="w-8 h-8 grid place-items-center display font-extrabold bg-(--panel-2) text-(--orange)">
                    <span aria-hidden="true">{{ p.position }}</span><span class="sr-only">{{ POSITION_NAME[p.position] }}</span>
                  </span>
                  <span class="min-w-0">
                    <span class="block display font-bold text-lg leading-tight uppercase truncate">{{ displayName(p.surname) }}</span>
                    <AvailabilityBar :status="p.availabilityStatus" :label="p.availability" compact />
                  </span>
                  <span class="num text-xl">{{ fixed(p.price) }}<span class="text-xs not-italic font-semibold text-(--muted) ml-0.5">cr</span></span>
                </button>
              </li>
            </ul>
          </template>
        </section>
      </div>

      <section aria-labelledby="legend-h" class="mt-8 slab px-4 py-3">
        <h2 id="legend-h" class="display font-bold text-lg mb-2">Availability</h2>
        <ul class="flex flex-wrap gap-x-6 gap-y-2">
          <li v-for="[status, label] in LEGEND" :key="status"><AvailabilityBar :status="status" :label="label" /></li>
        </ul>
      </section>
    </template>
    <PlayerCardDialog :player="card" @close="card = null" />
  </div>
</template>
