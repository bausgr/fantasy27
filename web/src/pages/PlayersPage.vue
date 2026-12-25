<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '@/api/client';
import type { Player, PlayerListItem } from '@/api/types';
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
import { useSeasonStore } from '@/stores/season';
import { useToastStore } from '@/stores/toast';

const season = useSeasonStore();
const router = useRouter();
const toast = useToastStore();
const teams = useTeams();
const clubTag = useClubTag();

const search = ref('');
const team = ref('');
const position = ref('');
const role = ref('');
const locked = ref('');
const debouncedSearch = useDebounced(search);
const { data, loading, error, page } = useList<PlayerListItem>('/api/players', () => ({
  season: season.current,
  search: debouncedSearch.value,
  team: team.value,
  position: position.value,
  role: role.value,
  locked: locked.value,
}));

const formOpen = ref(false);
const form = ref({ code: '', name: '', countryName: '' });
const save = useSubmit();
function openForm() {
  form.value = { code: '', name: '', countryName: '' };
  save.reset();
  formOpen.value = true;
}
async function submit() {
  const result = await save.run(() => api<Player>('/api/players', { method: 'POST', body: form.value }));
  if (!result.ok) return;
  formOpen.value = false;
  toast.show(`${result.value.name} added. Add a roster stint to put them on a team.`);
  await router.push(`/players/${encodeURIComponent(result.value.code)}`);
}
</script>

<template>
  <h1 class="sr-only">Players</h1>
  <SimulationNote :simulation="data?.simulation">Clubs, numbers and positions are those of that Round; players who joined later are not listed yet.</SimulationNote>
  <section class="card min-w-0">
    <div class="grid gap-3 border-b border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
      <div class="sm:col-span-2">
        <label for="player-search" class="mb-1.5 block text-sm font-medium text-slate-700">Search</label>
        <input id="player-search" v-model="search" type="search" class="field" placeholder="Name or code" />
      </div>
      <div>
        <label for="player-team" class="mb-1.5 block text-sm font-medium text-slate-700">Team</label>
        <select id="player-team" v-model="team" class="field">
          <option value="">All teams</option>
          <option v-for="t in teams" :key="t.code" :value="t.code">{{ t.name }}</option>
        </select>
      </div>
      <div>
        <label for="player-position" class="mb-1.5 block text-sm font-medium text-slate-700">Position</label>
        <select id="player-position" v-model="position" class="field">
          <option value="">All</option>
          <option>Guard</option>
          <option>Forward</option>
          <option>Center</option>
        </select>
      </div>
      <div>
        <label for="player-role" class="mb-1.5 block text-sm font-medium text-slate-700">Role</label>
        <select id="player-role" v-model="role" class="field">
          <option value="">Players and coaches</option>
          <option value="J">Players</option>
          <option value="E">Head coaches</option>
        </select>
      </div>
      <div>
        <label for="player-locked" class="mb-1.5 block text-sm font-medium text-slate-700">Status</label>
        <select id="player-locked" v-model="locked" class="field">
          <option value="">All</option>
          <option value="true">Locked</option>
          <option value="false">Synced</option>
        </select>
      </div>
      <div class="flex justify-end sm:col-span-2 lg:col-span-6">
        <button type="button" class="btn-primary" @click="openForm"><i class="fa-solid fa-plus" aria-hidden="true"></i>Add player</button>
      </div>
    </div>
    <div class="relative overflow-x-auto">
      <table class="w-full text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th scope="col" class="th">Player</th>
            <th scope="col" class="th hidden sm:table-cell">Code</th>
            <th scope="col" class="th">Team</th>
            <th scope="col" class="th hidden md:table-cell">#</th>
            <th scope="col" class="th hidden md:table-cell">Position</th>
            <th scope="col" class="th hidden lg:table-cell">Country</th>
            <th scope="col" class="th">Status</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <tr v-for="player in data?.items" :key="player.code" class="hover:bg-slate-50">
            <td class="td">
              <RouterLink :to="`/players/${encodeURIComponent(player.code)}`" class="font-medium text-slate-900 hover:text-brand-700">{{ player.name }}</RouterLink>
              <span v-if="player.rosters[0]?.type === 'E'" class="ml-2 text-xs text-slate-600">Coach</span>
            </td>
            <td class="td hidden font-mono text-xs sm:table-cell">{{ player.code }}</td>
            <td class="td">{{ player.rosters[0] ? clubTag(player.rosters[0].teamCode) : '—' }}</td>
            <td class="td num hidden md:table-cell">{{ player.rosters[0]?.dorsal ?? '—' }}</td>
            <td class="td hidden md:table-cell">{{ player.rosters[0]?.positionName ?? '—' }}</td>
            <td class="td hidden lg:table-cell">{{ player.countryName ?? '—' }}</td>
            <td class="td"><LockBadge :locked="player.locked" /></td>
          </tr>
        </tbody>
      </table>
      <LoadState :loading="loading" :error="error" :empty="!data?.items.length" empty-text="No players match these filters." />
    </div>
    <PaginationBar v-if="data" v-model="page" :pages="data.pages" :total="data.total" label="people" />
  </section>

  <ModalDialog v-model:open="formOpen" title="Add player" description="Players added here are locked; the sync never overwrites them." @submit="submit">
    <FormMessage :message="save.message.value" />
    <FormField v-model="form.code" label="Person code" hint="The EuroLeague person code, e.g. 009846" :error="save.errors.value['code']" required />
    <FormField v-model="form.name" label="Name" hint="As the API writes it: SURNAME, FIRST NAME" :error="save.errors.value['name']" required />
    <FormField v-model="form.countryName" label="Country" :error="save.errors.value['countryName']" />
    <template #actions>
      <button type="submit" class="btn-primary" :disabled="save.saving.value">Add player</button>
    </template>
  </ModalDialog>
</template>
