<!-- The builder's status row: Round and Turn, the lock countdown (or the live / checking state), credits left, trades left, team value, global rank and the game status. -->
<script setup lang="ts">
import { computed } from "vue";
import type { Evaluation, TeamStatus } from "@shared/team-rules";
import type { TeamScores, UserteamState } from "@shared/userteams";
import { useCountdown } from "~/composables/useCountdown";
import { formatRank, formatScore, isReadOnlyStatus, STATUS_LABEL, STATUS_TONE } from "~/utils/game";

const props = defineProps<{
  state: UserteamState;
  /** The status as of now (Game locked from the lock second). */
  status: TeamStatus | null;
  scores: TeamScores | null;
  evaluation: Evaluation;
  value: number;
}>();

const locked = computed(() => isReadOnlyStatus(props.status));
const checking = computed(() => props.status === "CHECK_LIVE_SCORES");
const rank = computed(() => props.scores?.globalRank ?? props.state.team.globalRank);
const seasonScore = computed(() => props.scores?.seasonScore ?? props.state.team.seasonScore);
const { text, words } = useCountdown(() =>
  locked.value ? null : props.state.turn?.lockAt,
);
const startBudget = computed(() => props.state.team.budget);
const spentPct = computed(() => {
  const total = props.value > 0 ? props.value : startBudget.value;
  return total > 0
    ? Math.min(
        100,
        Math.max(0, ((total - props.evaluation.bank) / total) * 100),
      )
    : 0;
});
const trades = computed(() => {
  const left = props.evaluation.tradesLeft;
  if (props.status === "SUBS_OPEN")
    return { value: "–", sub: "No trades between Turns" };
  if (left === null) {
    const sub =
      !props.state.team.saved ||
      props.state.team.joinedRoundNumber === props.state.round?.number
        ? "New team: first Round"
        : "Unlimited this Round";
    return { value: "Unlimited", sub };
  }
  const limit = left + props.evaluation.tradesUsed;
  return { value: `${left} of ${limit}`, sub: "New players bought this Round" };
});
</script>

<template>
  <section aria-label="Team status">
    <dl
      class="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-7 gap-px bg-(--line) border border-(--line)"
    >
      <div class="bg-(--panel) px-4 py-3 min-w-0">
        <dt class="text-xs text-(--muted)">Round</dt>
        <dd class="num text-3xl leading-tight">
          {{ state.round ? `R${state.round.number}` : "–"
          }}<span v-if="state.turn" class="text-lg text-(--muted)">
            · T{{ state.turn.number }}</span>
        </dd>
        <dd class="text-xs text-(--muted) truncate">
          {{ state.round?.name ?? "No Round yet" }}
        </dd>
      </div>
      <div class="bg-(--panel) px-4 py-3 min-w-0">
        <dt class="text-xs text-(--muted)">
          {{
            locked
              ? "Status"
              : state.turn
                ? `Turn ${state.turn.number} locks in`
                : "Next lock"
          }}
        </dt>
        <dd v-if="checking" class="num text-3xl leading-tight">
          <span class="inline-flex items-center gap-2 text-[#ffe3a3]"><span class="dot-amber" aria-hidden="true"></span>Checking</span>
        </dd>
        <dd v-else-if="locked" class="num text-3xl leading-tight">
          <span class="live"><span class="live-dot" aria-hidden="true"></span>Live</span>
        </dd>
        <dd v-else-if="state.turn?.lockAt" class="num text-3xl xl:max-2xl:text-2xl leading-tight">
          <span role="timer" :aria-label="`Locks in ${words}`"><span aria-hidden="true">{{ text }}</span></span>
        </dd>
        <dd v-else class="num text-3xl leading-tight">TBC</dd>
        <dd class="text-xs text-(--muted) truncate">
          {{
            locked
              ? "No changes until the Turn is completed"
              : status === "SUBS_OPEN"
                ? "Substitutions open"
                : "Trades open"
          }}
        </dd>
      </div>
      <div class="bg-(--panel) px-4 py-3 min-w-0">
        <dt class="text-xs text-(--muted)">Credits left</dt>
        <dd class="num text-3xl leading-tight">
          {{ evaluation.bank.toFixed(1) }}
        </dd>
        <dd aria-hidden="true">
          <span class="block h-1.5 bg-(--panel-2) mt-1"><span
            class="block h-full bg-(--orange)"
            :style="{ width: `${spentPct}%` }"
          ></span></span>
        </dd>
      </div>
      <div class="bg-(--panel) px-4 py-3 min-w-0">
        <dt class="text-xs text-(--muted)">Trades left</dt>
        <dd class="num text-3xl leading-tight">{{ trades.value }}</dd>
        <dd class="text-xs text-(--muted) truncate">{{ trades.sub }}</dd>
      </div>
      <div class="bg-(--panel) px-4 py-3 min-w-0">
        <dt class="text-xs text-(--muted)">Team value</dt>
        <dd class="num text-3xl leading-tight">{{ value.toFixed(1) }}</dd>
        <dd class="text-xs text-(--muted) truncate">
          Credits left + players at today's prices
        </dd>
      </div>
      <div class="bg-(--panel) px-4 py-3 min-w-0">
        <dt class="text-xs text-(--muted)">Global rank</dt>
        <dd class="num text-3xl leading-tight">
          <NuxtLink v-if="rank !== null" to="/rankings" class="hover:text-(--orange) hover:underline underline-offset-4">{{ formatRank(rank) }}</NuxtLink>
          <template v-else>–</template>
        </dd>
        <dd class="text-xs text-(--muted) truncate">Season total {{ formatScore(seasonScore) }}</dd>
      </div>
      <div class="bg-(--panel) px-4 py-3 min-w-0 col-span-2 md:col-span-3 xl:col-span-1">
        <dt class="text-xs text-(--muted)">Game status</dt>
        <dd v-if="status" class="mt-1.5">
          <span class="inline-block rounded-lg px-2.5 py-1.5 text-sm leading-tight text-center display font-bold uppercase tracking-wide" :class="STATUS_TONE[status]" data-testid="team-status">{{ STATUS_LABEL[status] }}</span>
        </dd>
        <dd v-else class="num text-3xl leading-tight">–</dd>
      </div>
    </dl>
  </section>
</template>
