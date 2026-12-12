<script setup lang="ts">
// Another player's team, read-only, always as it was at the latest lock (changes made since stay hidden until the next
// Turn locks), with each player's points in that Turn. Opened from the rankings; signed-in players only.
import { computed, onMounted, ref, shallowRef } from 'vue';
import type { Position, Role, Slot } from '@shared/team-rules';
import type { Market, MarketFixture, ScoredSlot, TeamPlayerView, TeamView } from '@shared/userteams';
import CourtLines from '~/components/CourtLines.vue';
import FormAlert from '~/components/FormAlert.vue';
import TeamCrest from '~/components/home/TeamCrest.vue';
import PlayerCardDialog from '~/components/team/PlayerCardDialog.vue';
import PlayerToken from '~/components/team/PlayerToken.vue';
import ReserveRow from '~/components/team/ReserveRow.vue';
import { apiRequest } from '~/composables/useApi';
import { useGameState } from '~/composables/useGameState';
import { formatRank, formatScore } from '~/utils/game';

definePageMeta({ layout: 'app', middleware: 'signed-in', key: (route) => route.fullPath });

const route = useRoute();
const teamId = Number(route.params.teamId);
const view = shallowRef<TeamView | null>(null);
const fixtures = shallowRef<Record<string, MarketFixture[]>>({});
const error = ref('');
const cardPlayer = ref<TeamPlayerView | null>(null);
const { state: game } = useGameState();

useHead({ title: () => view.value?.team.name ?? 'Team' });

onMounted(async () => {
  if (!Number.isInteger(teamId) || teamId < 1) {
    error.value = 'This team does not exist.';
    return;
  }
  try {
    view.value = await apiRequest<TeamView>(`/api/userteam-views/${teamId}`);
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'This team could not be loaded.';
    return;
  }
  // The Turn and opponent under each player (the market's fixtures; the page works without them).
  apiRequest<Market>('/api/public/market')
    .then((m) => (fixtures.value = m.fixtures))
    .catch(() => undefined);
});

const asSlot = (s: ScoredSlot): Slot => ({ slot: s.slot, position: s.position as Position, role: s.role as Role, playerId: s.player?.id ?? null });
const ofRole = (role: Role) => view.value?.slots.filter((s) => s.role === role) ?? [];
/** His Round points so far (a Turn 1 player keeps his during Turn 2). */
const scoreOf = (s: ScoredSlot) => ({ points: s.roundPoints, dnp: s.roundDnp });
const fixturesOf = (s: ScoredSlot) => (s.player ? fixtures.value[s.player.teamCode] : undefined);

const SPOT_X: Record<number, string[]> = { 1: ['left-[50%]'], 2: ['left-[28%]', 'left-[72%]'], 3: ['left-[16%]', 'left-[50%]', 'left-[84%]'] };
const SPOT_Y: Record<'G' | 'F' | 'C', string> = { G: 'top-[83%]', F: 'top-[53%]', C: 'top-[22%]' };
const courtSpots = computed(() =>
  (['G', 'F', 'C'] as const).flatMap((pos) => {
    const list = ofRole('STARTER').filter((s) => s.position === pos);
    return list.map((s, i) => ({ slot: s, spot: `${SPOT_X[list.length]?.[i] ?? 'left-[50%]'} ${SPOT_Y[pos]}` }));
  }),
);

const when = computed(() => {
  const t = view.value?.turn;
  if (!t) return 'This team has no locked lineup yet. It shows here once the next Turn locks.';
  const base = `Lineup at the Turn ${t.number} lock of ${t.roundName}.`;
  if (t.live && game.value?.status === 'CHECK_LIVE_SCORES') return `${base} Final scores are being checked.`;
  if (t.live) return `${base} Points are live.`;
  return `${base} Changes made since then stay hidden until the next Turn locks.`;
});
const cards = computed(() => {
  const v = view.value;
  if (!v) return [];
  const turnLabel = v.turn ? `Turn ${v.turn.number}${v.turn.live ? ' live' : ''}` : 'Turn';
  return [
    { label: 'Global rank', value: v.team.globalRank === null ? '–' : formatRank(v.team.globalRank) },
    { label: 'Season total', value: formatScore(v.team.seasonScore) },
    { label: turnLabel, value: v.turnScore === null ? '–' : formatScore(v.turnScore) },
    {
      label: v.turn ? `${v.turn.roundName}${v.final ? '' : ' so far'}` : 'Round',
      value: v.roundScore === null ? '–' : formatScore(v.roundScore),
    },
  ];
});
</script>

<template>
  <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-6">
    <NuxtLink to="/rankings" class="inline-flex items-center gap-1 text-sm text-(--muted) hover:text-(--text) min-h-11">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>Global League
    </NuxtLink>
    <FormAlert v-if="error" :message="error" />
    <p v-else-if="!view" class="text-(--muted)" role="status">Loading the team…</p>
    <template v-else>
      <div class="flex flex-wrap items-center gap-4 mb-4">
        <TeamCrest :code="view.team.favouriteTeamCode ?? ''" :url="view.team.crestUrl" />
        <div class="min-w-0 mr-auto">
          <h1 class="display font-bold text-4xl leading-none truncate">{{ view.team.name }}</h1>
          <p class="text-(--muted) mt-1">{{ view.team.ownerName }}</p>
        </div>
        <span class="text-sm text-(--muted) bg-(--panel-2) px-3 py-1.5">Read-only</span>
      </div>
      <dl class="grid grid-cols-2 md:grid-cols-4 gap-px bg-(--line) border border-(--line) mb-4">
        <div v-for="c in cards" :key="c.label" class="bg-(--panel) px-4 py-3 min-w-0">
          <dt class="text-xs text-(--muted) truncate">{{ c.label }}</dt>
          <dd class="num text-3xl leading-tight">{{ c.value }}</dd>
        </div>
      </dl>
      <p class="mb-4 text-sm bg-(--panel-2) border-l-4 border-(--line) px-4 py-2" data-testid="view-when">{{ when }}</p>

      <div v-if="view.slots.length" class="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <section aria-labelledby="tv-court" class="min-w-0">
          <h2 id="tv-court" class="display font-bold text-2xl mb-2">Starting five</h2>
          <div class="court border border-(--line) aspect-[4/5] sm:aspect-square relative">
            <CourtLines />
            <div v-for="{ slot, spot } in courtSpots" :key="slot.slot" class="absolute -translate-x-1/2 -translate-y-1/2" :class="spot">
              <PlayerToken
                :place="asSlot(slot)"
                :player="slot.player ?? undefined"
                :captain="slot.player !== null && slot.player.id === view.captainPlayerId"
                :played="false"
                :picked="false"
                :target="false"
                :cap-mode="false"
                :can-trade="false"
                :can-edit="false"
                :fixtures="fixturesOf(slot)"
                :score="scoreOf(slot)"
                @open="cardPlayer = $event"
              />
            </div>
          </div>
        </section>
        <section aria-labelledby="tv-res" class="min-w-0 grid content-start gap-4">
          <h2 id="tv-res" class="sr-only">6th man, bench and head coach</h2>
          <div v-for="group in ([['SIXTH', '6th man', 'full points'], ['BENCH', 'Bench', 'half points'], ['COACH', 'Head coach', '']] as const)" :key="group[0]">
            <h3 class="display font-bold text-xl mb-2">
              {{ group[1] }} <span v-if="group[2]" class="text-sm font-normal text-(--muted) font-[Barlow]">{{ group[2] }}</span>
            </h3>
            <ul class="grid gap-2">
              <ReserveRow
                v-for="s in ofRole(group[0])"
                :key="s.slot"
                :place="asSlot(s)"
                :label="group[1]"
                :player="s.player ?? undefined"
                :played="false"
                :picked="false"
                :target="false"
                :can-trade="false"
                :can-edit="false"
                :fixtures="fixturesOf(s)"
                :score="scoreOf(s)"
                @open="cardPlayer = $event"
              />
            </ul>
          </div>
        </section>
      </div>
      <PlayerCardDialog :player="cardPlayer" @close="cardPlayer = null" />
    </template>
  </div>
</template>
