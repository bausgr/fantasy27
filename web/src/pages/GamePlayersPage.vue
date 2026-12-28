<script setup lang="ts">
import { computed, ref } from 'vue';
import { api } from '@/api/client';
import type { GamePlayer, Job } from '@/api/types';
import AvailabilityBar from '@/components/AvailabilityBar.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import CsvImportDialog from '@/components/CsvImportDialog.vue';
import FormField from '@/components/FormField.vue';
import FormMessage from '@/components/FormMessage.vue';
import JobProgress from '@/components/JobProgress.vue';
import LoadState from '@/components/LoadState.vue';
import LockBadge from '@/components/LockBadge.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import PaginationBar from '@/components/PaginationBar.vue';
import PopularityRefresh from '@/components/PopularityRefresh.vue';
import SimulationNote from '@/components/SimulationNote.vue';
import ToneBadge from '@/components/ToneBadge.vue';
import { useDebounced } from '@/composables/useDebounced';
import { useList } from '@/composables/useList';
import { useSubmit } from '@/composables/useSubmit';
import { useClubTag, useTeams } from '@/composables/useTeams';
import { seasonLabel } from '@/lib/format';
import { AVAILABILITY, credits, POSITIONS } from '@/lib/game';
import { useSeasonStore } from '@/stores/season';
import { useToastStore } from '@/stores/toast';

const toast = useToastStore();
const season = useSeasonStore();
const teams = useTeams();
const clubTag = useClubTag();

const search = ref('');
const team = ref('');
const position = ref('');
const availability = ref('');
const active = ref('true');
const sort = ref('name');
const debouncedSearch = useDebounced(search);
const { data, loading, error, page, reload } = useList<GamePlayer>('/api/game-players', () => ({
  season: season.current,
  search: debouncedSearch.value,
  team: team.value,
  position: position.value,
  availability: availability.value,
  active: active.value,
  sort: sort.value,
}));

// Build job
const build = useSubmit();
const jobId = ref<number | null>(null);
const missing = ref<{ playerCode: string; name: string; teamCode: string }[]>([]);
async function startBuild() {
  missing.value = [];
  const result = await build.run(() => api<Job>('/api/game-players/build', { method: 'POST', body: { season: season.current } }));
  if (result.ok) jobId.value = result.value.id;
  else toast.show(build.message.value ?? 'Could not start the build.', 'error');
}
function buildFinished(job: Job) {
  if (job.status === 'SUCCEEDED') {
    missing.value = (job.result?.['missingPosition'] as typeof missing.value | undefined) ?? [];
    toast.show('Game players built.');
  } else toast.show('The build failed. See the job for details.', 'error');
  void reload();
}

// Import initial values
const importOpen = ref(false);
function imported(count: number) {
  toast.show(`${count} values saved.`);
  void reload();
}

// Add / edit
type Form = { playerCode: string; teamCode: string; position: string; initialValue: string; price: string; availabilityStatus: string; active: boolean };
const editing = ref<GamePlayer | null>(null);
const formOpen = ref(false);
const form = ref<Form>(emptyForm());
/** The values as shown: a save sends only the changed ones, so a page left open can't undo the rest. */
let shownForm: Partial<Form> = {};
const save = useSubmit();
function emptyForm(): Form {
  return { playerCode: '', teamCode: '', position: 'G', initialValue: '', price: '', availabilityStatus: 'READY', active: true };
}
function openForm(player: GamePlayer | null) {
  editing.value = player;
  form.value = player
    ? {
        playerCode: player.playerCode,
        teamCode: player.teamCode,
        position: player.position,
        initialValue: player.initialValue == null ? '' : player.initialValue.toFixed(1),
        price: player.price == null ? '' : player.price.toFixed(1),
        availabilityStatus: player.availabilityStatus,
        active: player.active,
      }
    : emptyForm();
  shownForm = { ...form.value };
  save.reset();
  formOpen.value = true;
}
async function submit() {
  const player = editing.value;
  const { playerCode, ...fields } = form.value;
  const changed = Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== shownForm[key as keyof Form]));
  const result = await save.run(() =>
    player
      ? api<GamePlayer>(`/api/game-players/${player.id}`, { method: 'PATCH', body: changed })
      : api<GamePlayer>('/api/game-players', { method: 'POST', body: { ...fields, playerCode, seasonCode: season.current } }),
  );
  if (!result.ok) return;
  formOpen.value = false;
  toast.show(player ? `${result.value.name} saved and locked.` : `${result.value.name} added.`);
  void reload();
}

async function unlock(player: GamePlayer) {
  try {
    await api(`/api/game-players/${player.id}/unlock`, { method: 'POST' });
    toast.show(`${player.name} unlocked: the next build may update the team and position.`);
    void reload();
  } catch (err) {
    toast.show(err instanceof Error ? err.message : 'Could not unlock.', 'error');
  }
}

const deleting = ref<GamePlayer | null>(null);
const confirmOpen = ref(false);
const remove = useSubmit();
function askDelete(player: GamePlayer) {
  deleting.value = player;
  remove.reset();
  confirmOpen.value = true;
}
async function confirmDelete() {
  const player = deleting.value;
  if (!player) return;
  const result = await remove.run(() => api(`/api/game-players/${player.id}`, { method: 'DELETE' }));
  if (!result.ok) return;
  confirmOpen.value = false;
  toast.show(`${player.name} deleted.`);
  void reload();
}

const positionLabel = computed(() => Object.fromEntries(POSITIONS.map((p) => [p.value, p.label])));
</script>

<template>
  <h1 class="sr-only">Game players</h1>
  <SimulationNote :simulation="data?.simulation">
    The availability is today's, not that of the simulated Round. Prices can be entered as always; a club or “Active in the game” changed now goes back when the simulation ends.
  </SimulationNote>
  <section class="card space-y-4 p-5" aria-labelledby="gp-title">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h2 id="gp-title" class="font-semibold text-slate-900">Game players · {{ seasonLabel(season.current) }}</h2>
        <p class="mt-1 max-w-3xl text-sm text-slate-600">
          Built from the season's active roster stints (position 1/2/3 → G/F/C, head coaches → HC). Edited rows are locked: the build keeps their team and position.
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn-secondary" @click="importOpen = true"><i class="fa-solid fa-file-import" aria-hidden="true"></i>Import initial values</button>
        <button type="button" class="btn-primary" :disabled="build.saving.value || Boolean(data?.simulation)" @click="startBuild"><i class="fa-solid fa-hammer" aria-hidden="true"></i>Build game players</button>
      </div>
    </div>
    <PopularityRefresh />
    <JobProgress :job-id="jobId" label="Build game players" @finished="buildFinished" />
    <div v-if="missing.length" class="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200 ring-inset" role="status">
      <p class="font-medium">{{ missing.length }} players have no position in their roster stint and were not added. Fix the position on the Raw rosters page, then build again:</p>
      <ul class="mt-1 list-disc pl-5 text-xs">
        <li v-for="m in missing" :key="m.playerCode">{{ m.name }} ({{ m.playerCode }}, {{ clubTag(m.teamCode) }})</li>
      </ul>
    </div>
  </section>

  <section class="card min-w-0">
    <div class="grid gap-3 border-b border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
      <div class="sm:col-span-2">
        <label for="gp-search" class="mb-1.5 block text-sm font-medium text-slate-700">Search</label>
        <input id="gp-search" v-model="search" type="search" class="field" placeholder="Name or code" />
      </div>
      <div>
        <label for="gp-team" class="mb-1.5 block text-sm font-medium text-slate-700">Team</label>
        <select id="gp-team" v-model="team" class="field">
          <option value="">All teams</option>
          <option v-for="t in teams" :key="t.code" :value="t.code">{{ t.name }}</option>
        </select>
      </div>
      <div>
        <label for="gp-position" class="mb-1.5 block text-sm font-medium text-slate-700">Position</label>
        <select id="gp-position" v-model="position" class="field">
          <option value="">All</option>
          <option v-for="p in POSITIONS" :key="p.value" :value="p.value">{{ p.label }}</option>
        </select>
      </div>
      <div>
        <label for="gp-availability" class="mb-1.5 block text-sm font-medium text-slate-700">Availability</label>
        <select id="gp-availability" v-model="availability" class="field">
          <option value="">All</option>
          <option v-for="a in AVAILABILITY" :key="a.value" :value="a.value">{{ a.label }}</option>
        </select>
      </div>
      <div>
        <label for="gp-sort" class="mb-1.5 block text-sm font-medium text-slate-700">Sort by</label>
        <select id="gp-sort" v-model="sort" class="field">
          <option value="name">Name</option>
          <option value="team">Team</option>
          <option value="price_desc">Price, high to low</option>
          <option value="price_asc">Price, low to high</option>
          <option value="availability">Availability</option>
        </select>
      </div>
      <div>
        <label for="gp-active" class="mb-1.5 block text-sm font-medium text-slate-700">In the game</label>
        <select id="gp-active" v-model="active" class="field">
          <option value="true">Active</option>
          <option value="false">Inactive</option>
          <option value="">All</option>
        </select>
      </div>
      <div class="flex justify-end sm:col-span-2 lg:col-span-5">
        <button type="button" class="btn-primary" @click="openForm(null)"><i class="fa-solid fa-plus" aria-hidden="true"></i>Add game player</button>
      </div>
    </div>
    <div class="relative overflow-x-auto">
      <table class="num w-full text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">Player</th>
            <th scope="col" class="th">Team</th>
            <th scope="col" class="th">Pos</th>
            <th scope="col" class="th text-right">Price</th>
            <th scope="col" class="th hidden text-right md:table-cell">Initial</th>
            <th scope="col" class="th hidden sm:table-cell">Availability</th>
            <th scope="col" class="th hidden md:table-cell">Status</th>
            <th scope="col" class="th"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="player in data?.items" :key="player.id" class="hover:bg-slate-50">
            <td class="td">
              <RouterLink :to="`/players/${encodeURIComponent(player.playerCode)}`" class="font-medium text-slate-900 hover:text-brand-700">{{ player.name }}</RouterLink>
              <span class="block font-mono text-xs text-slate-500">{{ player.playerCode }}</span>
            </td>
            <td class="td">{{ clubTag(player.teamCode) }}</td>
            <td class="td"><abbr :title="positionLabel[player.position]">{{ player.position }}</abbr></td>
            <td class="td text-right font-semibold text-slate-900">{{ credits(player.price) }}</td>
            <td class="td hidden text-right md:table-cell">{{ credits(player.initialValue) }}</td>
            <td class="td hidden sm:table-cell">
              <AvailabilityBar :status="player.availabilityStatus" />
              <p v-if="player.availabilitySource === 'ADMIN' && !data?.simulation" class="mt-1 text-xs text-slate-600">
                <i class="fa-solid fa-hand" aria-hidden="true"></i> Set by hand
              </p>
            </td>
            <td class="td hidden whitespace-nowrap md:table-cell">
              <ToneBadge v-if="!player.active" tone="neutral" label="Inactive" class="mr-2" />
              <LockBadge :locked="player.locked" />
            </td>
            <td class="td whitespace-nowrap text-right">
              <button type="button" class="icon-btn" :aria-label="`Edit ${player.name}`" @click="openForm(player)"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>
              <button v-if="player.locked" type="button" class="icon-btn" :aria-label="`Unlock ${player.name}`" title="Unlock: let the build update it" @click="unlock(player)"><i class="fa-solid fa-lock-open" aria-hidden="true"></i></button>
              <button type="button" class="icon-btn hover:text-rose-700" :aria-label="`Delete ${player.name}`" @click="askDelete(player)"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
            </td>
          </tr>
        </tbody>
      </table>
      <LoadState :loading="loading" :error="error" :empty="!data?.items.length" empty-text="No game players match. Build them from the rosters first." />
    </div>
    <PaginationBar v-if="data" v-model="page" :pages="data.pages" :total="data.total" label="game players" />
  </section>

  <ModalDialog
    v-model:open="formOpen"
    size="lg"
    :title="editing ? `Edit ${editing.name}` : 'Add game player'"
    :description="editing ? 'Saving locks this player: the build keeps the team and position.' : `For season ${seasonLabel(season.current)}. Players added here are locked.`"
    @submit="submit"
  >
    <FormMessage :message="save.message.value" />
    <div class="grid gap-4 sm:grid-cols-2">
      <FormField v-if="!editing" v-model="form.playerCode" label="Player code" hint="As in the Players list, e.g. P003733" :error="save.errors.value['playerCode']" required />
      <FormField label="Team" :error="save.errors.value['teamCode']" required>
        <template #default="{ id, invalid, describedBy }">
          <select :id="id" v-model="form.teamCode" class="field" :aria-invalid="invalid || undefined" :aria-describedby="describedBy">
            <option value="" disabled>Choose</option>
            <option v-for="t in teams" :key="t.code" :value="t.code">{{ t.name }}</option>
          </select>
        </template>
      </FormField>
      <FormField label="Position" :error="save.errors.value['position']" required>
        <template #default="{ id, invalid, describedBy }">
          <select :id="id" v-model="form.position" class="field" :aria-invalid="invalid || undefined" :aria-describedby="describedBy">
            <option v-for="p in POSITIONS" :key="p.value" :value="p.value">{{ p.label }}</option>
          </select>
        </template>
      </FormField>
      <FormField v-model="form.price" label="Price (credits)" inputmode="decimal" hint="One decimal, e.g. 12.5" :error="save.errors.value['price']" />
      <FormField v-model="form.initialValue" label="Initial value (credits)" inputmode="decimal" :error="save.errors.value['initialValue']" />
      <FormField
        label="Availability"
        hint="A change here sticks: the injury report leaves the player alone until you hand him back on Injuries."
        :error="save.errors.value['availabilityStatus']"
        required
      >
        <template #default="{ id, invalid, describedBy }">
          <select :id="id" v-model="form.availabilityStatus" class="field" :aria-invalid="invalid || undefined" :aria-describedby="describedBy">
            <option v-for="a in AVAILABILITY" :key="a.value" :value="a.value">{{ a.label }}</option>
          </select>
        </template>
      </FormField>
    </div>
    <label class="flex items-center gap-2 text-sm text-slate-700">
      <input v-model="form.active" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> Active in the game
    </label>
    <template #actions>
      <button type="submit" class="btn-primary" :disabled="save.saving.value">Save player</button>
    </template>
  </ModalDialog>

  <CsvImportDialog v-model:open="importOpen" :season="season.current" @saved="imported" />

  <ConfirmDialog
    v-model:open="confirmOpen"
    :title="`Delete ${deleting?.name ?? 'player'}?`"
    message="The player leaves the game for this season. The next build adds the player back while there is an active roster stint; set the player inactive instead to keep them out."
    :busy="remove.saving.value"
    :error="remove.message.value"
    @confirm="confirmDelete"
  />
</template>
