<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '@/api/client';
import type { EngineTurn, Job } from '@/api/types';
import FormField from '@/components/FormField.vue';
import JobProgress from '@/components/JobProgress.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import { useSubmit } from '@/composables/useSubmit';
import { useToastStore } from '@/stores/toast';

// TESTING ONLY: back to Round 1 (the server allows it in development and on a flagged Preview, never in Production).
// On Turn control until 2026-12-31 (Chris).
const toast = useToastStore();
const data = ref<EngineTurn | null>(null);
const loadError = ref<string | null>(null);

async function load() {
  try {
    data.value = await api<EngineTurn>('/api/engine/turn');
    loadError.value = null;
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : 'Could not load the game.';
  }
}
onMounted(load);

const jobId = ref<number | null>(null);
const running = ref(false);
function jobFinished(finished: Job) {
  running.value = false;
  if (finished.status === 'SUCCEEDED') toast.show(finished.message ?? 'The game is back on Round 1.');
  else toast.show('Reset the game to Round 1 failed. See the job for details.', 'error');
  void load();
}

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
  running.value = true;
  jobId.value = result.value.id;
}
</script>

<template>
  <h1 class="sr-only">Reset to Round 1</h1>
  <p v-if="loadError" class="card p-4 text-sm text-rose-800" role="alert">{{ loadError }}</p>
  <p v-else-if="!data" class="text-sm text-slate-600">Loading…</p>
  <p v-else-if="!data.resetAllowed" class="card p-4 text-sm text-slate-700">The reset is not available here.</p>
  <p v-else-if="data.simulation" class="card border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
    The game can't be reset during a simulation. End it first in <RouterLink to="/simulation" class="font-medium underline">Season simulation</RouterLink>.
  </p>
  <template v-else>
    <section class="card border-2 border-dashed border-rose-300 p-5" aria-labelledby="reset-title">
      <h2 id="reset-title" class="font-semibold text-rose-900"><i class="fa-solid fa-flask mr-2" aria-hidden="true"></i>Testing only: reset the game to Round 1</h2>
      <p class="mt-1 max-w-3xl text-sm text-slate-700">
        Deletes every score, rank, player statistic and live snapshot of this season, sets prices back to their initial values and the game
        back to Round 1, Turn 1, Trades open. Teams stay with no score, unless you delete them too. Round 1's lock time is in the past, so
        the engine locks it within 15 seconds. Never shown in Production.
      </p>
      <button type="button" class="btn-danger mt-4" :disabled="running" @click="askReset">
        <i class="fa-solid fa-rotate-left" aria-hidden="true"></i>Reset to Round 1
      </button>
      <div class="mt-4">
        <JobProgress :job-id="jobId" label="Reset the game to Round 1" @finished="jobFinished" />
      </div>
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
  </template>
</template>
