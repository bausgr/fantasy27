<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '@/api/client';
import type { EngineGame, EngineTurn, Job } from '@/api/types';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import FormField from '@/components/FormField.vue';
import JobProgress from '@/components/JobProgress.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import SimulationNote from '@/components/SimulationNote.vue';
import ToneBadge from '@/components/ToneBadge.vue';
import { useSubmit } from '@/composables/useSubmit';
import { useClubTag } from '@/composables/useTeams';
import { formatDateTime } from '@/lib/format';
import { browserTimeZone, formatTipOff, GAME_STATUS_LABEL, GAME_STATUS_TONE, OUTCOME_LABEL } from '@/lib/game';
import { useToastStore } from '@/stores/toast';

// The current Turn, as the engine sees it. The lock, the live fetches and "Check results" happen by themselves;
// completing the Turn is the admin's step, once the final stats look right.
const toast = useToastStore();
const clubTag = useClubTag();
const timeZone = browserTimeZone();
const data = ref<EngineTurn | null>(null);
const loadError = ref<string | null>(null);

async function load() {
  try {
    data.value = await api<EngineTurn>('/api/engine/turn');
    loadError.value = null;
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : 'Could not load the Turn.';
  }
}
onMounted(load);

const round = computed(() => data.value?.settings?.currentRound ?? null);
const turnTitle = computed(() => (data.value?.turn && round.value ? `${round.value.name} · Turn ${data.value.turn.number}` : 'No current Turn'));

type GameState = { label: string; tone: 'good' | 'warn' | 'neutral' | 'bad' };
function gameState(g: EngineGame): GameState {
  if (g.outcome !== 'PLAYED') return { label: OUTCOME_LABEL[g.outcome], tone: 'bad' };
  // In a simulation the real tip-offs are long past: the status says whether the games have started.
  if (data.value?.simulation && data.value.status !== 'CHECK_LIVE_SCORES') {
    return data.value.status === 'GAME_LOCKED' ? { label: 'Live', tone: 'bad' } : { label: 'Not started', tone: 'neutral' };
  }
  if (g.statsFinalAt) return { label: 'Final stats in', tone: 'good' };
  // Stats written at the final whistle (by the sync) wait for the grace period before they count as final.
  if (g.finalAt || g.statsSyncedAt) return { label: 'Final · stats pending', tone: 'warn' };
  if (g.tipOffAt && new Date(g.tipOffAt).getTime() <= Date.now()) return { label: 'Live', tone: 'bad' };
  return { label: 'Not started', tone: 'neutral' };
}
const score = (g: EngineGame) =>
  g.homeScore === null || g.awayScore === null ? '—' : `${g.homeScore}–${g.awayScore}${g.overtimes ? ` (${g.overtimes === 1 ? 'OT' : `${g.overtimes} OT`})` : ''}`;

// Jobs: live fetch, final re-fetch, completion. One progress bar at a time.
const job = ref<{ id: number; label: string; kind: 'live' | 'refetch' | 'complete' | 'reset' } | null>(null);
const starting = ref(false);
async function startJob(path: string, label: string, kind: 'live' | 'refetch') {
  starting.value = true;
  try {
    const started = await api<Job>(path, { method: 'POST' });
    job.value = { id: started.id, label, kind };
    return true;
  } catch (err) {
    toast.show(err instanceof Error ? err.message : 'Could not start the job.', 'error');
    return false;
  } finally {
    starting.value = false;
  }
}

const COMPLETED_TEXT: Record<string, string> = {
  SUBS_OPEN: 'Turn completed: substitutions are open for the next Turn.',
  TRADES_OPEN: 'Turn and Round completed: final ranks and prices are in, trades are open for the next Round.',
  GAME_LOCKED: 'Turn completed. The next Turn\'s lock time had already passed, so it is locked.',
  SEASON_OVER: 'Turn and Round completed: that was the season\'s last Round.',
};
function jobFinished(finished: Job) {
  const kind = job.value?.kind;
  if (finished.status !== 'SUCCEEDED') toast.show(`${job.value?.label ?? 'The job'} failed. See the job for details.`, 'error');
  else if (kind === 'complete') toast.show(finished.message ?? COMPLETED_TEXT[String(finished.result?.['status'])] ?? 'Turn completed.');
  else if (kind === 'reset') toast.show(finished.message ?? 'The game is back on Round 1.');
  else toast.show(`${job.value?.label}: done.`);
  void load();
}

const fetchLive = () => startJob('/api/engine/live-fetch', 'Fetch live scores', 'live');
const refetch = (g: EngineGame) => startJob(`/api/engine/refetch-final/${encodeURIComponent(g.gameCode)}`, `Re-fetch final stats of ${clubTag(g.home.code)}–${clubTag(g.away.code)}`, 'refetch');

// Mark final: for a game the API never reports as played (after the lock, tipped off, not final yet).
const canMarkFinal = (g: EngineGame) =>
  !data.value?.simulation &&
  (data.value?.status === 'GAME_LOCKED' || data.value?.status === 'CHECK_LIVE_SCORES') &&
  g.outcome === 'PLAYED' &&
  !g.finalAt &&
  !!g.tipOffAt &&
  new Date(g.tipOffAt).getTime() <= Date.now();
const markTarget = ref<EngineGame | null>(null);
const markOpen = ref(false);
const mark = useSubmit();
function askMarkFinal(g: EngineGame) {
  mark.reset();
  markTarget.value = g;
  markOpen.value = true;
}
async function confirmMarkFinal() {
  const g = markTarget.value;
  if (!g) return;
  const result = await mark.run(() => api(`/api/engine/mark-final/${encodeURIComponent(g.gameCode)}`, { method: 'POST' }));
  if (!result.ok) return;
  markOpen.value = false;
  toast.show(`${clubTag(g.home.code)}–${clubTag(g.away.code)} marked final. Its final stats come after the grace period, or use Re-fetch final stats.`);
  void load();
}
const markText = computed(() => {
  const g = markTarget.value;
  if (!g) return '';
  return (
    `Use this only when ${clubTag(g.home.code)}–${clubTag(g.away.code)} is over but the EuroLeague API never reports it as final. ` +
    'Once every game is final, the Turn moves to Check results. The final stats are fetched after the grace period, or at once with Re-fetch final stats. ' +
    'If the API has no box score for this game at all, mark it Postponed or Cancelled in Rounds and turns instead.'
  );
});

const completeLabel = computed(() => (data.value?.lastRound ? 'Complete Turn and Round' : 'Complete Turn'));
const confirmOpen = ref(false);
const complete = useSubmit();
function askComplete() {
  complete.reset();
  confirmOpen.value = true;
}
async function confirmComplete() {
  const turn = data.value?.turn;
  if (!turn) return;
  const result = await complete.run(() => api<Job>('/api/engine/complete-turn', { method: 'POST', body: { turnId: turn.id } }));
  if (!result.ok) return;
  confirmOpen.value = false;
  job.value = { id: result.value.id, label: completeLabel.value, kind: 'complete' };
}
const confirmText = computed(() =>
  data.value?.lastRound
    ? 'This scores the Turn, sets the final Round ranks, writes the players\' statistics and changes prices, then opens trades for the next Round. It can\'t be undone.'
    : 'This scores the Turn for every team and sets the provisional Round ranks, then opens substitutions for the next Turn. It can\'t be undone.',
);

// TESTING ONLY: back to Round 1 (the server allows it in development and on a flagged Preview, never in Production).
const resetOpen = ref(false);
const resetWord = ref<string | number | null>('');
type ResetTeams = 'keep' | 'empty' | 'delete';
const RESET_TEAMS: readonly { value: ResetTeams; label: string }[] = [
  { value: 'keep', label: 'Keep teams and players' },
  { value: 'empty', label: 'Empty every team (full budget)' },
  { value: 'delete', label: 'Delete every team' },
];
const resetTeams = ref<ResetTeams>('keep');
const reset = useSubmit();
function askReset() {
  reset.reset();
  resetWord.value = '';
  resetTeams.value = 'keep';
  resetOpen.value = true;
}
async function confirmReset() {
  if (resetWord.value !== 'RESET') return;
  const result = await reset.run(() => api<Job>('/api/engine/reset', { method: 'POST', body: { confirm: 'RESET', teams: resetTeams.value } }));
  if (!result.ok) return;
  resetOpen.value = false;
  job.value = { id: result.value.id, label: 'Reset the game to Round 1', kind: 'reset' };
}
</script>

<template>
  <h1 class="sr-only">Turn control</h1>
  <p v-if="loadError" class="card p-4 text-sm text-rose-800" role="alert">{{ loadError }}</p>
  <template v-else-if="data">
    <SimulationNote :simulation="data.simulation">
      <template #lead>showing {{ data.simulation?.round ?? 'the current Round' }}{{ data.simulation?.turn ? `, Turn ${data.simulation.turn}` : '' }} as it stood then.</template>
      Dates and times are the season's real ones. The Turn locks when you press Continue in
      <RouterLink to="/simulation" class="font-medium underline">Season simulation</RouterLink>, not at its lock time.
    </SimulationNote>
    <section class="card p-5" aria-labelledby="tc-title">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="min-w-0">
          <h2 id="tc-title" class="text-lg font-semibold text-slate-900">{{ turnTitle }}</h2>
          <p v-if="data.turn" class="mt-1 text-sm text-slate-600">
            Lock: <span class="num font-medium text-slate-800">{{ formatTipOff(data.turn.lockAt) }}</span> · your time ({{ timeZone }})
          </p>
          <p v-else class="mt-1 text-sm text-slate-600">Choose the current Round and Turn in <RouterLink to="/settings" class="font-medium text-brand-700 hover:underline">Game settings</RouterLink>.</p>
        </div>
        <div class="flex items-center gap-2">
          <ToneBadge :tone="GAME_STATUS_TONE[data.status]" :label="GAME_STATUS_LABEL[data.status]" />
          <button type="button" class="btn-secondary h-9" @click="load"><i class="fa-solid fa-rotate" aria-hidden="true"></i>Refresh</button>
        </div>
      </div>
      <dl v-if="data.settings" class="mt-4 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]">
        <dt class="text-slate-600">Live scores</dt>
        <dd>
          {{ data.settings.liveEnabled ? `On, every ${data.settings.livePollMinutes} min` : 'Off' }} ·
          grace period {{ data.settings.liveGraceMinutes }} min ·
          <RouterLink to="/settings" class="font-medium text-brand-700 hover:underline">change</RouterLink>
        </dd>
        <dt class="text-slate-600">Last fetch</dt>
        <dd>{{ data.settings.lastLivePollAt ? formatDateTime(data.settings.lastLivePollAt) : 'never' }}</dd>
        <template v-if="data.settings.liveError">
          <dt class="text-slate-600">Last error</dt>
          <dd class="text-rose-800">{{ data.settings.liveError }}</dd>
        </template>
      </dl>
      <ul v-if="data.warnings?.length" class="mt-4 space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">
        <li v-for="w in data.warnings" :key="w"><i class="fa-solid fa-triangle-exclamation mr-1.5" aria-hidden="true"></i>{{ w }}</li>
      </ul>
      <div v-if="data.turn && !data.simulation" class="mt-4 flex flex-wrap gap-2">
        <button type="button" class="btn-secondary" :disabled="starting" @click="fetchLive"><i class="fa-solid fa-satellite-dish" aria-hidden="true"></i>Fetch live now</button>
      </div>
      <div class="mt-4">
        <JobProgress :job-id="job?.id ?? null" :label="job?.label ?? ''" @finished="jobFinished" />
      </div>
    </section>

    <section v-if="data.turn" class="card min-w-0" aria-labelledby="tc-games">
      <div class="border-b border-slate-200 px-4 py-4">
        <h2 id="tc-games" class="font-semibold text-slate-900">Games ({{ data.games.length }})</h2>
        <p class="mt-1 text-sm text-slate-600">Final stats are written by themselves after the grace period. Check the flagged games before completing.</p>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead class="bg-slate-50">
            <tr>
              <th scope="col" class="th">Game</th>
              <th scope="col" class="th hidden md:table-cell">Tip-off</th>
              <th scope="col" class="th">Score</th>
              <th scope="col" class="th">State</th>
              <th scope="col" class="th hidden lg:table-cell">Checks</th>
              <th scope="col" class="th"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="g in data.games" :key="g.gameCode">
              <td class="td">
                <RouterLink :to="`/games/${g.gameCode}`" class="num font-medium text-slate-900 hover:text-brand-700">{{ clubTag(g.home.code) }} – {{ clubTag(g.away.code) }}</RouterLink>
                <p class="text-xs text-slate-600">{{ g.gameCode }}</p>
              </td>
              <td class="td num hidden md:table-cell">{{ formatTipOff(g.tipOffAt) }}</td>
              <td class="td num">{{ score(g) }}</td>
              <td class="td"><ToneBadge :tone="gameState(g).tone" :label="gameState(g).label" /></td>
              <td class="td hidden text-xs lg:table-cell">
                <p v-if="g.pirMismatches" class="text-amber-800">{{ g.pirMismatches }} PIR ≠ valuation</p>
                <p v-if="g.locked" class="text-slate-600">Edited in the panel</p>
                <p v-if="g.lastPolledAt" class="text-slate-600">Fetched {{ formatDateTime(g.lastPolledAt) }}</p>
              </td>
              <td class="td text-right">
                <button v-if="!data.simulation && g.outcome === 'PLAYED' && g.finalAt" type="button" class="btn-secondary h-9" :aria-label="`Re-fetch final stats of ${clubTag(g.home.code)}–${clubTag(g.away.code)}`" :disabled="starting" @click="refetch(g)">
                  Re-fetch final stats
                </button>
                <button v-else-if="canMarkFinal(g)" type="button" class="btn-secondary h-9" :aria-label="`Mark final ${clubTag(g.home.code)}–${clubTag(g.away.code)}`" :disabled="starting" @click="askMarkFinal(g)">
                  Mark final
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="!data.games.length" class="p-4 text-sm text-slate-600">This Turn has no games.</p>
      </div>
    </section>

    <section v-if="data.turn" class="card p-5" aria-labelledby="tc-complete">
      <h2 id="tc-complete" class="font-semibold text-slate-900">{{ completeLabel }}</h2>
      <p class="mt-1 max-w-3xl text-sm text-slate-600">
        Available in Check results, once every played game has its final stats. Scores and ranks change only here, never during live games.
      </p>
      <ul v-if="data.blockers.length" class="mt-3 list-disc space-y-1 pl-5 text-sm text-amber-900">
        <li v-for="b in data.blockers" :key="b">{{ b }}</li>
      </ul>
      <p v-else-if="data.status !== 'CHECK_LIVE_SCORES'" class="mt-3 text-sm text-slate-700">The status is {{ GAME_STATUS_LABEL[data.status] }}: wait for Check results.</p>
      <button type="button" class="btn-primary mt-4" :disabled="!data.canComplete || starting || job?.kind === 'complete'" @click="askComplete">
        <i class="fa-solid fa-flag-checkered" aria-hidden="true"></i>{{ completeLabel }}
      </button>
    </section>

    <section v-if="data.resetAllowed && !data.simulation" class="card border-2 border-dashed border-rose-300 p-5" aria-labelledby="tc-reset">
      <h2 id="tc-reset" class="font-semibold text-rose-900"><i class="fa-solid fa-flask mr-2" aria-hidden="true"></i>Testing only: reset the game to Round 1</h2>
      <p class="mt-1 max-w-3xl text-sm text-slate-700">
        Deletes every score, rank, player statistic and live snapshot of this season, sets prices back to their initial values and the game
        back to Round 1, Turn 1, Trades open. Teams stay with no score, unless you delete them too. Round 1's lock time is in the past, so
        the engine locks it within 15 seconds. Never shown in Production.
      </p>
      <button type="button" class="btn-danger mt-4" :disabled="starting || job?.kind === 'reset'" @click="askReset">
        <i class="fa-solid fa-rotate-left" aria-hidden="true"></i>Reset to Round 1
      </button>
    </section>

    <ModalDialog v-model:open="resetOpen" title="Reset the game to Round 1?" @submit="confirmReset">
      <p class="text-sm text-slate-700">This deletes the season's scores, ranks, statistics and price changes. It can't be undone; take a backup first if you need this state.</p>
      <fieldset class="space-y-2">
        <legend class="text-sm font-medium text-slate-800">Teams</legend>
        <label v-for="option in RESET_TEAMS" :key="option.value" class="flex items-center gap-2 text-sm text-slate-700">
          <input v-model="resetTeams" type="radio" name="reset-teams" :value="option.value" class="h-4 w-4 border-slate-400 accent-brand-700" />
          {{ option.label }}
        </label>
      </fieldset>
      <FormField v-model="resetWord" label="Type RESET to confirm" autocomplete="off" required />
      <p v-if="reset.message.value" class="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">{{ reset.message.value }}</p>
      <template #actions>
        <button type="submit" class="btn-danger" :disabled="reset.saving.value || resetWord !== 'RESET'">Reset to Round 1</button>
      </template>
    </ModalDialog>

    <ConfirmDialog
      v-model:open="markOpen"
      :title="markTarget ? `Mark ${clubTag(markTarget.home.code)}–${clubTag(markTarget.away.code)} final?` : 'Mark final?'"
      :message="markText"
      confirm-label="Mark final"
      :busy="mark.saving.value"
      :error="mark.message.value"
      @confirm="confirmMarkFinal"
    />

    <ConfirmDialog
      v-model:open="confirmOpen"
      :title="`${completeLabel}?`"
      :message="confirmText"
      :confirm-label="completeLabel"
      :busy="complete.saving.value"
      :error="complete.message.value"
      @confirm="confirmComplete"
    />
  </template>
  <p v-else class="text-sm text-slate-600">Loading…</p>
</template>
