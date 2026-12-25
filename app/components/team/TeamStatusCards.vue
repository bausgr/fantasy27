<!-- The builder's status line (the badge below on a phone). In one shared box: the Round with a menu of the past ones, credits (left/total), trades (buys this Round/most allowed), the team's Round points instead of the credits unless trades are open. The game status is a bare badge on the right, beside the basket where the row is too narrow for it. The Turn and lock countdown are in the page's status strip. -->
<script setup lang="ts">
import { computed, ref } from "vue";
import type { Evaluation, TeamStatus } from "@shared/team-rules";
import type { UserteamState } from "@shared/userteams";
import RoundBox from "~/components/team/RoundBox.vue";
import { formatScore, STATUS_LABEL, STATUS_TONE } from "~/utils/game";

const props = defineProps<{
  state: UserteamState;
  /** The status as of now (Live games from the lock second). */
  status: TeamStatus | null;
  evaluation: Evaluation;
  /** Credits left + players at today's prices: the team's total. */
  value: number;
  /** Slots of the squad that have a player or the coach (0–11). */
  filled: number;
  /** The team's points in this Round so far; null when there are none yet. */
  roundScore: number | null;
}>();

/** The team's total credits: "100", "101.3". */
const totalText = computed(() => props.value.toFixed(1).replace(/\.0$/, ""));
/** The change since the last Round, from its new prices: "+0.8", "−0.5", "0.0" (null: nothing to compare). */
const change = computed(() => {
  const n = props.state.creditsChange;
  if (n === null) return null;
  const amount = Math.abs(n).toFixed(1);
  const last = props.state.round ? `Round ${props.state.round.number - 1}` : "last Round";
  // The total is the same before and after a trade, so today's total less the change is last Round's.
  const tip = { title: last, from: (props.value - n).toFixed(1), to: props.value.toFixed(1) };
  if (n === 0) return { text: amount, spoken: `same as ${last}`, tone: "text-(--muted)", tip };
  return n > 0
    ? { text: `+${amount}`, spoken: `${amount} more than ${last}`, tone: "text-(--good)", tip }
    : { text: `−${amount}`, spoken: `${amount} less than ${last}`, tone: "text-(--bad)", tip };
});
/** The tooltip on the change: on hover, on keyboard focus and on tap; Esc closes it. */
const tipOpen = ref(false);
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
  <section aria-label="Team status" class="@container relative z-[15]">
    <!-- The Round, credits (unless trades are open, the team's points instead: nothing can be bought) and trades share one box in the middle, the status is at the right edge. -->
    <div class="flex flex-col sm:grid sm:grid-cols-[1fr_auto_1fr] sm:items-center gap-3">
      <dl class="slab rounded-[10px] sm:col-start-2 grid grid-cols-[4.25rem_minmax(0,1fr)_5.5rem] sm:grid-cols-[4.25rem_10.5rem_6rem] text-center min-w-0 [&>div+div]:border-l [&>div+div]:border-(--line)">
        <RoundBox bare :team-id="state.team.id" :shown="state.round?.number ?? null" :rounds="state.playedRounds" />
        <div v-if="showScore" class="px-3 py-2 min-w-0">
          <dt class="h-4 leading-4 text-[11px] font-bold uppercase tracking-wide text-(--muted)">FPT<span class="sr-only"> this Round so far</span></dt>
          <dd class="num text-3xl leading-tight" data-testid="round-score">{{ roundScore === null ? "–" : formatScore(roundScore) }}</dd>
        </div>
        <div v-else class="px-3 xl:max-2xl:px-2 py-2 min-w-0">
          <dt class="flex items-baseline justify-center gap-2 h-4 leading-4 text-[11px] font-bold uppercase tracking-wide text-(--muted)">
            Credits
            <span v-if="change" class="relative" @mouseenter="tipOpen = true" @mouseleave="tipOpen = false">
              <button
                type="button"
                class="num text-sm leading-none normal-case cursor-help p-1.5 -m-1.5"
                :class="change.tone"
                aria-describedby="credits-tip"
                data-testid="credits-change"
                @focus="tipOpen = true"
                @blur="tipOpen = false"
                @click="tipOpen = true"
                @keydown.esc="tipOpen = false"
              ><span aria-hidden="true">{{ change.text }}</span><span class="sr-only">{{ change.spoken }}</span></button>
              <span
                v-show="tipOpen"
                id="credits-tip"
                role="tooltip"
                class="absolute z-20 bottom-full left-1/2 -translate-x-1/2 pb-2 whitespace-nowrap text-center normal-case tracking-normal"
              ><span class="block rounded-lg border border-(--line) bg-(--panel-2) px-3 py-1.5 text-xs font-semibold text-(--text) shadow-lg shadow-black/50">{{ change.tip.title }}: {{ change.tip.from }} → {{ change.tip.to }} credits</span></span>
            </span>
          </dt>
          <dd class="num text-3xl leading-tight">
            {{ evaluation.bank.toFixed(1) }}<span class="text-lg text-(--muted)"><span aria-hidden="true">/</span><span class="sr-only"> left of </span>{{ totalText }}</span>
          </dd>
        </div>
        <div class="px-3 py-2 min-w-0">
          <dt class="h-4 leading-4 text-[11px] font-bold uppercase tracking-wide text-(--muted)">Trades</dt>
          <dd class="num text-3xl leading-tight">
            {{ buys }}<span class="text-lg text-(--muted)"><span aria-hidden="true">/</span><span class="sr-only"> of </span>{{ maxBuys }}</span>
          </dd>
        </div>
      </dl>
      <!-- No box or visible title: the badge says it all. -->
      <dl class="sm:justify-self-end sm:@max-[48rem]:absolute sm:@max-[48rem]:right-0 sm:@max-[48rem]:top-full sm:@max-[48rem]:mt-4">
        <div>
          <dt class="sr-only">Game status</dt>
          <dd v-if="status">
            <span class="inline-block rounded-lg px-3.5 py-1.5 text-base leading-tight text-center display font-bold uppercase tracking-wide" :class="[STATUS_TONE[status], { 'status-hop': status === 'TRADES_OPEN' || status === 'SUBS_OPEN', 'banner-live': status === 'GAME_LOCKED' }]" data-testid="team-status"><span v-if="status === 'GAME_LOCKED'" class="live-dot lg pulse" aria-hidden="true"></span>{{ STATUS_LABEL[status] }}</span>
          </dd>
          <dd v-else class="num text-3xl leading-tight">–</dd>
        </div>
      </dl>
    </div>
  </section>
</template>
