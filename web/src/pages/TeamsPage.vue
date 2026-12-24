<script setup lang="ts">
import { ref } from 'vue';
import { api } from '@/api/client';
import type { Team } from '@/api/types';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import FormField from '@/components/FormField.vue';
import FormMessage from '@/components/FormMessage.vue';
import LoadState from '@/components/LoadState.vue';
import LockBadge from '@/components/LockBadge.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import PaginationBar from '@/components/PaginationBar.vue';
import { useDebounced } from '@/composables/useDebounced';
import { useList } from '@/composables/useList';
import { useSubmit } from '@/composables/useSubmit';
import { textForm } from '@/lib/forms';
import { useTeamsStore } from '@/stores/teams';
import { useToastStore } from '@/stores/toast';

const toast = useToastStore();
const clubs = useTeamsStore();
const search = ref('');
const locked = ref('');
const debouncedSearch = useDebounced(search);
const { data, loading, error, page, reload } = useList<Team>('/api/teams', () => ({ search: debouncedSearch.value, locked: locked.value }));

const FIELDS = [
  ['name', 'Name'],
  ['abbreviatedName', 'Short name'],
  ['editorialName', 'Editorial name'],
  ['tvCode', 'TV code'],
  ['countryCode', 'Country code'],
  ['countryName', 'Country'],
  ['city', 'City'],
  ['venueCode', 'Venue code'],
  ['address', 'Address'],
  ['president', 'President'],
  ['phone', 'Phone'],
  ['twitterAccount', 'Twitter / X account'],
  ['website', 'Website'],
  ['ticketsUrl', 'Tickets URL'],
  ['crestUrl', 'Crest image URL'],
] as const;
type FieldKey = (typeof FIELDS)[number][0];
const KEYS = FIELDS.map(([key]) => key);

const editing = ref<Team | null>(null);
const formOpen = ref(false);
const code = ref('');
const form = ref<Record<FieldKey, string>>(textForm(null, KEYS));
const save = useSubmit();

function openForm(team: Team | null) {
  editing.value = team;
  code.value = '';
  form.value = textForm(team, KEYS);
  save.reset();
  formOpen.value = true;
}

/** Reloads this list and the shared one the other pages take their club names and abbreviations from. */
function refresh() {
  void reload();
  void clubs.reload();
}

async function submit() {
  const team = editing.value;
  const result = await save.run(() =>
    team
      ? api<Team>(`/api/teams/${encodeURIComponent(team.code)}`, { method: 'PATCH', body: form.value })
      : api<Team>('/api/teams', { method: 'POST', body: { ...form.value, code: code.value } }),
  );
  if (!result.ok) return;
  formOpen.value = false;
  toast.show(team ? `${result.value.name} saved and locked.` : `${result.value.name} added.`);
  refresh();
}

async function unlock(team: Team) {
  try {
    await api(`/api/teams/${encodeURIComponent(team.code)}/unlock`, { method: 'POST' });
    toast.show(`${team.name} unlocked: the next sync updates it.`);
    refresh();
  } catch (err) {
    toast.show(err instanceof Error ? err.message : 'Could not unlock.', 'error');
  }
}

const deleting = ref<Team | null>(null);
const confirmOpen = ref(false);
const remove = useSubmit();
function askDelete(team: Team) {
  deleting.value = team;
  remove.reset();
  confirmOpen.value = true;
}
async function confirmDelete() {
  const team = deleting.value;
  if (!team) return;
  const result = await remove.run(() => api(`/api/teams/${encodeURIComponent(team.code)}`, { method: 'DELETE' }));
  if (!result.ok) return;
  confirmOpen.value = false;
  toast.show(`${team.name} deleted.`);
  refresh();
}
</script>

<template>
  <h1 class="sr-only">Teams</h1>
  <section class="card min-w-0">
    <div class="flex flex-wrap items-end gap-3 border-b border-slate-200 p-4">
      <div class="min-w-48 flex-1">
        <label for="team-search" class="mb-1.5 block text-sm font-medium text-slate-700">Search</label>
        <input id="team-search" v-model="search" type="search" class="field" placeholder="Name or code" />
      </div>
      <div>
        <label for="team-locked" class="mb-1.5 block text-sm font-medium text-slate-700">Status</label>
        <select id="team-locked" v-model="locked" class="field">
          <option value="">All</option>
          <option value="true">Locked</option>
          <option value="false">Synced</option>
        </select>
      </div>
      <button type="button" class="btn-primary" @click="openForm(null)"><i class="fa-solid fa-plus" aria-hidden="true"></i>Add team</button>
    </div>
    <div class="relative overflow-x-auto">
      <table class="w-full text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">TV code</th>
            <th scope="col" class="th">Name</th>
            <th scope="col" class="th hidden md:table-cell">City</th>
            <th scope="col" class="th hidden md:table-cell">Country</th>
            <th scope="col" class="th">Status</th>
            <th scope="col" class="th"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="team in data?.items" :key="team.code" class="hover:bg-slate-50">
            <td class="td font-mono text-xs">{{ team.tvCode || team.code }}</td>
            <td class="td font-medium text-slate-900">{{ team.name }}</td>
            <td class="td hidden md:table-cell">{{ team.city ?? '—' }}</td>
            <td class="td hidden md:table-cell">{{ team.countryName ?? '—' }}</td>
            <td class="td"><LockBadge :locked="team.locked" /></td>
            <td class="td whitespace-nowrap text-right">
              <button type="button" class="icon-btn" :aria-label="`Edit ${team.name}`" @click="openForm(team)"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>
              <button v-if="team.locked" type="button" class="icon-btn" :aria-label="`Unlock ${team.name}`" title="Unlock: let the sync update it" @click="unlock(team)"><i class="fa-solid fa-lock-open" aria-hidden="true"></i></button>
              <button type="button" class="icon-btn hover:text-rose-700" :aria-label="`Delete ${team.name}`" @click="askDelete(team)"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
            </td>
          </tr>
        </tbody>
      </table>
      <LoadState :loading="loading" :error="error" :empty="!data?.items.length" empty-text="No teams found." />
    </div>
    <PaginationBar v-if="data" v-model="page" :pages="data.pages" :total="data.total" label="teams" />
  </section>

  <ModalDialog
    v-model:open="formOpen"
    size="lg"
    :title="editing ? `Edit team · ${editing.tvCode || editing.code}` : 'Add team'"
    :description="editing ? 'Saving locks this team so the sync keeps your values.' : 'Teams added here are locked; the sync never overwrites them.'"
    @submit="submit"
  >
    <FormMessage :message="save.message.value" />
    <div class="grid gap-4 sm:grid-cols-2">
      <FormField v-if="!editing" v-model="code" label="Code" hint="2–10 letters or digits, e.g. OLY" :error="save.errors.value['code']" required />
      <FormField
        v-for="[key, label] in FIELDS"
        :key="key"
        v-model="form[key]"
        :label="label"
        :type="key === 'website' || key === 'ticketsUrl' || key === 'crestUrl' ? 'url' : 'text'"
        :required="key === 'name'"
        :error="save.errors.value[key]"
      />
    </div>
    <template #actions>
      <button type="submit" class="btn-primary" :disabled="save.saving.value">Save team</button>
    </template>
  </ModalDialog>

  <ConfirmDialog
    v-model:open="confirmOpen"
    :title="`Delete ${deleting?.name ?? 'team'}?`"
    message="Teams that still have rosters, games or stat lines can't be deleted. The next sync recreates a team that is still in the API."
    :busy="remove.saving.value"
    :error="remove.message.value"
    @confirm="confirmDelete"
  />
</template>
