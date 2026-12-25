<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';
import { api } from '@/api/client';
import type { Roster } from '@/api/types';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import FormField from '@/components/FormField.vue';
import FormMessage from '@/components/FormMessage.vue';
import LoadState from '@/components/LoadState.vue';
import LockBadge from '@/components/LockBadge.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import PaginationBar from '@/components/PaginationBar.vue';
import SimulationNote from '@/components/SimulationNote.vue';
import { useDebounced } from '@/composables/useDebounced';
import { useList } from '@/composables/useList';
import { useSubmit } from '@/composables/useSubmit';
import { useClubTag, useTeams } from '@/composables/useTeams';
import { formatDate, seasonLabel, toDateInput } from '@/lib/format';
import { useSeasonStore } from '@/stores/season';
import { useToastStore } from '@/stores/toast';

const route = useRoute();
const season = useSeasonStore();
const toast = useToastStore();
const teams = useTeams();
const clubTag = useClubTag();

const search = ref(typeof route.query['search'] === 'string' ? route.query['search'] : '');
const team = ref('');
const type = ref('');
const active = ref('');
const locked = ref('');
const debouncedSearch = useDebounced(search);
const { data, loading, error, page, reload } = useList<Roster>('/api/rosters', () => ({
  season: season.current,
  search: debouncedSearch.value,
  team: team.value,
  type: type.value,
  active: active.value,
  locked: locked.value,
}));

/** During a season simulation the page only shows: the server refuses changes too. */
const viewOnly = computed(() => Boolean(data.value?.simulation));

const editing = ref<Roster | null>(null);
const formOpen = ref(false);
const emptyForm = () => ({
  teamCode: '',
  playerCode: '',
  type: 'J' as 'J' | 'E',
  active: true,
  dorsal: '',
  position: '',
  startDate: '',
  endDate: '',
  lastTeam: '',
});
const form = ref(emptyForm());
const save = useSubmit();

function openForm(row: Roster | null) {
  editing.value = row;
  form.value = row
    ? {
        teamCode: row.teamCode,
        playerCode: row.playerCode,
        type: row.type,
        active: row.active,
        dorsal: row.dorsal ?? '',
        position: row.position == null ? '' : String(row.position),
        startDate: toDateInput(row.startDate),
        endDate: toDateInput(row.endDate),
        lastTeam: row.lastTeam ?? '',
      }
    : emptyForm();
  save.reset();
  formOpen.value = true;
}

async function submit() {
  const row = editing.value;
  const { teamCode, playerCode, startDate, endDate, ...rest } = form.value;
  const fields = { ...rest, startDate, endDate };
  // The form shows dates only: send a date on edit only when it changed, so its time of day is kept.
  const patch = row
    ? {
        ...rest,
        ...(startDate !== toDateInput(row.startDate) && { startDate }),
        ...(endDate !== toDateInput(row.endDate) && { endDate }),
      }
    : undefined;
  const result = await save.run(() =>
    row
      ? api<Roster>(`/api/rosters/${row.externalId}`, { method: 'PATCH', body: patch })
      : api<Roster>('/api/rosters', { method: 'POST', body: { ...fields, teamCode, playerCode, seasonCode: season.current } }),
  );
  if (!result.ok) return;
  formOpen.value = false;
  toast.show(row ? 'Roster stint saved and locked.' : 'Roster stint added.');
  void reload();
}

async function unlock(row: Roster) {
  try {
    await api(`/api/rosters/${row.externalId}/unlock`, { method: 'POST' });
    toast.show('Stint unlocked: the next sync updates it.');
    void reload();
  } catch (err) {
    toast.show(err instanceof Error ? err.message : 'Could not unlock.', 'error');
  }
}

const deleting = ref<Roster | null>(null);
const confirmOpen = ref(false);
const remove = useSubmit();
function askDelete(row: Roster) {
  deleting.value = row;
  remove.reset();
  confirmOpen.value = true;
}
async function confirmDelete() {
  const row = deleting.value;
  if (!row) return;
  const result = await remove.run(() => api(`/api/rosters/${row.externalId}`, { method: 'DELETE' }));
  if (!result.ok) return;
  confirmOpen.value = false;
  toast.show('Roster stint deleted.');
  void reload();
}
</script>

<template>
  <h1 class="sr-only">Rosters</h1>
  <SimulationNote :simulation="data?.simulation">These are the squads of that Round. Rosters can be changed again once the simulation has ended.</SimulationNote>
  <section class="card min-w-0">
    <div class="grid gap-3 border-b border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
      <div class="sm:col-span-2">
        <label for="roster-search" class="mb-1.5 block text-sm font-medium text-slate-700">Search</label>
        <input id="roster-search" v-model="search" type="search" class="field" placeholder="Player name or code" />
      </div>
      <div>
        <label for="roster-team" class="mb-1.5 block text-sm font-medium text-slate-700">Team</label>
        <select id="roster-team" v-model="team" class="field">
          <option value="">All teams</option>
          <option v-for="t in teams" :key="t.code" :value="t.code">{{ t.name }}</option>
        </select>
      </div>
      <div>
        <label for="roster-type" class="mb-1.5 block text-sm font-medium text-slate-700">Role</label>
        <select id="roster-type" v-model="type" class="field">
          <option value="">All</option>
          <option value="J">Players</option>
          <option value="E">Head coaches</option>
        </select>
      </div>
      <div>
        <label for="roster-active" class="mb-1.5 block text-sm font-medium text-slate-700">Active</label>
        <select id="roster-active" v-model="active" class="field">
          <option value="">All</option>
          <option value="true">Active</option>
          <option value="false">Left the team</option>
        </select>
      </div>
      <div>
        <label for="roster-locked" class="mb-1.5 block text-sm font-medium text-slate-700">Status</label>
        <select id="roster-locked" v-model="locked" class="field">
          <option value="">All</option>
          <option value="true">Locked</option>
          <option value="false">Synced</option>
        </select>
      </div>
      <div v-if="!viewOnly" class="flex justify-end sm:col-span-2 lg:col-span-6">
        <button type="button" class="btn-primary" @click="openForm(null)"><i class="fa-solid fa-plus" aria-hidden="true"></i>Add stint</button>
      </div>
    </div>
    <div class="relative overflow-x-auto">
      <table class="w-full text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">Player</th>
            <th scope="col" class="th">Team</th>
            <th scope="col" class="th hidden sm:table-cell">#</th>
            <th scope="col" class="th hidden md:table-cell">Role</th>
            <th scope="col" class="th hidden lg:table-cell">From</th>
            <th scope="col" class="th hidden lg:table-cell">Until</th>
            <th scope="col" class="th">Status</th>
            <th scope="col" class="th"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody class="num divide-y divide-slate-100">
          <tr v-for="row in data?.items" :key="row.externalId" class="hover:bg-slate-50">
            <td class="td">
              <RouterLink :to="`/players/${encodeURIComponent(row.playerCode)}`" class="font-medium text-slate-900 hover:text-brand-700">{{ row.player?.name ?? row.playerCode }}</RouterLink>
              <span v-if="!row.active" class="ml-1 text-xs text-slate-500">(left)</span>
            </td>
            <td class="td">{{ clubTag(row.teamCode) }}</td>
            <td class="td hidden sm:table-cell">{{ row.dorsal ?? '—' }}</td>
            <td class="td hidden md:table-cell">{{ row.positionName ?? row.typeName ?? row.type }}</td>
            <td class="td hidden whitespace-nowrap lg:table-cell">{{ formatDate(row.startDate) }}</td>
            <td class="td hidden whitespace-nowrap lg:table-cell">{{ formatDate(row.endDate) }}</td>
            <td class="td"><LockBadge :locked="row.locked" /></td>
            <td class="td whitespace-nowrap text-right">
              <template v-if="!viewOnly">
                <button type="button" class="icon-btn" :aria-label="`Edit stint of ${row.player?.name ?? row.playerCode}`" @click="openForm(row)"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>
                <button v-if="row.locked" type="button" class="icon-btn" :aria-label="`Unlock stint of ${row.player?.name ?? row.playerCode}`" title="Unlock: let the sync update it" @click="unlock(row)"><i class="fa-solid fa-lock-open" aria-hidden="true"></i></button>
                <button type="button" class="icon-btn hover:text-rose-700" :aria-label="`Delete stint of ${row.player?.name ?? row.playerCode}`" @click="askDelete(row)"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      <LoadState :loading="loading" :error="error" :empty="!data?.items.length" empty-text="No roster stints match these filters." />
    </div>
    <PaginationBar v-if="data" v-model="page" :pages="data.pages" :total="data.total" label="stints" />
  </section>

  <ModalDialog
    v-model:open="formOpen"
    size="lg"
    :title="editing ? `Edit stint · ${editing.player?.name ?? editing.playerCode}` : `Add stint · ${seasonLabel(season.current)}`"
    :description="editing ? 'Saving locks this stint so the sync keeps your values.' : 'Stints added here are locked; the sync never overwrites them.'"
    @submit="submit"
  >
    <FormMessage :message="save.message.value" />
    <div class="grid gap-4 sm:grid-cols-2">
      <template v-if="!editing">
        <FormField label="Team" :error="save.errors.value['teamCode']" required>
          <template #default="{ id, invalid, describedBy }">
            <select :id="id" v-model="form.teamCode" class="field" :aria-invalid="invalid || undefined" :aria-describedby="describedBy">
              <option value="" disabled>Choose a team</option>
              <option v-for="t in teams" :key="t.code" :value="t.code">{{ t.name }}</option>
            </select>
          </template>
        </FormField>
        <FormField v-model="form.playerCode" label="Person code" hint="The player must exist on the Players page." :error="save.errors.value['playerCode']" required />
      </template>
      <FormField label="Role" :error="save.errors.value['type']">
        <template #default="{ id }">
          <select :id="id" v-model="form.type" class="field">
            <option value="J">Player</option>
            <option value="E">Head coach</option>
          </select>
        </template>
      </FormField>
      <FormField label="Position" :error="save.errors.value['position']">
        <template #default="{ id }">
          <select :id="id" v-model="form.position" class="field">
            <option value="">—</option>
            <option value="1">Guard</option>
            <option value="2">Forward</option>
            <option value="3">Center</option>
          </select>
        </template>
      </FormField>
      <FormField v-model="form.dorsal" label="Jersey #" :error="save.errors.value['dorsal']" />
      <FormField v-model="form.lastTeam" label="Previous team" :error="save.errors.value['lastTeam']" />
      <FormField v-model="form.startDate" label="From" type="date" :error="save.errors.value['startDate']" />
      <FormField v-model="form.endDate" label="Until" type="date" :error="save.errors.value['endDate']" />
    </div>
    <label class="flex items-center gap-2 text-sm text-slate-700"><input v-model="form.active" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> Active (still with the team)</label>
    <template #actions>
      <button type="submit" class="btn-primary" :disabled="save.saving.value">Save stint</button>
    </template>
  </ModalDialog>

  <ConfirmDialog
    v-model:open="confirmOpen"
    title="Delete this roster stint?"
    message="A stint that is still in the API comes back on the next sync."
    :busy="remove.saving.value"
    :error="remove.message.value"
    @confirm="confirmDelete"
  />
</template>
