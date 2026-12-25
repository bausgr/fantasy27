<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '@/api/client';
import type { GameOutcome, Job, Round, RoundsResponse, Turn, TurnGameRow } from '@/api/types';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import FormField from '@/components/FormField.vue';
import FormMessage from '@/components/FormMessage.vue';
import JobProgress from '@/components/JobProgress.vue';
import LockBadge from '@/components/LockBadge.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import SimulationNote from '@/components/SimulationNote.vue';
import ToneBadge from '@/components/ToneBadge.vue';
import { useSubmit } from '@/composables/useSubmit';
import { useClubTag } from '@/composables/useTeams';
import { formatDate, seasonLabel, toDateInput } from '@/lib/format';
import { browserTimeZone, formatTipOff, fromDateTimeLocal, OUTCOME_LABEL, PHASE_LABEL, ROUND_STATUS_LABEL, toDateTimeLocal, TURN_STATUS_LABEL } from '@/lib/game';
import { useSeasonStore } from '@/stores/season';
import { useToastStore } from '@/stores/toast';

const toast = useToastStore();
const clubTag = useClubTag();
const season = useSeasonStore();
const data = ref<RoundsResponse | null>(null);
const loadError = ref<string | null>(null);
const timeZone = browserTimeZone();

async function load() {
  try {
    data.value = await api<RoundsResponse>('/api/rounds', { query: { season: season.current } });
    loadError.value = null;
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : 'Could not load the rounds.';
  }
}
onMounted(load);

/** During a season simulation the page only shows: the server refuses changes too. */
const viewOnly = computed(() => Boolean(data.value?.simulation));
const allTurns = computed(() => (data.value?.items ?? []).flatMap((round) => round.turns.map((turn) => ({ round, turn }))));
const teamsOf = (game: { homeCode: string; awayCode: string }) => `${clubTag(game.homeCode)} – ${clubTag(game.awayCode)}`;

// Build job
const build = useSubmit();
const jobId = ref<number | null>(null);
async function startBuild() {
  const result = await build.run(() => api<Job>('/api/rounds/build', { method: 'POST', body: { season: season.current } }));
  if (result.ok) jobId.value = result.value.id;
  else toast.show(build.message.value ?? 'Could not start the build.', 'error');
}
function buildFinished(job: Job) {
  if (job.status === 'SUCCEEDED') toast.show('Rounds and Turns built.');
  else toast.show('The build failed. See the job for details.', 'error');
  void load();
}

/**
 * The edit forms send only what was changed: the engine changes statuses and lock times by itself, so sending back the
 * ones this page loaded could reopen a locked or completed Turn. (Saving without changes still locks the row.)
 */
function changedFields(current: Record<string, string | boolean>, before: Record<string, string | boolean>): Record<string, string | boolean | null> {
  return Object.fromEntries(Object.entries(current).filter(([key, value]) => String(value) !== String(before[key])));
}

// Round edit
const roundOpen = ref(false);
const editingRound = ref<Round | null>(null);
const roundForm = ref({ name: '', phase: 'RS', unlimitedTrades: false, status: 'UPCOMING' });
const roundLoaded = ref({ ...roundForm.value });
const roundSave = useSubmit();
function editRound(round: Round) {
  editingRound.value = round;
  roundForm.value = { name: round.name, phase: round.phase, unlimitedTrades: round.unlimitedTrades, status: round.status };
  roundLoaded.value = { ...roundForm.value };
  roundSave.reset();
  roundOpen.value = true;
}
async function submitRound() {
  const round = editingRound.value;
  if (!round) return;
  const result = await roundSave.run(() => api<Round>(`/api/rounds/${round.id}`, { method: 'PATCH', body: changedFields(roundForm.value, roundLoaded.value) }));
  if (!result.ok) return;
  roundOpen.value = false;
  toast.show(`${result.value.name} saved and locked.`);
  void load();
}

// Turn edit
const turnOpen = ref(false);
const editingTurn = ref<Turn | null>(null);
const turnForm = ref({ number: '', gameDate: '', lockAt: '', status: 'UPCOMING' });
const turnLoaded = ref({ ...turnForm.value });
const turnSave = useSubmit();
function editTurn(turn: Turn) {
  editingTurn.value = turn;
  turnForm.value = { number: String(turn.number), gameDate: toDateInput(turn.gameDate), lockAt: toDateTimeLocal(turn.lockAt), status: turn.status };
  turnLoaded.value = { ...turnForm.value };
  turnSave.reset();
  turnOpen.value = true;
}
async function submitTurn() {
  const turn = editingTurn.value;
  if (!turn) return;
  const body = changedFields(turnForm.value, turnLoaded.value);
  if ('lockAt' in body) body.lockAt = fromDateTimeLocal(turnForm.value.lockAt);
  const result = await turnSave.run(() => api<Turn>(`/api/turns/${turn.id}`, { method: 'PATCH', body }));
  if (!result.ok) return;
  turnOpen.value = false;
  toast.show(`Turn ${result.value.number} saved and locked.`);
  void load();
}

async function unlock(path: string, label: string) {
  try {
    await api(path, { method: 'POST' });
    toast.show(`${label} unlocked: the next build may change it.`);
    void load();
  } catch (err) {
    toast.show(err instanceof Error ? err.message : 'Could not unlock.', 'error');
  }
}

// Move a game to another Turn
const moveOpen = ref(false);
const moving = ref<{ gameCode: string; label: string; fromTurnId: number | null } | null>(null);
const targetTurnId = ref('');
const moveSave = useSubmit();
function askMove(gameCode: string, label: string, fromTurnId: number | null) {
  moving.value = { gameCode, label, fromTurnId };
  targetTurnId.value = '';
  moveSave.reset();
  moveOpen.value = true;
}
async function submitMove() {
  const game = moving.value;
  if (!game) return;
  if (!targetTurnId.value) {
    moveSave.errors.value = { turnId: 'Choose a Turn.' };
    return;
  }
  const result = await moveSave.run(() => api(`/api/turns/${targetTurnId.value}/games/${encodeURIComponent(game.gameCode)}`, { method: 'PUT' }));
  if (!result.ok) return;
  moveOpen.value = false;
  toast.show(`${game.label} moved. The build keeps it there until you unlock it.`);
  void load();
}

// Delete a Turn (only an empty one)
const deletingTurn = ref<Turn | null>(null);
const confirmOpen = ref(false);
const remove = useSubmit();
function askDeleteTurn(turn: Turn) {
  deletingTurn.value = turn;
  remove.reset();
  confirmOpen.value = true;
}
async function confirmDelete() {
  const turn = deletingTurn.value;
  if (!turn) return;
  const result = await remove.run(() => api(`/api/turns/${turn.id}`, { method: 'DELETE' }));
  if (!result.ok) return;
  confirmOpen.value = false;
  toast.show(`Turn ${turn.number} deleted.`);
  void load();
}

const gameLabel = (row: TurnGameRow) => `${teamsOf(row.game)} (${row.gameCode})`;

// How a game counts (Phase 6): postponed and cancelled games give both clubs' players their season average.
const OUTCOMES = Object.keys(OUTCOME_LABEL) as GameOutcome[];
async function setOutcome(row: TurnGameRow, event: Event) {
  const select = event.target as HTMLSelectElement;
  const outcome = select.value as GameOutcome;
  try {
    await api(`/api/turns/games/${encodeURIComponent(row.gameCode)}`, { method: 'PATCH', body: { outcome } });
    row.outcome = outcome;
    row.locked = true;
    toast.show(`${gameLabel(row)}: ${OUTCOME_LABEL[outcome].toLowerCase()}.`);
  } catch (err) {
    select.value = row.outcome;
    toast.show(err instanceof Error ? err.message : 'Could not change the outcome.', 'error');
  }
}
</script>

<template>
  <h1 class="sr-only">Rounds and turns</h1>
  <section class="card space-y-4 p-5" aria-labelledby="build-title">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h2 id="build-title" class="font-semibold text-slate-900">Rounds and Turns · {{ seasonLabel(season.current) }}</h2>
        <p class="mt-1 max-w-3xl text-sm text-slate-600">
          One Round per EuroLeague round; one Turn per game day (Madrid date), numbered in date order. The Turn's lock time is its first tip-off.
          Rows you edit are locked and the build keeps them, as it does Turns that have locked or are completed, with their games. Times are shown in your time zone ({{ timeZone }}).
        </p>
      </div>
      <button v-if="data && !viewOnly" type="button" class="btn-primary" :disabled="build.saving.value" @click="startBuild">
        <i class="fa-solid fa-hammer" aria-hidden="true"></i>Build Rounds and Turns
      </button>
    </div>
    <JobProgress :job-id="jobId" label="Build Rounds and Turns" @finished="buildFinished" />
  </section>

  <p v-if="loadError" class="card p-4 text-sm text-rose-800" role="alert">{{ loadError }}</p>
  <template v-else-if="data">
    <SimulationNote :simulation="data.simulation">Dates and lock times are the season's real ones. Rounds and Turns can be changed again once the simulation has ended.</SimulationNote>
    <section v-if="data.unassigned.length" class="card p-5" aria-labelledby="unassigned-title">
      <h2 id="unassigned-title" class="font-semibold text-slate-900">Games in no Turn ({{ data.unassigned.length }})</h2>
      <p v-if="!viewOnly" class="mt-1 text-sm text-slate-600">Run the build, or assign them by hand.</p>
      <ul class="mt-3 flex flex-wrap gap-2 text-sm">
        <li v-for="game in data.unassigned" :key="game.gameCode" class="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5">
          <span class="num">R{{ game.gameday }} · {{ teamsOf(game) }} · {{ formatTipOff(game.tipOffAt) }}</span>
          <button v-if="!viewOnly" type="button" class="text-sm font-medium text-brand-700 hover:underline" @click="askMove(game.gameCode, teamsOf(game), null)">Assign</button>
        </li>
      </ul>
    </section>

    <p v-if="!data.items.length" class="card p-6 text-center text-sm text-slate-600">No Rounds yet for this season. Use “Build Rounds and Turns”.</p>

    <details v-for="round in data.items" :key="round.id" class="card group min-w-0">
      <summary class="flex cursor-pointer flex-wrap items-center gap-3 px-5 py-4 marker:content-none">
        <i class="fa-solid fa-chevron-right text-xs text-slate-500 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden="true"></i>
        <span class="font-semibold text-slate-900">{{ round.name }}</span>
        <span class="text-sm text-slate-600">{{ PHASE_LABEL[round.phase] ?? round.phase }} · {{ round.turns.length }} {{ round.turns.length === 1 ? 'Turn' : 'Turns' }}</span>
        <ToneBadge :tone="round.status === 'COMPLETED' ? 'good' : round.status === 'IN_PROGRESS' ? 'warn' : 'neutral'" :label="ROUND_STATUS_LABEL[round.status]" />
        <ToneBadge v-if="round.unlimitedTrades" tone="neutral" label="Unlimited trades" />
        <LockBadge :locked="round.locked" />
      </summary>
      <div class="space-y-4 border-t border-slate-200 px-5 py-4">
        <div v-if="!viewOnly" class="flex flex-wrap gap-2">
          <button type="button" class="btn-secondary h-9" @click="editRound(round)"><i class="fa-solid fa-pen" aria-hidden="true"></i>Edit Round</button>
          <button v-if="round.locked" type="button" class="btn-secondary h-9" @click="unlock(`/api/rounds/${round.id}/unlock`, round.name)"><i class="fa-solid fa-lock-open" aria-hidden="true"></i>Unlock</button>
        </div>
        <div v-for="turn in round.turns" :key="turn.id" class="rounded-lg border border-slate-200">
          <div class="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3">
            <span class="font-semibold text-slate-900">T{{ turn.number }}</span>
            <span class="text-sm text-slate-700">{{ formatDate(turn.gameDate) }}</span>
            <span class="text-sm text-slate-600">Lock: <span class="num font-medium text-slate-800">{{ formatTipOff(turn.lockAt) }}</span></span>
            <ToneBadge :tone="turn.status === 'COMPLETED' ? 'good' : turn.status === 'LOCKED' ? 'bad' : 'neutral'" :label="TURN_STATUS_LABEL[turn.status]" />
            <LockBadge :locked="turn.locked" />
            <span v-if="!viewOnly" class="ml-auto flex">
              <button type="button" class="icon-btn" :aria-label="`Edit ${round.name} Turn ${turn.number}`" @click="editTurn(turn)"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>
              <button v-if="turn.locked" type="button" class="icon-btn" :aria-label="`Unlock ${round.name} Turn ${turn.number}`" @click="unlock(`/api/turns/${turn.id}/unlock`, `Turn ${turn.number}`)"><i class="fa-solid fa-lock-open" aria-hidden="true"></i></button>
              <button v-if="!turn.games.length" type="button" class="icon-btn hover:text-rose-700" :aria-label="`Delete ${round.name} Turn ${turn.number}`" @click="askDeleteTurn(turn)"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
            </span>
          </div>
          <ul class="divide-y divide-slate-100 text-sm">
            <li v-for="row in turn.games" :key="row.gameCode" class="flex flex-wrap items-center gap-3 px-4 py-2">
              <RouterLink :to="`/games/${row.gameCode}`" class="num font-medium text-slate-900 hover:text-brand-700">{{ teamsOf(row.game) }}</RouterLink>
              <span class="num text-slate-600">{{ formatTipOff(row.game.tipOffAt) }}<template v-if="!row.game.confirmedTime"> (TBC)</template></span>
              <ToneBadge v-if="row.game.played" tone="good" label="Played" />
              <ToneBadge v-if="row.outcome !== 'PLAYED'" tone="bad" :label="OUTCOME_LABEL[row.outcome]" />
              <ToneBadge v-if="row.locked" tone="warn" label="Moved by admin" />
              <span class="ml-auto flex items-center gap-3">
                <!-- “Played” is how the game counts, not that it was played: left out in a simulation, where it would mislead. -->
                <label v-if="!viewOnly" :for="`outcome-${row.gameCode}`" class="sr-only">Outcome of {{ gameLabel(row) }}</label>
                <select
                  v-if="!viewOnly"
                  :id="`outcome-${row.gameCode}`"
                  class="field h-8 w-auto py-0 text-sm"
                  :value="row.outcome"
                  :disabled="turn.status === 'COMPLETED'"
                  @change="setOutcome(row, $event)"
                >
                  <option v-for="o in OUTCOMES" :key="o" :value="o">{{ OUTCOME_LABEL[o] }}</option>
                </select>
                <button v-if="row.locked && !viewOnly" type="button" class="text-sm font-medium text-slate-700 hover:underline" @click="unlock(`/api/turns/games/${encodeURIComponent(row.gameCode)}/unlock`, gameLabel(row))">Unlock</button>
                <button v-if="!viewOnly && turn.status !== 'COMPLETED'" type="button" class="text-sm font-medium text-brand-700 hover:underline" @click="askMove(row.gameCode, gameLabel(row), turn.id)">Move</button>
              </span>
            </li>
            <li v-if="!turn.games.length" class="px-4 py-3 text-slate-600">No games.</li>
          </ul>
        </div>
        <p v-if="!round.turns.length" class="text-sm text-slate-600">No Turns.</p>
      </div>
    </details>
  </template>
  <p v-else class="text-sm text-slate-600">Loading…</p>

  <ModalDialog v-model:open="roundOpen" :title="`Edit ${editingRound?.name ?? 'Round'}`" description="Saving locks this Round: the build keeps your values." @submit="submitRound">
    <FormMessage :message="roundSave.message.value" />
    <div class="grid gap-4 sm:grid-cols-2">
      <FormField v-model="roundForm.name" label="Name" :error="roundSave.errors.value['name']" required />
      <FormField label="Phase" :error="roundSave.errors.value['phase']" required>
        <template #default="{ id, invalid, describedBy }">
          <select :id="id" v-model="roundForm.phase" class="field" :aria-invalid="invalid || undefined" :aria-describedby="describedBy">
            <option v-for="(label, code) in PHASE_LABEL" :key="code" :value="code">{{ label }}</option>
          </select>
        </template>
      </FormField>
      <FormField label="Status" :error="roundSave.errors.value['status']" required>
        <template #default="{ id, invalid, describedBy }">
          <select :id="id" v-model="roundForm.status" class="field" :aria-invalid="invalid || undefined" :aria-describedby="describedBy">
            <option v-for="(label, code) in ROUND_STATUS_LABEL" :key="code" :value="code">{{ label }}</option>
          </select>
        </template>
      </FormField>
    </div>
    <fieldset class="flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-700">
      <legend class="sr-only">Limits</legend>
      <label class="flex items-center gap-2"><input v-model="roundForm.unlimitedTrades" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> Unlimited trades</label>
    </fieldset>
    <template #actions>
      <button type="submit" class="btn-primary" :disabled="roundSave.saving.value">Save Round</button>
    </template>
  </ModalDialog>

  <ModalDialog v-model:open="turnOpen" :title="`Edit Turn ${editingTurn?.number ?? ''}`" description="Saving locks this Turn: the build keeps its number, date and lock time." @submit="submitTurn">
    <FormMessage :message="turnSave.message.value" />
    <div class="grid gap-4 sm:grid-cols-2">
      <FormField v-model="turnForm.number" label="Number" type="number" :error="turnSave.errors.value['number']" required />
      <FormField v-model="turnForm.gameDate" label="Game day" type="date" :error="turnSave.errors.value['gameDate']" required />
      <FormField v-model="turnForm.lockAt" label="Lock time" type="datetime-local" :hint="`Your time zone: ${timeZone}. Empty = no countdown.`" :error="turnSave.errors.value['lockAt']" />
      <FormField label="Status" :error="turnSave.errors.value['status']" required>
        <template #default="{ id, invalid, describedBy }">
          <select :id="id" v-model="turnForm.status" class="field" :aria-invalid="invalid || undefined" :aria-describedby="describedBy">
            <option v-for="(label, code) in TURN_STATUS_LABEL" :key="code" :value="code">{{ label }}</option>
          </select>
        </template>
      </FormField>
    </div>
    <template #actions>
      <button type="submit" class="btn-primary" :disabled="turnSave.saving.value">Save Turn</button>
    </template>
  </ModalDialog>

  <ModalDialog v-model:open="moveOpen" :title="`Move ${moving?.label ?? 'game'}`" description="For a postponed or moved game. The build keeps it in the Turn you choose." @submit="submitMove">
    <FormMessage :message="moveSave.message.value" />
    <FormField label="Move to" :error="moveSave.errors.value['turnId']" required>
      <template #default="{ id, invalid, describedBy }">
        <select :id="id" v-model="targetTurnId" class="field" :aria-invalid="invalid || undefined" :aria-describedby="describedBy">
          <option value="" disabled>Choose a Turn</option>
          <option v-for="{ round, turn } in allTurns" :key="turn.id" :value="String(turn.id)" :disabled="turn.id === moving?.fromTurnId || turn.status === 'COMPLETED'">
            {{ round.name }} · T{{ turn.number }} · {{ formatDate(turn.gameDate) }}{{ turn.status === 'COMPLETED' ? ' · completed' : '' }}
          </option>
        </select>
      </template>
    </FormField>
    <template #actions>
      <button type="submit" class="btn-primary" :disabled="moveSave.saving.value">Move game</button>
    </template>
  </ModalDialog>

  <ConfirmDialog
    v-model:open="confirmOpen"
    :title="`Delete Turn ${deletingTurn?.number ?? ''}?`"
    message="Only an empty Turn can be deleted. The next build may create it again if games are on that day."
    :busy="remove.saving.value"
    :error="remove.message.value"
    @confirm="confirmDelete"
  />
</template>
