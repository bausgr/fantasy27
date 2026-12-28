<script setup lang="ts">
// Testing › Season simulation: runs `npm run sim` as a job from the panel (only where the API allows it). With pauses,
// the run waits in every game mode until it is continued or ended here. Three tabs: the controls, the step times, the
// report; all three stay in the page (v-show), so what was typed and the running step's progress are kept.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api } from '@/api/client';
import type { Job, Round, RoundsResponse, SimReport, SimulationState } from '@/api/types';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import FormField from '@/components/FormField.vue';
import FormMessage from '@/components/FormMessage.vue';
import JobProgress from '@/components/JobProgress.vue';
import SimRoundProgress from '@/components/SimRoundProgress.vue';
import SimStepTimes from '@/components/SimStepTimes.vue';
import { useSubmit } from '@/composables/useSubmit';
import { formatDateTime } from '@/lib/format';
import { GAME_STATUS_LABEL, JOB_STATUS_LABEL } from '@/lib/game';

type Tab = 'sim' | 'times' | 'report';
const TABS: { key: Tab; label: string }[] = [
  { key: 'sim', label: 'Season simulation' },
  { key: 'times', label: 'Time per step' },
  { key: 'report', label: 'The run so far' },
];
const tab = ref<Tab>('sim');
/** The arrow keys, Home and End move between the tabs, as the ARIA tab pattern asks. */
async function onTabKey(e: KeyboardEvent) {
  const at = TABS.findIndex((t) => t.key === tab.value);
  const to = { ArrowRight: (at + 1) % TABS.length, ArrowLeft: (at + TABS.length - 1) % TABS.length, Home: 0, End: TABS.length - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  tab.value = TABS[to]!.key;
  await nextTick();
  document.getElementById(`sim-tab-${tab.value}`)?.focus();
}

const data = ref<SimulationState | null>(null);
const loadError = ref<string | null>(null);
const runningJobId = ref<number | null>(null);
const confirmOpen = ref(false);
/** Own teams the simulation leaves alone: all of them until the admin unticks one. */
const manualIds = ref<number[]>([]);
/** Stop at every game mode: off unless the admin wants to play along. */
const pauses = ref(false);
const endOpen = ref(false);
const start = useSubmit();
const proceed = useSubmit();
const end = useSubmit();
const adding = useSubmit();
/** New users while trades are open, for Continue or for Add users alone; empty: none. */
const newUsers = ref<number | ''>('');
/** How the simulated teams save on Continue: spread over a time for teams, or in bursts at the same moment. */
const saving = ref<'period' | 'burst'>('period');
/** The time for teams; the run remembers the last one. */
const minutes = ref<number | ''>(3);
/** Simulated teams saving at the same moment; 1: one after another. */
const atOnce = ref<number | ''>(1);

async function load() {
  try {
    const first = data.value === null;
    data.value = await api<SimulationState>('/api/simulation');
    if (first) manualIds.value = data.value.myTeams.map((t) => t.id);
    if (first && data.value.paused) minutes.value = data.value.paused.minutes;
    loadError.value = null;
    const last = data.value.lastJob;
    runningJobId.value = last?.status === 'RUNNING' ? last.id : null;
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : 'Could not load the season simulation.';
    runningJobId.value = null;
  }
}
onMounted(load);

/** The game's Rounds, for the progress table: loaded once, when there is a run with pauses. */
const rounds = ref<Round[]>([]);
const roundsError = ref(false);
async function loadRounds() {
  try {
    rounds.value = (await api<RoundsResponse>('/api/rounds')).items;
    roundsError.value = false;
  } catch {
    roundsError.value = true;
  }
}

/** While a step runs, the progress table follows it; the end of the step is JobProgress's to notice. */
async function refresh() {
  const id = runningJobId.value;
  if (id === null) return;
  try {
    const fresh = await api<SimulationState>('/api/simulation');
    if (runningJobId.value === id && fresh.lastJob?.id === id && fresh.lastJob.status === 'RUNNING') data.value = fresh;
  } catch {
    // The server is busy: the next one shows it.
  }
}
const refreshTimer = setInterval(() => void refresh(), 5000);
onBeforeUnmount(() => clearInterval(refreshTimer));

const stateLine = computed(() => {
  const s = data.value?.state;
  if (!s) return '';
  const where = s.round === null ? 'No current Round' : `Round ${s.round} · Turn ${s.turn ?? '—'}`;
  const status = s.status ? GAME_STATUS_LABEL[s.status] : '—';
  return `${where} · ${status} · ${s.teams} teams`;
});

const lastJob = computed(() => data.value?.lastJob ?? null);
/** How long the last job took: "1.0 seconds", from a minute on "3 min"; null while it runs. */
const lastTook = computed(() => {
  const job = lastJob.value;
  if (!job?.finishedAt) return null;
  const seconds = Math.max(0, Date.parse(job.finishedAt) - Date.parse(job.startedAt ?? job.createdAt)) / 1000;
  return seconds < 59.95 ? `${seconds.toFixed(1)} seconds` : `${Math.round(seconds / 60)} min`;
});
const lastRunLine = computed(() => {
  const job = lastJob.value;
  if (!job) return 'Never run.';
  const started = job.startedAt ?? job.createdAt;
  return `Last run: ${formatDateTime(started)}${lastTook.value === null ? '' : `, ${lastTook.value}`}, ${JOB_STATUS_LABEL[job.status].toLowerCase()}`;
});
const report = computed<SimReport | null>(() => (lastJob.value?.status === 'SUCCEEDED' && lastJob.value.result ? (lastJob.value.result as unknown as SimReport) : null));
/** Something to look at in the report: its tab gets a mark, since the report is hidden behind it. */
const attention = computed(() => !!report.value && (report.value.warnings.length > 0 || report.value.rounds.some((r) => r.checks !== 'OK' || r.refusedSaves > 0)));
const simUsers = computed(() => report.value?.users.filter((email) => email.startsWith('sim')) ?? []);
/** The step times: the paused run's, also while a step runs or after one failed, else the last run's. */
const steps = computed(() => data.value?.paused?.steps ?? report.value?.steps ?? []);
const running = computed(() => runningJobId.value !== null);
/** The run waiting for the admin (never while a step is running). */
const paused = computed(() => (running.value ? null : (data.value?.paused ?? null)));
/** The Round the run is in, also while a step runs. */
const progress = computed(() => data.value?.paused ?? null);
const progressTurns = computed(() => rounds.value.find((r) => r.number === progress.value?.round)?.turns ?? []);
watch(
  () => progress.value?.round,
  (round) => {
    if (round !== undefined && progressTurns.value.length === 0) void loadRounds();
  },
);
const pausedAt = computed(() => (paused.value ? `Round ${paused.value.round} Turn ${paused.value.turn}` : ''));
const pausedTitle = computed(() => `Paused at ${pausedAt.value}${paused.value?.status ? ` · ${GAME_STATUS_LABEL[paused.value.status]}` : ''}`);
const teamsLocked = computed(() => paused.value?.status === 'GAME_LOCKED' || paused.value?.status === 'CHECK_LIVE_SCORES');
/** The other teams make their moves on Continue. */
const teamsMove = computed(() => paused.value?.status === 'TRADES_OPEN' || paused.value?.status === 'SUBS_OPEN');
/** What the mode is for and what Continue does from it. */
const pausedText = computed(() => {
  const p = paused.value;
  switch (p?.status) {
    case 'TRADES_OPEN':
    case 'SUBS_OPEN':
      return (
        (p.manual.length ? `Save ${p.manual.join(' and ')} in the app, then continue. ` : '') +
        `Continue first lets every other team make its ${p.status === 'TRADES_OPEN' ? 'trades and swaps' : 'swaps'}, then locks all teams and shows Live games.` +
        (p.manual.length && saving.value === 'period' ? ' With a time for teams you can also save yours while it runs.' : '')
      );
    case 'GAME_LOCKED':
      return 'Teams are locked. The box scores show as live scores. Continue ends the games and shows Check results.';
    case 'CHECK_LIVE_SCORES':
      return 'Teams are locked. Continue evaluates players and teams, updates the rankings and opens the next mode.';
    default:
      return 'The last step did not finish, or the Turn was completed on Turn control. Continue picks the run up from where the game is.';
  }
});
const busy = computed(() => running.value || start.saving.value || proceed.saving.value || end.saving.value || adding.saving.value);
const runLabel = computed(() => (paused.value ? 'Start again from Round 1' : 'Run simulation'));

const manualNames = computed(() => (data.value?.myTeams ?? []).filter((t) => manualIds.value.includes(t.id)).map((t) => t.name));

const confirmText = computed(
  () =>
    (paused.value ? `This throws away the simulation paused at ${pausedAt.value}. ` : '') +
    `This resets the season to Round 1, empties every team (${data.value?.state.teams ?? 0} now), and ` +
    (pauses.value ? 'stops at every game mode until you continue. ' : 'plays every Turn up to where the real game stands. ') +
    (manualNames.value.length ? `You play ${manualNames.value.join(' and ')} yourself: emptied too, then left alone. ` : '') +
    "It takes a few minutes and takes no backup: to keep today's data, back it up first.",
);
const endText = computed(
  () =>
    `This ends the simulation at ${pausedAt.value} and puts the real lock times, clubs and coaches back. Teams, scores and prices stay as they are. ` +
    (teamsLocked.value ? 'The Turn stays locked and goes on as in the real game. ' : "If this Turn's real lock time has passed, the game locks right away. ") +
    "You can't continue this run afterwards.",
);

function askRun() {
  start.reset();
  confirmOpen.value = true;
}
async function confirmRun() {
  const result = await start.run(() => api<Job>('/api/simulation/run', { method: 'POST', body: { manualTeamIds: manualIds.value, pauses: pauses.value, restart: paused.value !== null } }));
  if (!result.ok) return;
  confirmOpen.value = false;
  runningJobId.value = result.value.id;
}
async function continueRun() {
  // Only the open modes have saves; an empty field goes as null, for the server's message.
  const orNull = (n: number | '') => (n === '' ? null : n);
  const body = !teamsMove.value ? {} : saving.value === 'period' ? { minutes: orNull(minutes.value) } : { atOnce: orNull(atOnce.value) };
  const joining = paused.value?.canAddUsers && newUsers.value !== '' ? { newUsers: newUsers.value } : {};
  adding.reset();
  const result = await proceed.run(() => api<Job>('/api/simulation/continue', { method: 'POST', body: { ...body, ...joining } }));
  if (!result.ok) return;
  newUsers.value = '';
  runningJobId.value = result.value.id;
}
async function addUsers() {
  // An empty field goes as null: the server answers with the same message as for any other wrong number.
  const count = newUsers.value === '' ? null : newUsers.value;
  proceed.reset();
  const result = await adding.run(() => api<Job>('/api/simulation/users', { method: 'POST', body: { count } }));
  if (!result.ok) return;
  newUsers.value = '';
  runningJobId.value = result.value.id;
}
function askEnd() {
  end.reset();
  endOpen.value = true;
}
async function confirmEnd() {
  const result = await end.run(() => api<Job>('/api/simulation/end', { method: 'POST' }));
  if (!result.ok) return;
  endOpen.value = false;
  runningJobId.value = result.value.id;
}
async function finished() {
  await load(); // reads the new place first, so an old pause never flashes by
}
</script>

<template>
  <h1 class="sr-only">Season simulation</h1>
  <p v-if="loadError" class="card p-4 text-sm text-rose-800" role="alert">{{ loadError }}</p>
  <template v-else-if="data">
    <div role="tablist" aria-label="Season simulation views" class="flex flex-wrap gap-1 border-b border-slate-300" @keydown="onTabKey">
      <button
        v-for="t in TABS"
        :id="`sim-tab-${t.key}`"
        :key="t.key"
        type="button"
        role="tab"
        :aria-controls="`sim-panel-${t.key}`"
        :aria-selected="tab === t.key"
        :tabindex="tab === t.key ? 0 : -1"
        class="-mb-px min-h-11 cursor-pointer border-b-2 px-4 text-sm font-semibold"
        :class="tab === t.key ? 'border-brand-700 text-brand-800' : 'border-transparent text-slate-600 hover:border-slate-400 hover:text-slate-900'"
        @click="tab = t.key"
      >
        {{ t.label }}<template v-if="t.key === 'report' && attention"><i class="fa-solid fa-triangle-exclamation ml-1.5 text-amber-700" aria-hidden="true"></i><span class="sr-only">, something to look at</span></template>
      </button>
    </div>

    <div v-show="tab === 'sim'" id="sim-panel-sim" role="tabpanel" aria-labelledby="sim-tab-sim">
      <section class="card border-2 border-dashed border-rose-300 p-5" aria-labelledby="sim-title">
        <h2 id="sim-title" class="text-lg font-semibold text-slate-900"><i class="fa-solid fa-flask mr-2" aria-hidden="true"></i>Season simulation</h2>
        <p class="mt-2 max-w-prose text-sm text-slate-700">
          Plays the season from Round 1 to where the real game stands, with 10 simulated users and every account that can sign in, 2 teams each (users added below keep their 1 or 2). Every run starts again from Round 1: all
          teams are emptied.
        </p>
        <p v-if="!running" class="mt-3 text-sm font-medium text-slate-900">Now: {{ stateLine }}</p>
        <p class="mt-1 text-sm text-slate-600">{{ lastRunLine }}</p>
        <SimRoundProgress v-if="progress && progressTurns.length" :paused="progress" :turns="progressTurns" :running="running" :failed="lastJob?.status === 'FAILED'" />
        <p v-else-if="progress && roundsError" class="mt-2 text-sm text-slate-700">The Round's progress could not be loaded. Reload the page to try again.</p>
        <p v-if="lastJob?.status === 'FAILED' && lastJob.error" class="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">{{ lastJob.error }}</p>
        <div v-if="paused" class="mt-4 rounded-lg border border-brand-200 bg-brand-50 p-4">
          <h3 class="text-sm font-semibold text-slate-900">{{ pausedTitle }}</h3>
          <p class="mt-1 max-w-prose text-sm text-slate-700">{{ pausedText }} The run waits here as long as you like.<template v-if="lastTook"> The last step took {{ lastTook }}.</template></p>
          <p v-if="proceed.message.value" class="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">{{ proceed.message.value }}</p>
          <p v-if="!paused.canAddUsers" class="mt-2 text-sm text-slate-700">New users can be added when trades are open, before you continue.</p>
          <form class="mt-4 border-t border-brand-200 pt-4" novalidate @submit.prevent="continueRun">
            <FormMessage :message="adding.message.value" />
            <FormField
              v-if="paused.canAddUsers"
              v-model="newUsers"
              class="mb-4 max-w-xs"
              label="New users (optional)"
              type="number"
              inputmode="numeric"
              hint="1 to 100,000, each with random details and 1 or 2 teams. Continue adds them first, then they pick their players with the other teams."
              :error="adding.errors.value['count'] ?? proceed.errors.value['newUsers']"
              :disabled="busy"
            />
            <fieldset v-if="teamsMove" class="mb-3" :disabled="busy">
              <legend class="text-sm font-medium text-slate-900">How the other teams save</legend>
              <label class="mt-2 flex items-center gap-2 text-sm text-slate-900">
                <input v-model="saving" type="radio" name="sim-saving" value="period" class="h-4 w-4 border-slate-400 accent-brand-700" /> Over a time for teams
              </label>
              <label class="mt-2 flex items-center gap-2 text-sm text-slate-900">
                <input v-model="saving" type="radio" name="sim-saving" value="burst" class="h-4 w-4 border-slate-400 accent-brand-700" /> At the same moment
              </label>
            </fieldset>
            <FormField
              v-if="teamsMove && saving === 'period'"
              v-model="minutes"
              class="max-w-xs"
              label="Time for teams (minutes)"
              type="number"
              inputmode="numeric"
              hint="1 to 30. Each team opens, makes its changes and saves at a time of its own, about half of them in the last quarter. When the time is up, all teams are locked."
              :error="proceed.errors.value['minutes']"
              :disabled="busy"
            />
            <FormField
              v-else-if="teamsMove"
              v-model="atOnce"
              class="max-w-xs"
              label="Teams saving at once"
              type="number"
              inputmode="numeric"
              hint="1 to 1,000. With 1, one team saves after another; with more, that many save at the same moment, as managers do just before the lock."
              :error="proceed.errors.value['atOnce']"
              :disabled="busy"
            />
            <div class="mt-3 flex flex-wrap justify-end gap-2">
              <button type="button" class="btn-secondary" :disabled="busy" @click="askEnd"><i class="fa-solid fa-stop" aria-hidden="true"></i>End simulation</button>
              <button v-if="paused.canAddUsers" type="button" class="btn-secondary" :disabled="busy" @click="addUsers"><i class="fa-solid fa-user-plus" aria-hidden="true"></i>Only add users</button>
              <button type="submit" class="btn-primary" :disabled="busy"><i class="fa-solid fa-forward-step" aria-hidden="true"></i>Continue</button>
            </div>
          </form>
        </div>
        <fieldset v-if="data.myTeams.length" class="mt-4" :disabled="running" aria-describedby="sim-mine-hint">
          <legend class="text-sm font-medium text-slate-900">Teams I play myself</legend>
          <p id="sim-mine-hint" class="mt-1 text-sm text-slate-600">The reset empties them too; after that the simulation never touches them.</p>
          <label v-for="t in data.myTeams" :key="t.id" class="mt-2 flex items-center gap-2 text-sm text-slate-900">
            <input v-model="manualIds" type="checkbox" :value="t.id" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> {{ t.name }}
          </label>
        </fieldset>
        <label class="mt-4 flex items-start gap-2 text-sm text-slate-900">
          <input v-model="pauses" type="checkbox" :disabled="running" class="mt-0.5 h-4 w-4 rounded border-slate-400 accent-brand-700" />
          Stop at every game mode, so I can play along
        </label>
        <div class="mt-4 flex justify-end">
          <button type="button" class="btn-danger" :disabled="busy" @click="askRun">
            <i class="fa-solid fa-play" aria-hidden="true"></i>{{ runLabel }}
          </button>
        </div>
        <div class="mt-4">
          <JobProgress :job-id="runningJobId" label="Season simulation" @finished="finished" />
        </div>
      </section>
    </div>

    <div v-show="tab === 'times'" id="sim-panel-times" role="tabpanel" aria-labelledby="sim-tab-times" tabindex="0">
      <SimStepTimes v-if="steps.length" :steps="steps" />
      <p v-else class="card p-4 text-sm text-slate-700">No step times yet.</p>
    </div>

    <div v-show="tab === 'report'" id="sim-panel-report" role="tabpanel" aria-labelledby="sim-tab-report" tabindex="0">
      <section v-if="report" class="card min-w-0" aria-labelledby="sim-last">
        <div class="border-b border-slate-200 px-4 py-4">
          <h2 id="sim-last" class="font-semibold text-slate-900">{{ report.paused ? 'The run so far' : 'Last run' }}</h2>
          <p class="mt-1 text-sm text-slate-600">
            {{ report.paused ? 'Paused' : 'Ended' }} at Round {{ report.endedAt.round }} Turn {{ report.endedAt.turn }}, {{ GAME_STATUS_LABEL[report.endedAt.status as keyof typeof GAME_STATUS_LABEL] ?? report.endedAt.status }}. Seed
            {{ report.seed }}.
          </p>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-sm">
            <caption class="sr-only">{{ report.paused ? 'The run so far' : 'Last run' }}, per Round. Refused: moves the rules refused / saves the server refused (should be 0).</caption>
            <thead class="bg-slate-50">
              <tr>
                <th scope="col" class="th">Round</th>
                <th scope="col" class="th">Turns</th>
                <th scope="col" class="th">Trades</th>
                <th scope="col" class="th">Swaps</th>
                <th scope="col" class="th">Refused</th>
                <th scope="col" class="th">Checks</th>
                <th scope="col" class="th">Leader</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-for="r in report.rounds" :key="r.round">
                <td class="td">{{ r.round }}</td>
                <td class="td">{{ r.turns }}</td>
                <td class="td">{{ r.round === 1 ? '—' : r.trades }}</td>
                <td class="td">{{ r.swaps }}</td>
                <td class="td" :class="{ 'font-semibold text-rose-800': r.refusedSaves > 0 }">{{ r.refusedMoves }} / {{ r.refusedSaves }}</td>
                <td class="td" :class="r.checks === 'OK' ? 'text-emerald-800' : 'font-semibold text-rose-800'">{{ r.checks }}</td>
                <td class="td">{{ r.leader ?? '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="space-y-2 border-t border-slate-200 px-4 py-4 text-sm text-slate-700">
          <p v-if="simUsers.length">
            Sign in as {{ simUsers[0] }} … {{ simUsers[simUsers.length - 1] }}; the password is in <code class="break-all">{{ report.passwordFile }}</code> on this computer.
          </p>
          <p v-if="report.loadUsers">
            {{ report.loadUsers }} added {{ report.loadUsers === 1 ? 'user' : 'users' }}; their emails and passwords are in <code class="break-all">{{ report.loadUsersFile }}</code> on this computer.
          </p>
          <p v-if="report.manual?.length">Left to their owner: {{ report.manual.join(', ') }}</p>
          <p v-if="report.unpriced.length">Still without a price (enter them on the Missing prices page): {{ report.unpriced.join('; ') }}</p>
          <ul v-if="report.warnings.length" class="space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-amber-900" role="alert">
            <li v-for="(w, i) in report.warnings" :key="i"><i class="fa-solid fa-triangle-exclamation mr-1.5" aria-hidden="true"></i>{{ w }}</li>
          </ul>
        </div>
      </section>
      <p v-else class="card p-4 text-sm text-slate-700">{{ running ? 'A step is running. The report is back when it is done.' : lastJob?.status === 'FAILED' ? 'The last step failed, so there is no report. The reason is in the Season simulation tab.' : 'No report yet.' }}</p>
    </div>

    <ConfirmDialog
      v-model:open="confirmOpen"
      :title="paused ? 'Start again from Round 1?' : 'Run the season simulation?'"
      :message="confirmText"
      :confirm-label="runLabel"
      :busy="start.saving.value"
      :error="start.message.value"
      @confirm="confirmRun"
    />
    <ConfirmDialog
      v-model:open="endOpen"
      title="End the simulation here?"
      :message="endText"
      confirm-label="End simulation"
      :busy="end.saving.value"
      :error="end.message.value"
      @confirm="confirmEnd"
    />
  </template>
  <p v-else class="text-sm text-slate-600">Loading…</p>
</template>
