<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '@/api/client';
import type { GameSettings, GameStatus, RoundsResponse } from '@/api/types';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import FormField from '@/components/FormField.vue';
import FormMessage from '@/components/FormMessage.vue';
import SimulationNote from '@/components/SimulationNote.vue';
import ToneBadge from '@/components/ToneBadge.vue';
import { useSubmit } from '@/composables/useSubmit';
import { formatDateTime } from '@/lib/format';
import { GAME_STATUS_LABEL, GAME_STATUS_TONE, formatTipOff } from '@/lib/game';
import { useSeasonStore } from '@/stores/season';
import { useToastStore } from '@/stores/toast';

const toast = useToastStore();
const season = useSeasonStore();
const settings = ref<GameSettings | null>(null);
const rounds = ref<RoundsResponse['items']>([]);
const loadError = ref<string | null>(null);
/** A season simulation moves the season, Round, Turn and status on by itself: the server refuses them meanwhile. */
const simulated = computed(() => Boolean(settings.value?.simulation));

const STATUSES: GameStatus[] = ['TRADES_OPEN', 'GAME_LOCKED', 'CHECK_LIVE_SCORES', 'SUBS_OPEN'];

type Form = {
  seasonCode: string;
  currentRoundId: string;
  currentTurnId: string;
  tradesPerRound: string;
  maxPerClub: string;
  budget: string;
  lateJoinPerRound: string;
  sponsorText: string;
  sponsorUrl: string;
  injuryScraperEnabled: boolean;
  injuryScraperMinutes: string;
  liveEnabled: boolean;
  livePollMinutes: string;
  liveGraceMinutes: string;
};
const form = ref<Form | null>(null);
/** The values as loaded: a save sends only the fields the admin changed, so a page left open can't put the game back. */
let loadedForm: Partial<Form> = {};

function toForm(s: GameSettings): Form {
  const text = (v: number | string | null) => (v == null ? '' : String(v));
  return {
    // Before the first save the game starts on the top-bar season.
    seasonCode: s.exists ? s.seasonCode : season.current,
    currentRoundId: text(s.currentRoundId),
    currentTurnId: text(s.currentTurnId),
    tradesPerRound: text(s.tradesPerRound),
    maxPerClub: text(s.maxPerClub),
    budget: s.budget.toFixed(1),
    lateJoinPerRound: s.lateJoinPerRound.toFixed(1),
    sponsorText: text(s.sponsorText),
    sponsorUrl: text(s.sponsorUrl),
    injuryScraperEnabled: s.injuryScraperEnabled,
    injuryScraperMinutes: text(s.injuryScraperMinutes),
    liveEnabled: s.liveEnabled,
    livePollMinutes: text(s.livePollMinutes),
    liveGraceMinutes: text(s.liveGraceMinutes),
  };
}

function showSettings(s: GameSettings) {
  settings.value = s;
  form.value = toForm(s);
  loadedForm = toForm(s);
}

/** The fields the admin changed since they were loaded; the whole form before the first save. */
function changedFields(current: Form): Partial<Form> {
  if (!settings.value?.exists) return current;
  // As text: a number field gives a number once it is edited.
  return Object.fromEntries(Object.entries(current).filter(([key, value]) => String(value) !== String(loadedForm[key as keyof Form])));
}

/** New settings while the form may hold unsaved edits (a status change): the untouched fields take the new values. */
function refreshUntouched(s: GameSettings) {
  const edits = form.value ? changedFields(form.value) : {};
  showSettings(s);
  form.value = { ...toForm(s), ...edits };
}

/** The Round and Turn pickers list the game's season (the form's), not the top-bar season. */
async function loadRounds(seasonCode: string) {
  rounds.value = (await api<RoundsResponse>('/api/rounds', { query: { season: seasonCode } })).items;
}

async function load() {
  try {
    const loaded = await api<GameSettings>('/api/game-settings');
    showSettings(loaded);
    await loadRounds(toForm(loaded).seasonCode);
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : 'Could not load the settings.';
  }
}
onMounted(load);

const seasonOptions = computed(() => [...new Set([...season.seasons, form.value?.seasonCode ?? season.current])].sort().reverse());
async function seasonChanged() {
  if (!form.value) return;
  form.value.currentRoundId = '';
  form.value.currentTurnId = '';
  rounds.value = [];
  try {
    await loadRounds(form.value.seasonCode);
  } catch {
    toast.show('Could not load the Rounds of that season.', 'error');
  }
}

const turnsOfRound = computed(() => rounds.value.find((r) => String(r.id) === form.value?.currentRoundId)?.turns ?? []);
function roundChanged() {
  if (form.value && !turnsOfRound.value.some((t) => String(t.id) === form.value!.currentTurnId)) form.value.currentTurnId = '';
}

const save = useSubmit();
async function submit() {
  if (!form.value) return;
  const body = changedFields(form.value);
  if (Object.keys(body).length === 0) {
    toast.show('Nothing changed.');
    return;
  }
  const result = await save.run(() => api<GameSettings>('/api/game-settings', { method: 'PATCH', body }));
  if (!result.ok) return;
  showSettings(result.value);
  toast.show('Game settings saved.');
}

// The status changes by itself (lock, Check results, completion). Changing it here is an override for fixing a
// mistake, and a big step (it opens or closes trades for every user): confirm first.
const nextStatus = ref<GameStatus | null>(null);
const confirmOpen = ref(false);
const statusChange = useSubmit();
function askStatus(status: GameStatus) {
  nextStatus.value = status;
  statusChange.reset();
  confirmOpen.value = true;
}
async function confirmStatus() {
  const status = nextStatus.value;
  if (!status) return;
  const result = await statusChange.run(() =>
    api<GameSettings>('/api/game-settings', {
      method: 'PATCH',
      body: { status, ...(settings.value?.exists ? {} : { seasonCode: form.value?.seasonCode ?? season.current }) },
    }),
  );
  if (!result.ok) return;
  confirmOpen.value = false;
  refreshUntouched(result.value);
  toast.show(`Status changed to ${GAME_STATUS_LABEL[status]}.`);
}

const STATUS_HELP: Record<GameStatus, string> = {
  TRADES_OPEN: 'Users can buy and sell players, make substitutions and change captain and formation.',
  GAME_LOCKED: 'Games are on: no team changes of any kind. Set by itself at each Turn\'s lock time; live scores are fetched.',
  CHECK_LIVE_SCORES: 'Every game of the Turn is final: check the final stats on Turn control, then complete the Turn. Still no team changes.',
  SUBS_OPEN: 'Between Turns of a Round: substitutions, captain and formation only, no trades.',
};
</script>

<template>
  <h1 class="sr-only">Game settings</h1>
  <p v-if="loadError" class="card p-4 text-sm text-rose-800" role="alert">{{ loadError }}</p>
  <template v-else-if="settings && form">
    <SimulationNote :simulation="settings.simulation">The game season, Round, Turn and status move with it, so they can't be changed here until it has ended. The other settings can.</SimulationNote>
    <p v-if="!settings.exists" class="card border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      No settings saved yet: these are the defaults. Saving creates them for the season chosen below ({{ form.seasonCode }}).
    </p>

    <section class="card p-5" aria-labelledby="status-title">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 id="status-title" class="font-semibold text-slate-900">Game status</h2>
          <p class="mt-1 text-sm text-slate-600">Changes by itself: Live games at each Turn's lock time, Check results when every game is final, then Substitutions or Trades open after you complete the Turn (Turn control page). Set it here only to fix a mistake.</p>
        </div>
        <div class="text-right">
          <ToneBadge :tone="GAME_STATUS_TONE[settings.status]" :label="GAME_STATUS_LABEL[settings.status]" />
          <p v-if="settings.statusChangedAt" class="mt-1 text-xs text-slate-600">since {{ formatDateTime(settings.statusChangedAt) }}</p>
        </div>
      </div>
      <fieldset class="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <legend class="sr-only">Change the status</legend>
        <div v-for="status in STATUSES" :key="status" class="rounded-lg border p-4" :class="status === settings.status ? 'border-brand-600 bg-brand-50' : 'border-slate-200'">
          <p class="font-medium text-slate-900">{{ GAME_STATUS_LABEL[status] }}</p>
          <p class="mt-1 text-xs text-slate-600">{{ STATUS_HELP[status] }}</p>
          <button v-if="status !== settings.status" type="button" class="btn-secondary mt-3 h-9" :disabled="simulated" @click="askStatus(status)">Set {{ GAME_STATUS_LABEL[status].toLowerCase() }}</button>
          <p v-else class="mt-3 text-xs font-semibold text-brand-700">Current status</p>
        </div>
      </fieldset>
    </section>

    <form class="card space-y-6 p-5" novalidate aria-labelledby="settings-title" @submit.prevent="submit">
      <div>
        <h2 id="settings-title" class="font-semibold text-slate-900">Rules and settings</h2>
        <p class="mt-1 text-sm text-slate-600">Season {{ settings.seasonCode }}<template v-if="settings.updatedAt"> · saved {{ formatDateTime(settings.updatedAt) }}</template></p>
      </div>
      <FormMessage :message="save.message.value" />

      <fieldset class="grid gap-4 sm:grid-cols-2">
        <legend class="mb-2 text-sm font-semibold text-slate-900">Season, current Round and Turn</legend>
        <FormField label="Game season" :error="save.errors.value['seasonCode']" hint="Changing it clears the current Round and Turn." class="sm:col-span-2">
          <template #default="{ id, invalid, describedBy }">
            <select :id="id" v-model="form.seasonCode" class="field sm:max-w-xs" :disabled="simulated" :aria-invalid="invalid || undefined" :aria-describedby="describedBy" @change="seasonChanged">
              <option v-for="code in seasonOptions" :key="code" :value="code">{{ code }}</option>
            </select>
          </template>
        </FormField>
        <FormField label="Current Round" :error="save.errors.value['currentRoundId']" :hint="rounds.length ? undefined : 'Build Rounds and Turns first (Rounds and turns page).'">
          <template #default="{ id, invalid, describedBy }">
            <select :id="id" v-model="form.currentRoundId" class="field" :disabled="simulated" :aria-invalid="invalid || undefined" :aria-describedby="describedBy" @change="roundChanged">
              <option value="">None</option>
              <option v-for="r in rounds" :key="r.id" :value="String(r.id)">{{ r.name }} ({{ r.phase }})</option>
            </select>
          </template>
        </FormField>
        <FormField label="Current Turn" :error="save.errors.value['currentTurnId']">
          <template #default="{ id, invalid, describedBy }">
            <select :id="id" v-model="form.currentTurnId" class="field" :disabled="simulated || !turnsOfRound.length" :aria-invalid="invalid || undefined" :aria-describedby="describedBy">
              <option value="">None</option>
              <option v-for="t in turnsOfRound" :key="t.id" :value="String(t.id)">T{{ t.number }} · lock {{ formatTipOff(t.lockAt) }}</option>
            </select>
          </template>
        </FormField>
      </fieldset>

      <fieldset class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <legend class="mb-2 text-sm font-semibold text-slate-900">Squad rules</legend>
        <FormField v-model="form.budget" label="Budget (credits)" inputmode="decimal" :error="save.errors.value['budget']" required />
        <FormField v-model="form.lateJoinPerRound" label="Late join: extra credits per Round played" inputmode="decimal" :error="save.errors.value['lateJoinPerRound']" required />
        <FormField v-model="form.maxPerClub" label="Max players from one real team" type="number" hint="The head coach doesn't count." :error="save.errors.value['maxPerClub']" required />
        <FormField v-model="form.tradesPerRound" label="Trades per Round" type="number" hint="New players bought (the coach counts); sales are free. New teams and unlimited Rounds ignore it." :error="save.errors.value['tradesPerRound']" required />
      </fieldset>

      <fieldset class="grid gap-4 sm:grid-cols-2">
        <legend class="mb-2 text-sm font-semibold text-slate-900">Sponsor slot</legend>
        <FormField v-model="form.sponsorText" label="Sponsor text" :error="save.errors.value['sponsorText']" />
        <FormField v-model="form.sponsorUrl" label="Sponsor link" type="url" placeholder="https://" :error="save.errors.value['sponsorUrl']" />
      </fieldset>

      <fieldset class="grid gap-4 sm:grid-cols-2">
        <legend class="mb-2 text-sm font-semibold text-slate-900">Injury scraper</legend>
        <label class="flex items-center gap-2 self-end text-sm text-slate-700">
          <input v-model="form.injuryScraperEnabled" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> Enabled (runs only while trades or substitutions are open)
        </label>
        <FormField v-model="form.injuryScraperMinutes" label="Interval (minutes)" type="number" :error="save.errors.value['injuryScraperMinutes']" required />
      </fieldset>

      <fieldset class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <legend class="mb-2 text-sm font-semibold text-slate-900">Live scores</legend>
        <label class="flex items-center gap-2 self-end text-sm text-slate-700 lg:col-span-3">
          <input v-model="form.liveEnabled" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> Fetch the current Turn's games while they are on (Live games and Check results only)
        </label>
        <FormField v-model="form.livePollMinutes" label="Fetch every (minutes)" type="number" hint="1–60. Two small requests per game in play." :error="save.errors.value['livePollMinutes']" required />
        <FormField v-model="form.liveGraceMinutes" label="Grace period (minutes)" type="number" hint="0–240. How long a final game keeps being fetched before its final stats are written." :error="save.errors.value['liveGraceMinutes']" required />
        <div class="text-sm text-slate-700">
          <p>Last fetch: {{ settings.lastLivePollAt ? formatDateTime(settings.lastLivePollAt) : 'never' }}</p>
          <p v-if="settings.liveError" class="mt-1 text-rose-800">Last error: {{ settings.liveError }}</p>
        </div>
      </fieldset>

      <div class="flex justify-end">
        <button type="submit" class="btn-primary" :disabled="save.saving.value">Save settings</button>
      </div>
    </form>

    <ConfirmDialog
      v-model:open="confirmOpen"
      :title="`Set the status to ${nextStatus ? GAME_STATUS_LABEL[nextStatus] : ''}?`"
      :message="nextStatus ? STATUS_HELP[nextStatus] + ' This applies to every user at once.' : ''"
      :confirm-label="'Change status'"
      :busy="statusChange.saving.value"
      :error="statusChange.message.value"
      @confirm="confirmStatus"
    />
  </template>
  <p v-else class="text-sm text-slate-600">Loading…</p>
</template>
