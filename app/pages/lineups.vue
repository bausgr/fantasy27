<script setup lang="ts">
// Lineups: the games of the game's current Round (else the Round being played or next), grouped by Turn. For the selected game (#gameCode in the
// address), each club's expected starting five (G, G, F, F, C: the most valuable players who aren't Out,
// src/shared/lineups.ts), the bench and, apart, the players who are Out, with prices and the latest injury report. From the season stats payload.
// From a game's tip-off until its Turn is completed, each player's fantasy points so far take the place of his price,
// and the game's score the place of its date and time.
import { computed, onMounted, ref, watch } from 'vue';
import { expectedLineup } from '@shared/lineups';
import type { StatsGame, StatsPlayer } from '@shared/stats';
import type { LiveScores, TeamPlayerView } from '@shared/userteams';
import AvailabilityBar from '~/components/AvailabilityBar.vue';
import TeamCrest from '~/components/home/TeamCrest.vue';
import PlayerCardDialog from '~/components/team/PlayerCardDialog.vue';
import { apiRequest } from '~/composables/useApi';
import { useGameState } from '~/composables/useGameState';
import { useSeasonStatsStore } from '~/stores/seasonStats';
import { formatDay, formatTime } from '~/utils/game';
import { cardPlayer, clubTag, fixed, roundGames } from '~/utils/stats';
import { displayName, POSITION_NAME, shortPoints } from '~/utils/team';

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

const live = ref<LiveScores | null>(null);
// The game state is read again every minute: the live points with it. A failed read keeps the old ones.
watch(
  game,
  async (state) => {
    if (state?.status !== 'GAME_LOCKED' && state?.status !== 'CHECK_LIVE_SCORES') {
      live.value = null;
      return;
    }
    try {
      live.value = await apiRequest<LiveScores>('/api/public/live-scores');
    } catch {
      // The next minute tries again.
    }
  },
  { immediate: true },
);
/** His points so far in the selected game; undefined before its tip-off (then his price is shown). */
const livePoints = (p: StatsPlayer) => (live.value && live.value.turn === selected.value?.turn ? live.value.players[p.id] : undefined);

/** The selected game's score: so far while it is on, else the result; null before it starts (then its date and time are shown). */
const score = computed(() => {
  const g = selected.value;
  if (!g) return null;
  const now = live.value?.games[g.code];
  if (now) return now;
  return g.played && g.homeScore !== null && g.awayScore !== null ? { home: g.homeScore, away: g.awayScore } : null;
});

const clubName = (code: string) => stats.value?.clubs.get(code)?.shortName ?? code;
const crest = (code: string) => stats.value?.clubs.get(code)?.crestUrl ?? null;
const time = (g: StatsGame) => (g.tipOffAt && g.confirmed ? formatTime(g.tipOffAt) : 'TBC');

function lineup(club: string) {
  const players = (stats.value?.data.players ?? []).filter((p) => p.club === club && p.active && p.price !== null);
  const { starters, bench } = expectedLineup(players);
  const isOut = (p: StatsPlayer) => p.availabilityStatus === 'OUT';
  return { club, starters, bench: bench.filter((p) => !isOut(p)), out: bench.filter(isOut) };
}
/** Starting five, bench and Out, each with both clubs' players; a part neither club has anyone in is left out. */
const PARTS = [
  { key: 'starters', title: 'Starting five' },
  { key: 'bench', title: 'Bench' },
  { key: 'out', title: 'Out' },
] as const;
const parts = computed(() => {
  const g = selected.value;
  if (!g) return [];
  const clubs = [lineup(g.home), lineup(g.away)];
  return PARTS.map(({ key, title }) => ({ key, title, sides: clubs.map((c) => ({ club: c.club, list: c[key] })) })).filter((part) => part.sides.some((side) => side.list.length));
});
function open(p: StatsPlayer) {
  card.value = cardPlayer(p, stats.value?.clubs.get(p.club));
}
</script>

<template>
  <div class="mx-auto max-w-[1200px] px-4 md:px-6 py-8">
    <h1 class="sr-only">Lineups{{ round !== null ? ` Round ${round}` : '' }}</h1>

    <p v-if="store.error && !stats" role="alert" class="bg-(--panel) rounded-[10px] p-6 text-(--bad) font-semibold">{{ store.error }}</p>
    <p v-else-if="!stats" role="status" class="bg-(--panel) rounded-[10px] p-6 text-(--muted)">Loading the lineups…</p>
    <p v-else-if="!selected" class="bg-(--panel) rounded-[10px] p-6 text-(--muted)">No games to come this season.</p>
    <template v-else>
      <nav :aria-label="`Round ${round} games`" class="relative flex gap-8 overflow-x-auto scroll-x pb-3 mb-6">
        <div v-for="t in turns" :key="t.turn ?? 'none'" class="shrink-0">
          <p class="text-[11px] font-bold uppercase tracking-wider text-(--muted) mb-1.5">
            {{ t.turn ? `Turn ${t.turn}` : 'Not in a Turn' }}<template v-if="t.games[0]?.tipOffAt"> · {{ formatDay(t.games[0].tipOffAt) }}</template>
          </p>
          <ul class="flex gap-3">
            <li v-for="g in t.games" :key="g.code">
              <NuxtLink
                :to="{ hash: `#${g.code}` }"
                replace
                :aria-current="g.code === selected.code ? 'true' : undefined"
                class="flex flex-col items-center gap-1 rounded-[10px] px-3.5 py-3 min-w-[92px]"
                :class="g.code === selected.code ? 'bg-(--text) text-(--ink) crests-on-light' : 'bg-(--panel) hover:bg-(--panel-2)'"
              >
                <span class="text-[11px] font-semibold" :class="{ 'text-(--muted)': g.code !== selected.code }">{{ time(g) }}</span>
                <span class="flex items-center gap-1.5" aria-hidden="true">
                  <TeamCrest :code="clubTag(stats.clubs, g.home)" :url="crest(g.home)" size="w-6 h-6" />
                  <TeamCrest :code="clubTag(stats.clubs, g.away)" :url="crest(g.away)" size="w-6 h-6" />
                </span>
                <span class="display font-normal text-[13px]" aria-hidden="true">{{ clubTag(stats.clubs, g.home) }} · {{ clubTag(stats.clubs, g.away) }}</span>
                <span class="sr-only">{{ clubName(g.home) }} against {{ clubName(g.away) }}, {{ time(g) }}</span>
              </NuxtLink>
            </li>
          </ul>
        </div>
      </nav>

      <section aria-labelledby="game-h" class="bg-(--panel) rounded-[10px] mb-6 mx-auto max-w-3xl">
        <h2 id="game-h" class="sr-only">{{ clubName(selected.home) }} against {{ clubName(selected.away) }}</h2>
        <div class="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:gap-3 p-4 sm:p-6">
          <span class="flex items-center gap-2 sm:gap-3 min-w-0">
            <TeamCrest :code="clubTag(stats.clubs, selected.home)" :url="crest(selected.home)" size="w-9 h-9 sm:w-12 sm:h-12" />
            <span class="display font-normal text-lg sm:text-xl truncate"><span class="sm:hidden">{{ clubTag(stats.clubs, selected.home) }}</span><span class="hidden sm:inline">{{ clubName(selected.home) }}</span></span>
          </span>
          <span v-if="score" class="num text-xl sm:text-3xl whitespace-nowrap" data-testid="game-score">{{ score.home }} – {{ score.away }}</span>
          <span v-else class="text-center">
            <span v-if="selected.tipOffAt" class="block text-xl sm:text-2xl leading-tight">
              <span aria-hidden="true">{{ formatDay(selected.tipOffAt, { day: 'numeric', month: 'numeric' }) }}</span>
              <span class="sr-only">{{ formatDay(selected.tipOffAt, { weekday: 'long', day: 'numeric', month: 'long' }) }}</span>
            </span>
            <span v-else class="block text-base leading-tight">Date TBC</span>
            <span class="block text-sm text-(--muted)">{{ time(selected) }}</span>
          </span>
          <span class="flex items-center gap-2 sm:gap-3 min-w-0 flex-row-reverse text-right">
            <TeamCrest :code="clubTag(stats.clubs, selected.away)" :url="crest(selected.away)" size="w-9 h-9 sm:w-12 sm:h-12" />
            <span class="display font-normal text-lg sm:text-xl truncate"><span class="sm:hidden">{{ clubTag(stats.clubs, selected.away) }}</span><span class="hidden sm:inline">{{ clubName(selected.away) }}</span></span>
          </span>
        </div>
      </section>

      <!-- One box for both clubs, mirrored as in the game header: home from the left, away from the right, the prices in the middle. -->
      <section v-for="part in parts" :key="part.key" :aria-labelledby="`part-${part.key}`" class="mb-8 mx-auto max-w-3xl">
        <h3 :id="`part-${part.key}`" class="display font-bold text-base sm:text-lg leading-none uppercase text-center mb-3">{{ part.title }}</h3>
        <div class="bg-(--panel) rounded-[10px] p-2 sm:p-4 grid grid-cols-2 gap-x-1 items-start">
          <template v-for="(side, away) in part.sides" :key="side.club">
            <p v-if="!side.list.length" class="px-2 sm:px-3 py-3 text-(--muted)" :class="{ 'text-right': away }"><span class="sr-only">{{ clubName(side.club) }}: </span>None</p>
            <ul v-else :aria-label="clubName(side.club)" class="min-w-0">
              <li v-for="p in side.list" :key="p.id">
                <button
                  type="button"
                  class="w-full flex items-center gap-1.5 sm:gap-2 hover:bg-(--panel-2) rounded-[10px] py-1.5 cursor-pointer min-h-12"
                  :class="away ? 'flex-row-reverse text-right pl-0.5 sm:pl-1 pr-1.5 sm:pr-3' : 'text-left pl-1.5 sm:pl-3 pr-0.5 sm:pr-1'"
                  @click="open(p)"
                >
                  <span class="w-5 h-5 shrink-0 rounded grid place-items-center text-[11px] font-semibold bg-(--panel-2) text-(--muted)">
                    <span aria-hidden="true">{{ p.position }}</span><span class="sr-only">{{ POSITION_NAME[p.position] }}</span>
                  </span>
                  <span class="flex-1 min-w-0">
                    <span class="block display font-normal text-sm sm:text-base leading-tight uppercase truncate">{{ displayName(p.surname) }}</span>
                    <AvailabilityBar :status="p.availabilityStatus" :label="p.availability" line stretch :class="{ 'avail-mirror': away }" />
                  </span>
                  <span v-if="livePoints(p) !== undefined" class="w-9 h-6 shrink-0 grid place-items-center rounded-md bg-[#5c666f] text-white text-[11px] font-semibold tabular-nums" data-testid="live-points">
                    <span>{{ shortPoints(livePoints(p)!) }}<span class="sr-only"> fantasy points</span></span>
                  </span>
                  <span v-else class="w-10 sm:w-12 shrink-0 text-center text-xs sm:text-[13px] text-(--muted) tabular-nums">{{ fixed(p.price) }}cr</span>
                </button>
              </li>
            </ul>
          </template>
        </div>
      </section>

      <section aria-labelledby="legend-h" class="mt-8 bg-(--panel) rounded-[10px] p-5 sm:p-6">
        <h2 id="legend-h" class="display font-bold text-base uppercase mb-2">Availability</h2>
        <ul class="flex flex-wrap lg:justify-between gap-x-4 gap-y-2 uppercase">
          <li v-for="[status, label] in LEGEND" :key="status"><AvailabilityBar :status="status" :label="label" /></li>
        </ul>
      </section>
    </template>
    <PlayerCardDialog :player="card" @close="card = null" />
  </div>
</template>
