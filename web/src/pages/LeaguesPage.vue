<script setup lang="ts">
import { ref } from 'vue';
import { api } from '@/api/client';
import type { LeagueRow } from '@/api/types';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import FormField from '@/components/FormField.vue';
import FormMessage from '@/components/FormMessage.vue';
import LoadState from '@/components/LoadState.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import PaginationBar from '@/components/PaginationBar.vue';
import ToneBadge from '@/components/ToneBadge.vue';
import { useDebounced } from '@/composables/useDebounced';
import { useList } from '@/composables/useList';
import { useSubmit } from '@/composables/useSubmit';
import { useToastStore } from '@/stores/toast';

const toast = useToastStore();
const search = ref('');
const visibility = ref<'' | LeagueRow['visibility']>('');
const sort = ref<'newest' | 'teams'>('newest');
const debouncedSearch = useDebounced(search);
const { data, loading, error, page, reload } = useList<LeagueRow>('/api/admin-leagues', () => ({
  search: debouncedSearch.value,
  visibility: visibility.value,
  sort: sort.value,
}));

const STATE = {
  OPEN: { tone: 'neutral', label: 'Not started' },
  STARTED: { tone: 'good', label: 'Started' },
  HIDDEN: { tone: 'warn', label: 'Hidden' },
} as const;
const count = (n: number) => n.toLocaleString('en');
const teams = (n: number) => `${count(n)} ${n === 1 ? 'team' : 'teams'}`;

const renaming = ref<LeagueRow | null>(null);
const renameOpen = ref(false);
const name = ref('');
const rename = useSubmit();
function askRename(league: LeagueRow) {
  renaming.value = league;
  name.value = league.name;
  rename.reset();
  renameOpen.value = true;
}
async function submitRename() {
  const league = renaming.value;
  if (!league || rename.saving.value) return;
  const result = await rename.run(() => api(`/api/admin-leagues/${league.id}`, { method: 'PATCH', body: { name: name.value } }));
  if (!result.ok) return;
  renameOpen.value = false;
  toast.show('League renamed.');
  void reload();
}

const hide = useSubmit();
async function toggleHidden(league: LeagueRow) {
  const hidden = league.state !== 'HIDDEN';
  const result = await hide.run(() => api(`/api/admin-leagues/${league.id}`, { method: 'PATCH', body: { hidden } }));
  if (result.ok) toast.show(hidden ? `${league.name} is hidden from the public list.` : `${league.name} is in the public list again.`);
  else toast.show(hide.message.value ?? 'Could not change the league.', 'error');
  void reload();
}

const deleting = ref<LeagueRow | null>(null);
const deleteOpen = ref(false);
const remove = useSubmit();
function askDelete(league: LeagueRow) {
  deleting.value = league;
  remove.reset();
  deleteOpen.value = true;
}
async function confirmDelete() {
  const league = deleting.value;
  if (!league || remove.saving.value) return;
  const result = await remove.run(() => api(`/api/admin-leagues/${league.id}`, { method: 'DELETE' }));
  if (!result.ok) return;
  deleteOpen.value = false;
  toast.show('League deleted.');
  void reload();
}
</script>

<template>
  <h1 class="sr-only">Leagues</h1>
  <section class="card min-w-0" aria-labelledby="lg-title">
    <div class="border-b border-slate-200 p-4">
      <h2 id="lg-title" class="font-semibold text-slate-900">Personal leagues</h2>
      <p class="mt-1 text-sm text-slate-600">The leagues players create, for the current season. A hidden league isn't in the public list; its teams still see it.</p>
    </div>
    <div class="flex flex-wrap items-end gap-3 border-b border-slate-200 p-4">
      <div class="min-w-48 flex-1">
        <label for="lg-search" class="mb-1.5 block text-sm font-medium text-slate-700">Search</label>
        <input id="lg-search" v-model="search" type="search" class="field" placeholder="League, owner or email" />
      </div>
      <div>
        <label for="lg-type" class="mb-1.5 block text-sm font-medium text-slate-700">Type</label>
        <select id="lg-type" v-model="visibility" class="field">
          <option value="">All</option>
          <option value="PUBLIC">Public</option>
          <option value="PRIVATE">Private</option>
        </select>
      </div>
      <div>
        <label for="lg-sort" class="mb-1.5 block text-sm font-medium text-slate-700">Order</label>
        <select id="lg-sort" v-model="sort" class="field">
          <option value="newest">Newest first</option>
          <option value="teams">Most teams</option>
        </select>
      </div>
    </div>
    <div class="relative overflow-x-auto">
      <table class="w-full text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">League</th>
            <th scope="col" class="th hidden md:table-cell">Owner</th>
            <th scope="col" class="th">Type</th>
            <th scope="col" class="th text-right">Teams</th>
            <th scope="col" class="th hidden sm:table-cell">First Round</th>
            <th scope="col" class="th">Status</th>
            <th scope="col" class="th"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="row in data?.items" :key="row.id" class="hover:bg-slate-50">
            <td class="td font-medium text-slate-900">{{ row.name }}</td>
            <td class="td hidden md:table-cell">
              <template v-if="row.owner">
                <p class="text-slate-900">{{ row.owner.name }}</p>
                <p class="truncate text-xs text-slate-600">{{ row.owner.email }}</p>
              </template>
              <template v-else>—</template>
            </td>
            <td class="td">{{ row.visibility === 'PUBLIC' ? 'Public' : 'Private' }}</td>
            <td class="td num text-right">
              <p>{{ count(row.teams) }}</p>
              <p v-if="row.maxTeams !== null" class="text-xs whitespace-nowrap text-slate-600">of {{ count(row.maxTeams) }}</p>
            </td>
            <td class="td hidden sm:table-cell">{{ row.firstRound === null ? '—' : `Round ${row.firstRound}` }}</td>
            <td class="td"><ToneBadge :tone="STATE[row.state].tone" :label="STATE[row.state].label" /></td>
            <td class="td">
              <div class="flex justify-end gap-2">
                <button type="button" class="btn-secondary" :aria-label="`Rename ${row.name}`" @click="askRename(row)">Rename</button>
                <button
                  v-if="row.visibility === 'PUBLIC'"
                  type="button"
                  class="btn-secondary w-20"
                  :aria-label="`${row.state === 'HIDDEN' ? 'Show' : 'Hide'} ${row.name}`"
                  :disabled="hide.saving.value"
                  @click="toggleHidden(row)"
                >
                  {{ row.state === 'HIDDEN' ? 'Show' : 'Hide' }}
                </button>
                <span v-else class="w-20 shrink-0" aria-hidden="true"></span>
                <button type="button" class="btn-secondary text-rose-700" :aria-label="`Delete ${row.name}`" @click="askDelete(row)">Delete</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
      <LoadState :loading="loading" :error="error" :empty="!data?.items.length" empty-text="No leagues found." />
    </div>
    <PaginationBar v-if="data" v-model="page" :pages="data.pages" :total="data.total" label="leagues" />
  </section>

  <ModalDialog v-model:open="renameOpen" title="Rename league" @submit="submitRename">
    <FormMessage v-if="!rename.errors.value['name']" :message="rename.message.value" />
    <FormField v-model="name" label="Name" hint="Every team in the league sees the new name." :error="rename.errors.value['name']" required />
    <template #actions>
      <button type="submit" class="btn-primary" :disabled="rename.saving.value">Save</button>
    </template>
  </ModalDialog>

  <ConfirmDialog
    v-model:open="deleteOpen"
    :title="`Delete “${deleting?.name ?? ''}”?`"
    :message="`The league disappears for its ${teams(deleting?.teams ?? 0)}. The teams and their points stay. You can't bring it back.`"
    confirm-label="Delete league"
    :busy="remove.saving.value"
    :error="remove.message.value"
    @confirm="confirmDelete"
  />
</template>
