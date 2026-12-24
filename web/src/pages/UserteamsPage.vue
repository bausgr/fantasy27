<script setup lang="ts">
import { nextTick, ref } from 'vue';
import { api } from '@/api/client';
import type { UserteamDetail, UserteamRow } from '@/api/types';
import LoadState from '@/components/LoadState.vue';
import PaginationBar from '@/components/PaginationBar.vue';
import ToneBadge from '@/components/ToneBadge.vue';
import { useDebounced } from '@/composables/useDebounced';
import { useList } from '@/composables/useList';
import { useClubTag } from '@/composables/useTeams';
import { formatDateTime, seasonLabel } from '@/lib/format';
import { useSeasonStore } from '@/stores/season';

const season = useSeasonStore();
const clubTag = useClubTag();
const search = ref('');
const complete = ref<'' | 'true' | 'false'>('');
const sort = ref<'created' | 'rank'>('created');
const debouncedSearch = useDebounced(search);
const { data, loading, error, page } = useList<UserteamRow>('/api/admin-userteams', () => ({
  season: season.current,
  search: debouncedSearch.value,
  complete: complete.value,
  sort: sort.value,
}));

const ROLE_LABEL: Record<UserteamDetail['slots'][number]['role'], string> = {
  STARTER: 'Starter',
  SIXTH: '6th man',
  BENCH: 'Bench',
  COACH: 'Head coach',
};
const ROLE_ORDER = { STARTER: 0, SIXTH: 1, BENCH: 2, COACH: 3 } as const;
const credits = (n: number) => n.toFixed(1);

const selected = ref<UserteamDetail | null>(null);
const detailError = ref<string | null>(null);
const detail = ref<HTMLElement | null>(null);

async function open(row: UserteamRow) {
  detailError.value = null;
  try {
    const team = await api<UserteamDetail>(`/api/admin-userteams/${row.id}`);
    team.slots.sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.slot - b.slot);
    selected.value = team;
  } catch (err) {
    selected.value = null;
    detailError.value = err instanceof Error ? err.message : 'Could not load the team.';
  }
  await nextTick();
  detail.value?.focus();
}
</script>

<template>
  <h1 class="sr-only">Userteams</h1>
  <div class="grid gap-6 xl:grid-cols-[minmax(0,1fr)_28rem]">
    <section class="card min-w-0" aria-labelledby="ut-title">
      <div class="border-b border-slate-200 px-4 pt-4">
        <h2 id="ut-title" class="font-semibold text-slate-900">Userteams · {{ seasonLabel(season.current) }}</h2>
        <p class="mt-1 text-sm text-slate-600">The players' fantasy teams. Read-only: players manage them in the player app.</p>
      </div>
      <div class="flex flex-wrap items-end gap-3 border-b border-slate-200 p-4">
        <div class="min-w-48 flex-1">
          <label for="ut-search" class="mb-1.5 block text-sm font-medium text-slate-700">Search</label>
          <input id="ut-search" v-model="search" type="search" class="field" placeholder="Team name, user name or email" />
        </div>
        <div>
          <label for="ut-complete" class="mb-1.5 block text-sm font-medium text-slate-700">Saved</label>
          <select id="ut-complete" v-model="complete" class="field">
            <option value="">All</option>
            <option value="true">Saved (complete)</option>
            <option value="false">Not saved yet</option>
          </select>
        </div>
        <div>
          <label for="ut-sort" class="mb-1.5 block text-sm font-medium text-slate-700">Order</label>
          <select id="ut-sort" v-model="sort" class="field">
            <option value="created">Newest first</option>
            <option value="rank">Global rank</option>
          </select>
        </div>
      </div>
      <div class="relative overflow-x-auto">
        <table class="w-full text-sm">
          <thead class="bg-slate-50">
            <tr>
              <th scope="col" class="th">Team</th>
              <th scope="col" class="th hidden md:table-cell">User</th>
              <th scope="col" class="th">Saved</th>
              <th scope="col" class="th hidden sm:table-cell">Joined</th>
              <th scope="col" class="th text-right">Value</th>
              <th scope="col" class="th text-right">Season</th>
              <th scope="col" class="th hidden text-right lg:table-cell">Round</th>
              <th scope="col" class="th"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="row in data?.items" :key="row.id" class="hover:bg-slate-50" :class="{ 'bg-brand-50': row.id === selected?.id }">
              <td class="td">
                <p class="font-medium text-slate-900">{{ row.name }}</p>
                <p class="text-xs text-slate-600">Team {{ row.teamNumber }} · created {{ formatDateTime(row.createdAt) }}</p>
              </td>
              <td class="td hidden md:table-cell">
                <p class="text-slate-900">{{ row.user.name }}</p>
                <p class="truncate text-xs text-slate-600">{{ row.user.email }}</p>
              </td>
              <td class="td">
                <ToneBadge v-if="row.complete" tone="good" label="Saved" />
                <ToneBadge v-else tone="neutral" label="Draft" />
              </td>
              <td class="td hidden sm:table-cell">{{ row.joinedRound ? `Round ${row.joinedRound}` : '—' }}</td>
              <td class="td num text-right">{{ credits(row.value) }}</td>
              <td class="td num text-right">
                <p>{{ credits(row.seasonScore) }}</p>
                <p class="text-xs text-slate-600">{{ row.globalRank ? `#${row.globalRank}` : 'unranked' }}</p>
              </td>
              <td class="td num hidden text-right lg:table-cell">
                <p>{{ row.roundScore === null ? '—' : credits(row.roundScore) }}</p>
                <p v-if="row.roundRank" class="text-xs text-slate-600">#{{ row.roundRank }}</p>
              </td>
              <td class="td text-right">
                <button type="button" class="btn-secondary" :aria-label="`Open ${row.name}`" @click="open(row)">Open</button>
              </td>
            </tr>
          </tbody>
        </table>
        <LoadState :loading="loading" :error="error" :empty="!data?.items.length" empty-text="No userteams yet." />
      </div>
      <PaginationBar v-if="data" v-model="page" :pages="data.pages" :total="data.total" label="userteams" />
    </section>

    <section ref="detail" class="card min-w-0 self-start p-5 focus:outline-none" tabindex="-1" aria-labelledby="ut-detail-title">
      <template v-if="selected">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <h2 id="ut-detail-title" class="text-lg font-semibold text-slate-900">{{ selected.name }}</h2>
            <p class="truncate text-sm text-slate-600">{{ selected.user.name }} · {{ selected.user.email }}</p>
          </div>
          <ToneBadge v-if="selected.complete" tone="good" label="Saved" />
          <ToneBadge v-else tone="neutral" label="Draft" />
        </div>
        <dl class="num mt-4 grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
          <dt class="text-slate-600">Budget</dt>
          <dd>{{ credits(selected.budget) }}</dd>
          <dt class="text-slate-600">Bank</dt>
          <dd>{{ credits(selected.bank) }}</dd>
          <dt class="text-slate-600">Team value</dt>
          <dd class="font-semibold text-slate-900">{{ credits(selected.value) }}</dd>
          <dt class="text-slate-600">Formation</dt>
          <dd>{{ selected.formation }}</dd>
          <dt class="text-slate-600">Joined</dt>
          <dd>{{ selected.joinedRound ? `Round ${selected.joinedRound}` : 'Not saved yet' }}</dd>
          <dt class="text-slate-600">Favourite team</dt>
          <dd>{{ selected.favouriteTeam ?? '—' }}</dd>
          <template v-if="selected.currentRound">
            <dt class="text-slate-600">Round {{ selected.currentRound.number }}</dt>
            <dd>{{ selected.currentRound.tradesUsed }} {{ selected.currentRound.tradesUsed === 1 ? 'trade' : 'trades' }} used</dd>
          </template>
        </dl>
        <table v-if="selected.slots.length" class="mt-4 w-full text-sm">
          <caption class="sr-only">Players in {{ selected.name }}</caption>
          <thead>
            <tr class="text-left text-xs text-slate-600">
              <th scope="col" class="py-1 font-medium">Player</th>
              <th scope="col" class="py-1 font-medium">Role</th>
              <th scope="col" class="py-1 text-right font-medium">Price</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="s in selected.slots" :key="s.slot">
              <td class="py-1.5">
                <span class="font-medium text-slate-900">{{ s.player.surname }}</span>{{ ' ' }}<span class="text-slate-600">{{ s.player.position }} · {{ clubTag(s.player.teamCode) }}</span>
                <ToneBadge v-if="s.player.id === selected.captainPlayerId" tone="warn" label="Captain" class="ml-1" />
                <ToneBadge v-if="!s.player.active" tone="neutral" label="Inactive" class="ml-1" />
              </td>
              <td class="py-1.5">{{ ROLE_LABEL[s.role] }}</td>
              <td class="num py-1.5 text-right">{{ credits(s.price) }}</td>
            </tr>
          </tbody>
        </table>
        <p v-else class="mt-4 text-sm text-slate-600">No players saved yet.</p>
      </template>
      <template v-else>
        <h2 id="ut-detail-title" class="text-lg font-semibold text-slate-900">Userteam</h2>
        <p v-if="detailError" class="mt-1 text-sm text-rose-800" role="alert">{{ detailError }}</p>
        <p v-else class="mt-1 text-sm text-slate-600">Open a team to see its players, bank and value.</p>
      </template>
    </section>
  </div>
</template>
