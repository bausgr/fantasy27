<!-- The builder's status boxes, in one line (the badge below on a phone): credits (left/total), trades (buys this Round/most allowed), the team's Round points instead of the credits unless trades are open, and the game status as a bare badge on the right. The Round, Turn and lock countdown are in the page's status strip. -->
<script setup lang="ts">
import { computed } from "vue";
import type { Evaluation, TeamStatus } from "@shared/team-rules";
import type { UserteamState } from "@shared/userteams";
import { formatScore, STATUS_LABEL, STATUS_TONE } from "~/utils/game";

const props = defineProps<{
  state: UserteamState;
  /** The status as of now (Game locked from the lock second). */
  status: TeamStatus | null;
  evaluation: Evaluation;
  /** Credits left + players at today's prices: the team's total, and the full length of the credits bar. */
  value: number;
  /** Slots of the squad that have a player or the coach (0–11). */
  filled: number;
  /** The team's points in this Round so far; null when there are none yet. */
  roundScore: number | null;
}>();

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
/** The team's total credits: "100", "101.3". */
const totalText = computed(() => props.value.toFixed(1).replace(/\.0$/, ""));
/** Buys this Round. In the Round the team was created every player and the coach is a buy. */
const buys = computed(() => {
  const { team, round } = props.state;
  const created = !team.saved || (round !== null && team.joinedRoundNumber === round.number);
  return created ? props.filled : props.evaluation.tradesUsed;
});
/** The most buys allowed: the Round's limit, or the whole squad when trades are unlimited. */
const SQUAD = 11;
const maxBuys = computed(() => props.state.tradesLimit ?? SQUAD);
const showScore = computed(() => props.status !== null && props.status !== "TRADES_OPEN" && props.state.team.saved);
</script>

<template>
  <section aria-label="Team status">
    <!-- Credits (unless trades are open, the team's points instead: nothing can be bought) and trades side by side from the left edge, the status at the right edge. -->
    <dl
      class="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(2,minmax(0,10.5rem))_minmax(7rem,1fr)]"
    >
      <div v-if="showScore" class="slab px-3 xl:max-2xl:px-2 py-2 min-w-0 flex flex-col items-center justify-center text-center">
        <dt class="text-[11px] font-bold uppercase tracking-wide text-(--muted)">FPT<span class="sr-only"> this Round so far</span></dt>
        <dd class="num text-3xl leading-tight" data-testid="round-score">{{ roundScore === null ? "–" : formatScore(roundScore) }}</dd>
      </div>
      <div v-else class="slab px-3 xl:max-2xl:px-2 py-2 min-w-0">
        <dt class="text-[11px] font-bold uppercase tracking-wide text-(--muted)">Credits</dt>
        <dd class="num text-3xl leading-tight">
          {{ evaluation.bank.toFixed(1) }}<span class="text-lg text-(--muted)"><span aria-hidden="true">/</span><span class="sr-only"> left of </span>{{ totalText }}</span>
        </dd>
        <dd aria-hidden="true">
          <span class="block h-1.5 bg-(--panel-2) mt-1"><span
            class="block h-full bg-(--orange)"
            :style="{ width: `${spentPct}%` }"
          ></span></span>
        </dd>
      </div>
      <div class="slab px-3 xl:max-2xl:px-2 py-2 min-w-0 flex flex-col items-center justify-center text-center">
        <dt class="text-[11px] font-bold uppercase tracking-wide text-(--muted)">Trades</dt>
        <dd class="num text-3xl leading-tight">
          {{ buys }}<span class="text-lg text-(--muted)"><span aria-hidden="true">/</span><span class="sr-only"> of </span>{{ maxBuys }}</span>
        </dd>
      </div>
      <!-- No box or visible title: the badge says it all. -->
      <div class="col-span-2 sm:col-span-1 min-w-0 flex items-center sm:justify-end">
        <dt class="sr-only">Game status</dt>
        <dd v-if="status">
          <span class="inline-block rounded-lg px-2.5 py-1 text-sm leading-tight text-center display font-bold uppercase tracking-wide" :class="[STATUS_TONE[status], { 'status-hop': status === 'SUBS_OPEN' }]" data-testid="team-status">{{ STATUS_LABEL[status] }}</span>
        </dd>
        <dd v-else class="num text-3xl leading-tight">–</dd>
      </div>
    </dl>
  </section>
</template>
