<script setup lang="ts">
// Home: the countdown to the next lock (or "Games on"), Classic fantasy, Leaders, the Round's games and news.
// The frame and headings render on the server; the data loads in the browser.
import { computed, ref, watch } from 'vue';
import type { PlayerCard, TeamPlayerView, UserteamSummary } from '@shared/userteams';
import CreateTeamLink from '~/components/CreateTeamLink.vue';
import NewsCardLink from '~/components/NewsCardLink.vue';
import GameChip from '~/components/home/GameChip.vue';
import HeroScene from '~/components/home/HeroScene.vue';
import LeadersTable from '~/components/home/LeadersTable.vue';
import PlayerCardDialog from '~/components/team/PlayerCardDialog.vue';
import RankChange from '~/components/team/RankChange.vue';
import { apiRequest } from '~/composables/useApi';
import { useCountdown } from '~/composables/useCountdown';
import { useGameMoved, useGameState } from '~/composables/useGameState';
import { useLiveReload } from '~/composables/useLiveReload';
import { usePublicContent } from '~/composables/usePublicContent';
import { useSessionStore } from '~/stores/session';
import { useUserteamsStore } from '~/stores/userteams';
import type { HomeData, Leader, LeaderLists } from '~/types/api';
import { formatDay, formatRank, formatScore, formatTime, isHttpUrl, isReadOnlyStatus } from '~/utils/game';
import { teamPath } from '~/utils/team';

definePageMeta({ layout: 'app' });
useHead({ title: 'EuroLeague fantasy basketball' });

const session = useSessionStore();
const userteams = useUserteamsStore();
// The Classic card lists the player's teams (the layout loads them too; the store asks once).
watch(
  () => session.user?.id,
  (id) => (id ? void userteams.load() : undefined),
  { immediate: true },
);
const { state, loaded, refresh } = useGameState();
const { data: home, loading: homeLoading, error: homeError, reload: reloadHome } = usePublicContent<HomeData>(() => '/api/public/home');
// The Round's games and the Leaders change when the game moves on (the layout reloads the player's teams).
useGameMoved(() => void reloadHome());
const leadersOf = ref<'night' | 'round'>('night');
const LEADER_LISTS: { key: keyof LeaderLists; title: string; decimals?: number }[] = [
  { key: 'score', title: 'Fantasy score', decimals: 1 },
  { key: 'points', title: 'Points' },
  { key: 'rebounds', title: 'Rebounds' },
  { key: 'assists', title: 'Assists' },
];
/** The player pop-up. A leader has only his name and club here: the card's own data says the rest. */
const cardPlayer = ref<TeamPlayerView | null>(null);
const cardError = ref('');
let wanted = '';
async function openLeader(leader: Leader) {
  wanted = leader.playerCode;
  cardError.value = '';
  try {
    const { player } = await apiRequest<PlayerCard>(`/api/public/players/${encodeURIComponent(leader.playerCode)}/card`);
    if (wanted === leader.playerCode) cardPlayer.value = player;
  } catch (err) {
    if (wanted === leader.playerCode) cardError.value = err instanceof Error ? err.message : 'The player card could not be loaded.';
  }
}

const locked = computed(() => isReadOnlyStatus(state.value?.status));
const checking = computed(() => state.value?.status === 'CHECK_LIVE_SCORES');
// The team cards show live points while the games are on.
useLiveReload(() => userteams.load(true), () => locked.value && session.user !== null);
const current = computed(() => (state.value?.round && state.value.turn ? { round: state.value.round, turn: state.value.turn } : null));
const confirmed = computed(() => !!current.value?.turn.confirmed && !!current.value.turn.lockAt);
const { parts } = useCountdown(() => (current.value && !locked.value && confirmed.value ? current.value.turn.lockAt : null), refresh);
const pad = (n: number) => String(n).padStart(2, '0');
const lockAtText = computed(() => {
  const at = current.value?.turn.lockAt;
  return at ? `${formatDay(at, { weekday: 'long', day: 'numeric', month: 'long' })} at ${formatTime(at)}` : '';
});
const firstGame = computed(() => state.value?.firstGame ?? null);
/** The Round the points are from ("R19"), else the current one. */
const roundLabel = (t: UserteamSummary) => {
  const number = t.latestRound?.number ?? state.value?.round?.number;
  return number === undefined ? 'Round' : `R${number}`;
};
/** The Round rank exists once a Turn of it is completed, and not while games are live. */
const hasRoundRank = (t: UserteamSummary) => (t.latestRound?.rank ?? null) !== null;
const NUMERIC_DAY: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', year: 'numeric' };
</script>

<template>
  <section class="court border-b border-(--line)" aria-labelledby="hero-title">
    <HeroScene boxes="classic-h" />
    <div class="relative mx-auto max-w-[1360px] px-4 md:px-6 py-10 md:py-14 grid gap-10 xl:grid-cols-[1.25fr_1fr] items-end">
      <!-- At the bottom of the hero, so that the map stays free above the text. -->
      <div class="min-w-0 min-h-[15rem] flex flex-col justify-end xl:-mb-9">
        <div class="hero-text">
          <template v-if="current && checking">
            <h1 id="hero-title" class="sr-only">Round {{ current.round.number }}, Turn {{ current.turn.number }} of {{ current.round.turnCount }}</h1>
            <p class="hero-title display font-extrabold uppercase whitespace-nowrap">Final scores <span class="text-[#f2b53c]">being checked</span></p>
          </template>
          <template v-else-if="current && locked">
            <h1 id="hero-title" class="sr-only">Round {{ current.round.number }}, Turn {{ current.turn.number }} of {{ current.round.turnCount }}</h1>
            <p class="hero-title display font-extrabold uppercase whitespace-nowrap">
              <span class="live text-[0.5em] align-middle mr-3"><span class="live-dot signal !w-3 !h-3" aria-hidden="true"></span>Live</span>Games on
            </p>
          </template>
          <template v-else-if="current">
            <h1 id="hero-title" class="sr-only">Round {{ current.round.number }}, Turn {{ current.turn.number }} of {{ current.round.turnCount }} locks in</h1>
            <template v-if="confirmed && parts">
              <p class="hero-title num whitespace-nowrap tick" aria-hidden="true">
                {{ parts.days * 24 + parts.hours }}<span class="text-(--orange)">h</span> {{ pad(parts.minutes) }}<span class="text-(--orange)">m</span> {{ pad(parts.seconds) }}<span class="text-(--orange)">s</span>
              </p>
              <p class="sr-only">Turn {{ current.turn.number }} locks on {{ lockAtText }}, at the first tip-off.</p>
            </template>
            <p v-else class="hero-title num">TBC<span class="sr-only">: the lock time is not confirmed yet.</span></p>
            <p v-if="firstGame" class="mt-3 text-lg">
              First tip-off: <strong>{{ firstGame.home.name }}</strong> vs <strong>{{ firstGame.away.name }}</strong><template v-if="confirmed && firstGame.tipOffAt">, {{ formatDay(firstGame.tipOffAt, NUMERIC_DAY) }}, {{ formatTime(firstGame.tipOffAt) }}</template><template v-else>, time to be confirmed</template>
            </p>
          </template>
          <template v-else-if="loaded">
            <h1 id="hero-title" class="hero-title display font-extrabold uppercase">Your team.<br />Every game <span class="text-(--orange)">counts.</span></h1>
            <p class="mt-5 text-lg max-w-[48ch]">Pick five EuroLeague players, a 6th man, a bench and a coach. Every point they score in a real game counts for your team.</p>
          </template>
          <h1 v-else id="hero-title" class="sr-only">EuroLeague fantasy basketball</h1>
          <div class="mt-6 flex flex-wrap gap-3 min-h-11">
            <NuxtLink v-if="session.checked && !session.user" to="/rules" class="btn btn-orange tag">How to play</NuxtLink>
            <a v-if="home?.round" href="#round-games" class="btn btn-ghost rounded-md bg-(--ink)/70">Round {{ home.round.number }} games</a>
          </div>
        </div>
      </div>

      <section aria-labelledby="classic-h" class="grid gap-3 min-w-0">
        <h2 id="classic-h" class="display font-bold text-xl uppercase tracking-wide">Classic fantasy</h2>
        <div class="min-h-[9.5rem] grid">
          <div v-if="session.checked && session.user" class="grid gap-3 content-start">
            <NuxtLink
              v-for="t in userteams.teams"
              :key="t.id"
              :to="teamPath(t)"
              class="slab rounded-md team-box px-5 py-4 flex items-center justify-between gap-3"
            >
              <span class="min-w-0 flex-1">
                <span class="block display font-bold text-2xl truncate">{{ t.name }}</span>
                <span v-if="!t.saved" class="block text-sm text-(--muted)">Pick your players</span>
                <span
                  v-else
                  class="mt-2 grid gap-x-4 gap-y-3 [&>span]:w-fit [&>span]:whitespace-nowrap text-xs uppercase tracking-wide text-(--muted)"
                  :class="hasRoundRank(t) ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'"
                  data-testid="team-scores"
                >
                  <span>{{ roundLabel(t) }}<span class="block num text-2xl text-(--orange)">{{ t.latestRound ? formatScore(t.latestRound.points) : '–' }}</span></span>
                  <span>Season total<span class="block num text-2xl text-(--text)">{{ formatScore(t.seasonScore) }}</span></span>
                  <span class="text-right sm:min-w-[5.75rem]">Global rank<span class="block num text-2xl text-(--text)">{{ t.globalRank === null ? '–' : formatRank(t.globalRank) }}</span><RankChange class="justify-end" :rank="t.globalRank" :before="t.globalRankBefore" /></span>
                  <span v-if="hasRoundRank(t)" class="text-right min-w-[5.75rem]">{{ roundLabel(t) }} rank<span class="block num text-2xl text-(--text)">{{ formatRank(t.latestRound!.rank!) }}</span><RankChange class="justify-end" :rank="t.latestRound!.rank" :before="t.latestRound!.rankBefore" /></span>
                </span>
              </span>
              <span class="team-box-arrow num text-2xl text-(--orange)" aria-hidden="true">→</span>
            </NuxtLink>
            <CreateTeamLink v-if="userteams.list ? userteams.canCreate : userteams.error" class="slab rounded-md !bg-(--text) text-(--ink) border-dashed hover:!border-(--orange) px-5 py-2.5 flex flex-col gap-1">
              <span class="display font-bold text-2xl uppercase">+ Create team</span>
              <span v-if="userteams.list" class="text-sm text-(--muted-on-light)">{{ userteams.teams.length }} of {{ userteams.maxTeams }} teams used.</span>
            </CreateTeamLink>
          </div>
          <div v-else-if="session.checked" class="slab rounded-md bg-(--ink)/85 px-5 py-5">
            <p class="display font-bold text-2xl uppercase">Play Classic fantasy</p>
            <p class="text-sm text-(--muted) mt-1">Build up to 2 teams of EuroLeague players and compete in the Global League.</p>
            <div class="mt-4 flex flex-wrap gap-3">
              <NuxtLink to="/signup" class="btn btn-orange tag">Create account</NuxtLink>
              <NuxtLink to="/login" class="btn btn-ghost">Sign in</NuxtLink>
            </div>
          </div>
        </div>
        <div class="slab rounded-md bg-(--ink)/85 px-5 py-4 flex flex-col gap-1">
          <span class="display font-bold text-xl uppercase text-(--muted)">Draft leagues</span>
          <span class="text-sm text-(--muted)">Create or join: coming later</span>
        </div>
      </section>
    </div>
  </section>

  <div class="mx-auto max-w-[1360px] px-4 md:px-6 py-10 grid gap-10">
    <div class="grid gap-10 min-w-0 content-start">
      <p v-if="homeError" class="slab px-4 py-3" role="alert">{{ homeError }}</p>
      <section aria-labelledby="leaders" class="@container">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2 mb-4">
          <h2 id="leaders" class="display font-bold text-3xl uppercase">Leaders</h2>
          <span v-if="home?.leaders.night && leadersOf === 'night'" class="text-sm text-(--muted)">{{ formatDay(home.leaders.night.date) }}</span>
          <div v-if="home" class="flex gap-1 ml-auto" role="group" aria-label="Leaders of">
            <button type="button" class="chip tag px-4" :aria-pressed="leadersOf === 'night'" @click="leadersOf = 'night'">Of the night</button>
            <button type="button" class="chip tag px-4" :aria-pressed="leadersOf === 'round'" @click="leadersOf = 'round'">{{ home.leaders.round ? `Round ${home.leaders.round.number}` : 'Last Round' }}</button>
          </div>
        </div>
        <div v-if="home" class="grid gap-4 @xl:grid-cols-2 @5xl:grid-cols-4">
          <LeadersTable v-for="l in LEADER_LISTS" :key="l.key" :title="l.title" :decimals="l.decimals" :items="home.leaders[leadersOf]?.[l.key] ?? []" @open="openLeader" />
        </div>
        <p v-else-if="homeLoading" class="text-(--muted)">Loading…</p>
        <p v-if="cardError" class="mt-3" role="alert">{{ cardError }}</p>
        <p class="text-sm text-(--muted) mt-3">Fantasy score: PIR plus 10% when the player's team wins.</p>
        <PlayerCardDialog :player="cardPlayer" @close="cardPlayer = null" />
      </section>
    </div>

    <!-- Large screens: one column per Turn. Smaller ones: Turn by Turn. -->
    <section v-if="home?.round" id="round-games" aria-labelledby="round-games-h" class="scroll-mt-20 min-w-0">
      <h2 id="round-games-h" class="display font-bold text-3xl uppercase mb-4">Round {{ home.round.number }} games</h2>
      <div class="grid gap-x-6" :class="{ 'xl:grid-cols-2': home.round.turns.length > 1 }">
        <div v-for="turn in home.round.turns" :key="turn.number" class="min-w-0">
          <h3 class="flex items-baseline gap-3 mb-2 mt-4">
            <span class="display font-bold text-xl uppercase">Turn {{ turn.number }}</span>
            <span class="text-sm text-(--muted)">{{ formatDay(turn.gameDate, { weekday: 'long', day: 'numeric', month: 'long' }) }}</span>
          </h3>
          <ul class="grid gap-2">
            <GameChip v-for="game in turn.games" :key="game.gameCode" :game="game" />
          </ul>
        </div>
      </div>
      <p class="text-sm text-(--muted) mt-3">Times are in your time zone.</p>
    </section>

    <section aria-labelledby="news-h" class="min-w-0">
      <div class="flex items-baseline justify-between mb-4">
        <h2 id="news-h" class="display font-bold text-3xl uppercase">Latest news</h2>
        <NuxtLink to="/news" class="text-sm font-semibold underline underline-offset-4 hover:text-(--orange)">All news</NuxtLink>
      </div>
      <ul v-if="home?.news.length" class="grid gap-3 lg:grid-cols-3">
        <li v-for="item in home.news" :key="item.slug"><NewsCardLink :item="item" compact /></li>
      </ul>
      <p v-else-if="home" class="text-(--muted)">No news yet.</p>
      <aside v-if="state?.sponsor" class="mt-6 border border-(--line) px-4 py-6 text-center" aria-label="Sponsor">
        <p class="text-xs text-(--muted)">Presented by</p>
        <a v-if="isHttpUrl(state.sponsor.url)" :href="state.sponsor.url" target="_blank" rel="noopener noreferrer sponsored" class="display font-bold text-2xl hover:text-(--orange)">
          {{ state.sponsor.text }}<span class="sr-only"> (opens in a new tab)</span>
        </a>
        <p v-else class="display font-bold text-2xl">{{ state.sponsor.text }}</p>
      </aside>
    </section>
  </div>
</template>
