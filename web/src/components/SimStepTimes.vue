<script setup lang="ts">
// How long each step of a season simulation took, newest first, 10 on a page, split into the app's work and the simulation's.
import { computed, ref, watch } from 'vue';
import type { SimStep, SimWaits } from '@/api/types';
import PaginationBar from '@/components/PaginationBar.vue';

const props = defineProps<{ steps: SimStep[] }>();

const PAGE_SIZE = 10;
const page = ref(1);
const pages = computed(() => Math.max(1, Math.ceil(props.steps.length / PAGE_SIZE)));
// A new run starts with fewer steps: never stay on a page that is gone.
watch(pages, (n) => (page.value = Math.min(page.value, n)));
/** The page's steps, each with its place in the run as the row's key. */
const shown = computed(() =>
  props.steps
    .map((step, at) => ({ step, at }))
    .reverse()
    .slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE),
);

const KIND_LABEL: Record<Exclude<SimStep['kind'], 'USERS'>, string> = { LIVE: 'to Live games', CHECK: 'to Check results', EVALUATE: 'evaluated', OPEN: 'opened' };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function what(step: SimStep): string {
  return step.kind === 'USERS' ? `added ${plural(step.users ?? 0, 'user')}, ${plural(step.newTeams ?? 0, 'team')}` : KIND_LABEL[step.kind];
}
/** Milliseconds as "0.24 s", from a second on "12.3 s". */
function seconds(ms: number | undefined): string {
  return ms === undefined ? '—' : `${(ms / 1000).toFixed(ms < 1000 ? 2 : 1)} s`;
}
const waits = (w: SimWaits) => `typically ${seconds(w.typical)}, slowest ${seconds(w.slowest)}`;
/** The requests that failed in a time for teams; null when none did. */
function periodFailures(step: SimStep): string | null {
  const p = step.period;
  if (!p || p.opens.failed + p.changes.failed + p.saves.failed === 0) return null;
  return `failed: ${plural(p.opens.failed, 'opening')}, ${plural(p.changes.failed, 'change')}, ${plural(p.saves.failed, 'save')} (${p.failedAgain} again on the second try)`;
}
/** The Redis commands the app had to go on without; null when all were answered. */
function redisMisses(step: SimStep): string | null {
  const { timedOut = 0, failed = 0 } = step.redis ?? {};
  return [timedOut && `${timedOut} not answered in time`, failed && `${failed} failed`].filter(Boolean).join(', ') || null;
}
/** Under the teams' moves: how much of it was deciding; per team in steps from before the saves had their own column. */
function movesNote(step: SimStep): string | null {
  if (step.decisions !== undefined) return `${seconds(step.decisions)} deciding`;
  return step.moves !== undefined && step.movedTeams ? `${Math.round(step.moves / step.movedTeams)} ms per team` : null;
}
</script>

<template>
  <section class="card min-w-0" aria-labelledby="sim-times">
    <div class="border-b border-slate-200 px-4 py-4">
      <h2 id="sim-times" class="font-semibold text-slate-900">Time per step</h2>
      <p class="mt-1 max-w-prose text-sm text-slate-600">
        Lock and Evaluation are the app's own work. Teams' moves are decided by the simulation first; then the app saves them, over the time you gave the teams or
        as many at once as you chose. Checks are the simulation's recount, which
        a real season doesn't have. The total also includes the rest, such as opening the next mode. Redis counts what the whole server asked of it
        during the step; without an answer in 2 seconds the app goes on without Redis, and an unsaved change may not be kept.
      </p>
    </div>
    <div class="overflow-x-auto" tabindex="0" role="region" aria-labelledby="sim-times">
      <table class="w-full text-sm">
        <caption class="sr-only">Time per step, newest first</caption>
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">Step</th>
            <th scope="col" class="th">Teams</th>
            <th scope="col" class="th">Total</th>
            <th scope="col" class="th">Teams' moves</th>
            <th scope="col" class="th">Saves</th>
            <th scope="col" class="th">Lock</th>
            <th scope="col" class="th">Evaluation</th>
            <th scope="col" class="th">Checks</th>
            <th scope="col" class="th">Redis</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="{ step: s, at } in shown" :key="at">
            <th scope="row" class="td text-left font-normal">Round {{ s.round }} Turn {{ s.turn }}, {{ what(s) }}</th>
            <td class="td tabular-nums">{{ s.teams }}</td>
            <td class="td font-semibold tabular-nums">{{ seconds(s.total) }}</td>
            <td class="td tabular-nums">
              {{ seconds(s.moves) }}<span v-if="movesNote(s)" class="block text-xs text-slate-600">{{ movesNote(s) }}</span>
            </td>
            <td class="td tabular-nums">
              <template v-if="s.period">
                {{ s.period.minutes }} min for teams
                <span class="block text-xs text-slate-600">{{ plural(s.period.saves.count, 'save') }}, at most {{ s.period.busiest }} in one second</span>
                <span class="block text-xs text-slate-600">saving: {{ waits(s.period.saves) }}</span>
                <span class="block text-xs text-slate-600">opening a team: {{ waits(s.period.opens) }}</span>
                <span class="block text-xs text-slate-600">{{ plural(s.period.changes.count, 'change') }}: {{ waits(s.period.changes) }}</span>
                <span v-if="periodFailures(s)" class="block text-xs font-semibold text-rose-800">{{ periodFailures(s) }}</span>
                <span v-else class="block text-xs text-slate-600">none failed</span>
                <span v-if="s.period.over" class="block text-xs font-semibold text-rose-800">not in time: the lock waited {{ seconds(s.period.over) }}</span>
                <span v-else class="block text-xs text-slate-600">all done in time</span>
              </template>
              <template v-else>{{ seconds(s.saves?.total) }}</template>
              <template v-if="s.saves">
                <span class="block text-xs text-slate-600">{{ s.saves.count }} saves, {{ s.saves.atOnce }} at once</span>
                <span class="block text-xs text-slate-600">one save: typically {{ seconds(s.saves.typical) }}, slowest {{ seconds(s.saves.slowest) }}</span>
                <span v-if="s.saves.failed" class="block text-xs font-semibold text-rose-800">{{ s.saves.failed }} failed at first, {{ s.saves.failedAgain }} again on the second try</span>
                <span v-else class="block text-xs text-slate-600">none failed</span>
              </template>
            </td>
            <td class="td tabular-nums">{{ seconds(s.lock) }}</td>
            <td class="td tabular-nums">{{ seconds(s.evaluation) }}</td>
            <td class="td tabular-nums">{{ seconds(s.checks) }}</td>
            <td class="td tabular-nums">
              <template v-if="s.redis">
                {{ plural(s.redis.commands, 'command') }}
                <span v-if="redisMisses(s)" class="block text-xs font-semibold text-rose-800">{{ redisMisses(s) }}</span>
                <span v-else class="block text-xs text-slate-600">all answered</span>
              </template>
              <template v-else>—</template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <PaginationBar v-if="pages > 1" v-model="page" :pages="pages" :total="steps.length" label="steps" />
  </section>
</template>
