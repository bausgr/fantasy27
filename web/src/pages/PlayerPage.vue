<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, ApiError } from '@/api/client';
import type { PlayerDetail, StatLine } from '@/api/types';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import FormField from '@/components/FormField.vue';
import FormMessage from '@/components/FormMessage.vue';
import LockBadge from '@/components/LockBadge.vue';
import SimulationNote from '@/components/SimulationNote.vue';
import StatLineDialog from '@/components/StatLineDialog.vue';
import { useSubmit } from '@/composables/useSubmit';
import { useClubTag } from '@/composables/useTeams';
import { textForm } from '@/lib/forms';
import { formatDate, formatShortDate, minutes, seasonLabel, toDateInput } from '@/lib/format';
import { PLAYER_FIELDS, PLAYER_KEYS, type PlayerFieldKey } from '@/lib/player-fields';
import { useSeasonStore } from '@/stores/season';
import { useToastStore } from '@/stores/toast';

const props = defineProps<{ playerCode: string }>();
const season = useSeasonStore();
const clubTag = useClubTag();
const toast = useToastStore();
const router = useRouter();

const player = ref<PlayerDetail | null>(null);
const loadError = ref<string | null>(null);
const form = ref<Record<PlayerFieldKey, string>>(textForm(null, PLAYER_KEYS));
const save = useSubmit();
const path = computed(() => `/api/players/${encodeURIComponent(props.playerCode)}`);

function fill(detail: PlayerDetail) {
  player.value = detail;
  form.value = { ...textForm(detail, PLAYER_KEYS), birthDate: toDateInput(detail.birthDate) };
}

async function load() {
  try {
    fill(await api<PlayerDetail>(path.value, { query: { season: season.current } }));
  } catch (err) {
    loadError.value = err instanceof ApiError && err.status === 404 ? 'Player not found.' : 'Could not load the player.';
  }
}
onMounted(load);

async function submit() {
  const result = await save.run(() => api(path.value, { method: 'PATCH', body: form.value }));
  if (!result.ok) return;
  toast.show('Player saved and locked.');
  await load();
}

async function unlock() {
  try {
    await api(`${path.value}/unlock`, { method: 'POST' });
    toast.show('Player unlocked: the next sync updates it.');
    await load();
  } catch (err) {
    toast.show(err instanceof Error ? err.message : 'Could not unlock.', 'error');
  }
}

const confirmOpen = ref(false);
const remove = useSubmit();
async function confirmDelete() {
  const result = await remove.run(() => api(path.value, { method: 'DELETE' }));
  if (!result.ok) return;
  confirmOpen.value = false;
  toast.show('Player deleted.');
  await router.push('/players');
}

const lineOpen = ref(false);
const editingLine = ref<StatLine | null>(null);
function editLine(line: StatLine) {
  editingLine.value = { ...line, player: { name: player.value?.name ?? line.playerCode } };
  lineOpen.value = true;
}
async function lineChanged(message: string) {
  toast.show(message);
  await load();
}

const opponent = (line: StatLine) => (line.game ? (line.isHome ? `vs ${clubTag(line.game.awayCode)}` : `at ${clubTag(line.game.homeCode)}`) : '');
</script>

<template>
  <nav aria-label="Breadcrumb" class="text-sm text-slate-600">
    <RouterLink to="/players" class="hover:text-brand-700">Players</RouterLink>
    <i class="fa-solid fa-chevron-right mx-1 text-[10px]" aria-hidden="true"></i>
    <span aria-current="page" class="text-slate-900">{{ player?.name ?? playerCode }}</span>
  </nav>
  <p v-if="loadError" class="card p-4 text-sm text-rose-800" role="alert">{{ loadError }}</p>
  <template v-else-if="player">
    <SimulationNote :simulation="player.simulation">Roster stints, games and averages stop there. The profile can still be changed.</SimulationNote>
    <section class="card flex flex-wrap items-center gap-4 p-5">
      <div class="min-w-0 flex-1 basis-56">
        <h1 class="truncate text-xl font-bold text-slate-900">{{ player.name }}</h1>
        <p class="text-sm text-slate-600">
          <span class="font-mono">{{ player.code }}</span>
          <template v-if="player.rosters[0]"> · {{ player.rosters[0].team?.name ?? clubTag(player.rosters[0].teamCode) }} · {{ player.rosters[0].positionName ?? player.rosters[0].typeName }}</template>
        </p>
      </div>
      <dl class="num flex gap-6 text-center">
        <div><dt class="text-xs text-slate-600">Games</dt><dd class="text-xl font-bold text-slate-900">{{ player.summary.games }}</dd></div>
        <div><dt class="text-xs text-slate-600">PTS</dt><dd class="text-xl font-bold text-slate-900">{{ player.summary.points ?? '—' }}</dd></div>
        <div><dt class="text-xs text-slate-600">PIR</dt><dd class="text-xl font-bold text-brand-700">{{ player.summary.valuation ?? '—' }}</dd></div>
      </dl>
      <LockBadge :locked="player.locked" />
    </section>

    <div class="grid gap-6 xl:grid-cols-5">
      <section class="card min-w-0 xl:col-span-2" aria-labelledby="profileTitle">
        <form novalidate @submit.prevent="submit">
          <div class="border-b border-slate-200 px-5 py-4">
            <h2 id="profileTitle" class="font-semibold text-slate-900">Profile</h2>
            <p class="mt-1 text-xs text-slate-600">Saving locks this player so the sync keeps your values.</p>
          </div>
          <div class="grid gap-4 p-5 sm:grid-cols-2">
            <FormMessage class="sm:col-span-2" :message="save.message.value" />
            <FormField
              v-for="[key, label, type] in PLAYER_FIELDS"
              :key="key"
              v-model="form[key]"
              :class="{ 'sm:col-span-2': key === 'name' }"
              :label="label"
              :type="type"
              :required="key === 'name'"
              :error="save.errors.value[key]"
            />
          </div>
          <div class="flex flex-wrap justify-end gap-2 border-t border-slate-200 px-5 py-4">
            <button type="button" class="btn mr-auto text-rose-700 hover:bg-rose-50" @click="confirmOpen = true"><i class="fa-solid fa-trash" aria-hidden="true"></i>Delete</button>
            <button v-if="player.locked" type="button" class="btn-secondary" @click="unlock"><i class="fa-solid fa-lock-open" aria-hidden="true"></i>Unlock</button>
            <button type="submit" class="btn-primary" :disabled="save.saving.value">Save player</button>
          </div>
        </form>
      </section>

      <div class="min-w-0 space-y-6 xl:col-span-3">
        <section class="card min-w-0" aria-labelledby="rostersTitle">
          <div class="border-b border-slate-200 px-5 py-4"><h2 id="rostersTitle" class="font-semibold text-slate-900">Roster stints</h2></div>
          <div class="relative overflow-x-auto">
            <table class="w-full text-sm">
              <thead class="bg-slate-50">
                <tr>
                  <th scope="col" class="th">Season</th>
                  <th scope="col" class="th">Team</th>
                  <th scope="col" class="th">#</th>
                  <th scope="col" class="th hidden sm:table-cell">Role</th>
                  <th scope="col" class="th hidden sm:table-cell">From</th>
                  <th scope="col" class="th">Status</th>
                </tr>
              </thead>
              <tbody class="num divide-y divide-slate-100">
                <tr v-for="stint in player.rosters" :key="stint.externalId">
                  <td class="td">{{ seasonLabel(stint.seasonCode) }}</td>
                  <td class="td">{{ stint.team?.name ?? clubTag(stint.teamCode) }}<span v-if="!stint.active" class="ml-1 text-xs text-slate-500">(left)</span></td>
                  <td class="td">{{ stint.dorsal ?? '—' }}</td>
                  <td class="td hidden sm:table-cell">{{ stint.positionName ?? stint.typeName ?? stint.type }}</td>
                  <td class="td hidden sm:table-cell">{{ formatDate(stint.startDate) }}</td>
                  <td class="td"><LockBadge :locked="stint.locked" /></td>
                </tr>
              </tbody>
            </table>
            <p v-if="!player.rosters.length" class="px-5 py-6 text-center text-sm text-slate-600">No roster stints.</p>
          </div>
          <p class="border-t border-slate-200 px-5 py-3 text-xs text-slate-600">Edit stints on the <RouterLink :to="{ path: '/rosters', query: { search: player.code } }" class="font-medium text-brand-700 hover:underline">Rosters page</RouterLink>.</p>
        </section>

        <section class="card min-w-0" aria-labelledby="logTitle">
          <div class="border-b border-slate-200 px-5 py-4"><h2 id="logTitle" class="font-semibold text-slate-900">Game log · {{ seasonLabel(season.current) }}</h2></div>
          <div class="relative overflow-x-auto">
            <table class="num w-full min-w-[40rem] text-sm">
              <thead class="bg-slate-50">
                <tr>
                  <th scope="col" class="th">Date</th>
                  <th scope="col" class="th">Game</th>
                  <th scope="col" class="th text-right">MIN</th>
                  <th scope="col" class="th text-right">PTS</th>
                  <th scope="col" class="th text-right">REB</th>
                  <th scope="col" class="th text-right">AST</th>
                  <th scope="col" class="th text-right">PIR</th>
                  <th scope="col" class="th">Status</th>
                  <th scope="col" class="th"><span class="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                <tr v-for="line in player.gameLog" :key="line.gameCode" class="hover:bg-slate-50">
                  <td class="td whitespace-nowrap">{{ formatShortDate(line.game?.date) }}</td>
                  <td class="td whitespace-nowrap"><RouterLink :to="`/games/${line.gameCode}`" class="font-medium text-slate-900 hover:text-brand-700">{{ opponent(line) }}</RouterLink></td>
                  <td class="td text-right">{{ line.timePlayed ? minutes(line.timePlayed) : 'DNP' }}</td>
                  <td class="td text-right font-semibold">{{ line.points }}</td>
                  <td class="td text-right">{{ line.totalRebounds }}</td>
                  <td class="td text-right">{{ line.assistances }}</td>
                  <td class="td text-right font-semibold">{{ line.valuation }}</td>
                  <td class="td"><LockBadge :locked="line.locked" /></td>
                  <td class="td text-right">
                    <button v-if="!player.simulation" type="button" class="icon-btn" :aria-label="`Edit stats for ${opponent(line)} on ${formatShortDate(line.game?.date)}`" @click="editLine(line)"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>
                  </td>
                </tr>
              </tbody>
            </table>
            <p v-if="!player.gameLog.length" class="px-5 py-6 text-center text-sm text-slate-600">No games this season.</p>
          </div>
        </section>
      </div>
    </div>

    <StatLineDialog
      v-model:open="lineOpen"
      :line="editingLine"
      :game-code="editingLine?.gameCode ?? ''"
      @saved="lineChanged('Stat line saved and locked.')"
      @deleted="lineChanged('Stat line deleted.')"
    />
    <ConfirmDialog
      v-model:open="confirmOpen"
      :title="`Delete ${player.name}?`"
      message="People with roster stints or stat lines can't be deleted; remove those first. The next sync recreates anyone still in the API."
      :busy="remove.saving.value"
      :error="remove.message.value"
      @confirm="confirmDelete"
    />
  </template>
  <p v-else class="text-sm text-slate-600">Loading…</p>
</template>
