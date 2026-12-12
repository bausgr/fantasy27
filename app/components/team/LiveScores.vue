<!--
  The team's points: the latest locked Turn's lineup with each player's points (live while games are on, then being
  checked, then final) and the Round so far. Points update in place; no "Updated" label.
-->
<script setup lang="ts">
import { computed } from 'vue';
import type { ScoredSlot, TeamScores } from '@shared/userteams';
import type { TeamStatus } from '@shared/team-rules';
import { formatScore } from '~/utils/game';
import { shortName } from '~/utils/team';

const props = defineProps<{ scores: TeamScores; status: TeamStatus | null }>();

const ROLE_LABEL: Record<string, string> = { STARTER: 'Starter', SIXTH: '6th man', BENCH: 'Bench', COACH: 'Head coach' };
const current = computed(() => props.scores.current);
const checking = computed(() => props.status === 'CHECK_LIVE_SCORES');
const live = computed(() => !!current.value?.live && !checking.value);
const heading = computed(() => {
  const c = current.value;
  if (c && c.live) return checking.value ? `Turn ${c.turnNumber} score, being checked` : `Turn ${c.turnNumber} live score`;
  if (c) return `Turn ${c.turnNumber} score`;
  return props.scores.round ? `Round ${props.scores.round.number} score` : 'Score';
});
const total = computed(() => current.value?.total ?? null);
const roleOf = (s: ScoredSlot) => (s.player && s.player.id === current.value?.captainPlayerId ? 'Captain' : (ROLE_LABEL[s.role] ?? s.role));
const pointsText = (s: ScoredSlot) => (s.dnp ? 'DNP' : s.points === null ? '–' : formatScore(s.points));
/** A player with no game in this Turn but points from an earlier one shows those, tagged "T1". */
const fromEarlier = (s: ScoredSlot) => s.points === null && !s.dnp && s.earlier !== null;
const earlierTag = (s: ScoredSlot) => s.earlier!.turns.map((n) => `T${n}`).join('+');
const earlierWords = (s: ScoredSlot) => `Turn ${s.earlier!.turns.join(' and ')}`;
const anyEarlier = computed(() => current.value?.slots.some(fromEarlier) ?? false);
const turnText = computed(() =>
  props.scores.turns
    .filter((t) => t.score !== null || t.live)
    .map((t) => `T${t.number} ${t.score === null ? '–' : formatScore(t.score)}${t.live ? ' (live)' : ''}`)
    .join(' · '),
);
</script>

<template>
  <section aria-labelledby="score-h">
    <div class="flex items-baseline justify-between gap-3 mb-2">
      <h2 id="score-h" class="display font-bold text-2xl">
        <span v-if="live" class="live text-base mr-2"><span class="live-dot" aria-hidden="true"></span>Live</span>{{ heading }}
      </h2>
      <p v-if="total !== null" class="num text-4xl text-(--orange)" data-testid="turn-total">{{ formatScore(total) }}</p>
    </div>
    <p v-if="!current" class="text-(--muted)">
      Points show here once {{ scores.round ? `Turn 1 of Round ${scores.round.number}` : 'the next Turn' }} locks.
    </p>
    <!-- Scrolls sideways on phones: focusable and named, so keyboard users can scroll it too (WCAG 2.1.1). -->
    <div v-else class="slab relative overflow-x-auto" tabindex="0" role="region" :aria-label="`${heading}, points per player`" data-testid="score-scroll">
      <table class="w-full text-sm">
        <caption class="sr-only">{{ heading }}: points per player</caption>
        <thead>
          <tr class="text-left text-(--muted) text-xs uppercase tracking-wider">
            <th scope="col" class="px-3 py-2">Player</th>
            <th scope="col" class="px-3 py-2">Role</th>
            <th scope="col" class="px-3 py-2 text-right">Base</th>
            <th scope="col" class="px-3 py-2 text-right">Points</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="s in current.slots" :key="s.slot" class="border-t border-(--line)">
            <th scope="row" class="px-3 py-1.5 font-semibold text-left">
              <span class="text-(--orange) display">{{ s.position }}</span> {{ s.player ? shortName(s.player) : '–' }}
            </th>
            <td class="px-3 py-1.5 text-(--muted)">{{ roleOf(s) }}</td>
            <template v-if="fromEarlier(s)">
              <td class="px-3 py-1.5 text-right tabular-nums text-(--muted)">{{ s.earlier!.dnp ? 'DNP' : formatScore(s.earlier!.base) }}</td>
              <td class="px-3 py-1.5 text-right num text-lg text-(--muted)">
                <span class="text-xs mr-1" aria-hidden="true">{{ earlierTag(s) }}</span>{{ s.earlier!.dnp ? 'DNP' : formatScore(s.earlier!.points) }}<span class="sr-only"> (in {{ earlierWords(s) }})</span>
              </td>
            </template>
            <template v-else>
              <td class="px-3 py-1.5 text-right tabular-nums">{{ s.dnp ? 'DNP' : s.base === null ? '–' : formatScore(s.base) }}</td>
              <td class="px-3 py-1.5 text-right num text-lg">
                {{ pointsText(s) }}<span v-if="s.points === null && !s.dnp" class="sr-only"> (not played yet)</span>
              </td>
            </template>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="scores.round && scores.roundScore !== null" class="mt-2 text-sm">
      Round {{ scores.round.number }} so far: <strong class="num text-lg">{{ formatScore(scores.roundScore) }}</strong>
      <span v-if="turnText" class="text-(--muted)"> ({{ turnText }})</span>
    </p>
    <p v-if="anyEarlier" class="text-xs text-(--muted) mt-2">T1: points from an earlier Turn of this Round. They count in the Round, not in this Turn's total.</p>
    <p class="text-xs text-(--muted) mt-2">
      <template v-if="live">The +10% win bonus goes to the team leading now and can still change. Points update by themselves.</template>
      <template v-else-if="checking">All games are over. These points are confirmed when the Turn is completed.</template>
      <template v-else>Base = PIR, +10% of |score| when the team wins, then captain ×2 or bench ×0.5, rounded to 1 decimal.</template>
    </p>
  </section>
</template>
