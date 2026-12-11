<!-- The builder's status row: Round and Turn, the lock countdown, credits left, trades left and team value. -->
<script setup lang="ts">
import { computed } from "vue";
import type { Evaluation } from "@shared/team-rules";
import type { UserteamState } from "@shared/userteams";
import { useCountdown } from "~/composables/useCountdown";

const props = defineProps<{
  state: UserteamState;
  evaluation: Evaluation;
  value: number;
}>();

const locked = computed(() => props.state.status === "GAME_LOCKED");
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
  if (props.state.status === "SUBS_OPEN")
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
      class="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-px bg-(--line) border border-(--line)"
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
        <dd v-if="locked" class="num text-3xl leading-tight">
          <span class="live"><span class="live-dot" aria-hidden="true"></span>Live</span>
        </dd>
        <dd
          v-else-if="state.turn?.lockAt"
          class="num text-3xl leading-tight"
          role="timer"
          :aria-label="`Locks in ${words}`"
        >
          <span aria-hidden="true">{{ text }}</span>
        </dd>
        <dd v-else class="num text-3xl leading-tight">TBC</dd>
        <dd class="text-xs text-(--muted) truncate">
          {{
            locked
              ? "No changes until scores are verified"
              : state.status === "SUBS_OPEN"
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
      <div class="bg-(--panel) px-4 py-3 min-w-0 col-span-2 md:col-span-1">
        <dt class="text-xs text-(--muted)">Team value</dt>
        <dd class="num text-3xl leading-tight">{{ value.toFixed(1) }}</dd>
        <dd class="text-xs text-(--muted) truncate">
          Credits left + players at today's prices
        </dd>
      </div>
    </dl>
  </section>
</template>
