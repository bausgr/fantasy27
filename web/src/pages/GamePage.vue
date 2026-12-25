<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, ApiError } from '@/api/client';
import type { GameDetail, StatLine } from '@/api/types';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import FormMessage from '@/components/FormMessage.vue';
import GameFormFields from '@/components/GameFormFields.vue';
import LockBadge from '@/components/LockBadge.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import SimulationNote from '@/components/SimulationNote.vue';
import StatLineDialog from '@/components/StatLineDialog.vue';
import { useSubmit } from '@/composables/useSubmit';
import { useClubTag } from '@/composables/useTeams';
import { formatDate, formatDateTime, minutes } from '@/lib/format';
import { browserTimeZone, formatTipOff } from '@/lib/game';
import { gameForm, gameUpdateBody } from '@/lib/game-form';
import { useToastStore } from '@/stores/toast';

const props = defineProps<{ gameCode: string }>();
const router = useRouter();
const toast = useToastStore();
const clubTag = useClubTag();

const game = ref<GameDetail | null>(null);
const loadError = ref<string | null>(null);
const path = computed(() => `/api/games/${encodeURIComponent(props.gameCode)}`);

async function load() {
  try {
    game.value = await api<GameDetail>(path.value);
  } catch (err) {
    loadError.value = err instanceof ApiError && err.status === 404 ? 'Game not found.' : 'Could not load the game.';
  }
}
onMounted(load);
/** During a season simulation the page only shows: the server refuses changes too. */
const viewOnly = computed(() => Boolean(game.value?.simulation));

const sides = computed(() => {
  const g = game.value;
  if (!g) return [];
  return [
    { isHome: true, tag: clubTag(g.homeCode), name: g.home.name, label: 'home', lines: g.stats.filter((s) => s.isHome) },
    { isHome: false, tag: clubTag(g.awayCode), name: g.away.name, label: 'away', lines: g.stats.filter((s) => !s.isHome) },
  ];
});

// Schedule details
const formOpen = ref(false);
const form = ref(gameForm(null));
const save = useSubmit();
function openForm() {
  form.value = gameForm(game.value);
  save.reset();
  formOpen.value = true;
}
async function submit() {
  const result = await save.run(() => api(path.value, { method: 'PATCH', body: gameUpdateBody(form.value) }));
  if (!result.ok) return;
  formOpen.value = false;
  toast.show('Game saved and locked.');
  await load();
}
async function unlock() {
  try {
    await api(`${path.value}/unlock`, { method: 'POST' });
    toast.show('Game unlocked: the next sync updates it.');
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
  toast.show(`Game ${props.gameCode} deleted.`);
  await router.push('/games');
}

// Box score lines
const lineOpen = ref(false);
const editingLine = ref<StatLine | null>(null);
const newLineSide = ref<{ isHome: boolean; label: string }>({ isHome: true, label: '' });
function editLine(line: StatLine) {
  editingLine.value = line;
  lineOpen.value = true;
}
function addLine(isHome: boolean, label: string) {
  editingLine.value = null;
  newLineSide.value = { isHome, label };
  lineOpen.value = true;
}
async function lineChanged(message: string) {
  toast.show(message);
  await load();
}

const shots = (made: number, attempted: number) => `${made}/${attempted}`;
const timeZone = browserTimeZone();

/** Stored score (v2 games list) first, else the sum of the players' points. */
const displayScore = computed(() => {
  const g = game.value;
  if (!g) return null;
  if (g.homeScore != null && g.awayScore != null) return { home: g.homeScore, away: g.awayScore };
  return g.score;
});
/** The stored score and the players' points disagree (the dashboard lists these games too). */
const scoreMismatch = computed(() => {
  const g = game.value;
  return Boolean(g && g.score && g.homeScore != null && g.awayScore != null && (g.score.home !== g.homeScore || g.score.away !== g.awayScore));
});
</script>

<template>
  <nav aria-label="Breadcrumb" class="text-sm text-slate-600">
    <RouterLink to="/games" class="hover:text-brand-700">Games</RouterLink>
    <i class="fa-solid fa-chevron-right mx-1 text-[10px]" aria-hidden="true"></i>
    <span aria-current="page" class="text-slate-900">{{ gameCode }}</span>
  </nav>
  <p v-if="loadError" class="card p-4 text-sm text-rose-800" role="alert">{{ loadError }}</p>
  <template v-else-if="game">
    <SimulationNote :simulation="game.simulation">The game and its stat lines can be changed again once the simulation has ended.</SimulationNote>
    <section class="card p-5" aria-labelledby="gameTitle">
      <h1 id="gameTitle" class="sr-only">{{ clubTag(game.homeCode) }} vs {{ clubTag(game.awayCode) }}, {{ formatDate(game.date) }}</h1>
      <p class="text-center text-xs font-medium tracking-wide text-slate-600 uppercase">
        {{ game.groupName }} · Round {{ game.gameday }} · {{ formatDate(game.date) }}<template v-if="game.startTime">, {{ game.startTime }}</template><template v-if="game.arenaName"> · {{ game.arenaName }}</template>
      </p>
      <div class="num mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-4 text-center">
        <div>
          <p class="text-2xl font-bold text-slate-900">{{ clubTag(game.homeCode) }}</p>
          <p class="text-sm text-slate-600">{{ game.home.name }}</p>
        </div>
        <p v-if="displayScore" class="text-3xl font-bold whitespace-nowrap text-slate-900 sm:text-4xl">
          {{ displayScore.home }} <span class="text-slate-300" aria-hidden="true">–</span><span class="sr-only">to</span> {{ displayScore.away }}
          <span v-if="game.overtimes" class="block text-sm font-semibold text-slate-600">{{ game.overtimes > 1 ? `${game.overtimes} overtimes` : 'After overtime' }}</span>
        </p>
        <p v-else class="text-xl font-semibold text-slate-500">vs</p>
        <div>
          <p class="text-2xl font-bold text-slate-900">{{ clubTag(game.awayCode) }}</p>
          <p class="text-sm text-slate-600">{{ game.away.name }}</p>
        </div>
      </div>
      <p class="mt-3 text-center text-sm text-slate-700">
        Tip-off: <span class="num font-medium">{{ formatTipOff(game.tipOffAt) }}</span>
        <span class="text-slate-500"> ({{ timeZone }}<template v-if="game.tipOffAt && !game.confirmedTime">, time to be confirmed</template>)</span>
      </p>
      <p v-if="scoreMismatch" class="mx-auto mt-2 max-w-md rounded-lg bg-amber-50 px-3 py-2 text-center text-sm text-amber-900 ring-1 ring-amber-200 ring-inset" role="status">
        The players' points add up to {{ game.score?.home }}–{{ game.score?.away }}, not the stored score.
      </p>
      <div class="mt-4 flex flex-wrap items-center justify-center gap-2 text-xs">
        <span v-if="game.played" class="rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800 ring-1 ring-emerald-200 ring-inset">Played</span>
        <span v-else class="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700 ring-1 ring-slate-300 ring-inset">Upcoming</span>
        <span v-if="game.statsSyncedAt" class="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700 ring-1 ring-slate-300 ring-inset">Stats synced {{ formatDateTime(game.statsSyncedAt) }}</span>
        <LockBadge :locked="game.locked" />
      </div>
      <div v-if="!viewOnly" class="mt-4 flex flex-wrap justify-center gap-2">
        <button type="button" class="btn-secondary h-9" @click="openForm"><i class="fa-solid fa-pen" aria-hidden="true"></i>Edit schedule details</button>
        <button v-if="game.locked" type="button" class="btn-secondary h-9" @click="unlock"><i class="fa-solid fa-lock-open" aria-hidden="true"></i>Unlock</button>
        <button type="button" class="btn h-9 text-rose-700 hover:bg-rose-50" @click="confirmOpen = true"><i class="fa-solid fa-trash" aria-hidden="true"></i>Delete game</button>
      </div>
    </section>

    <section v-for="side in sides" :key="side.label" class="card min-w-0" :aria-labelledby="`box-${side.label}`">
      <div class="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <h2 :id="`box-${side.label}`" class="font-semibold text-slate-900">{{ side.tag }} · {{ side.name }} <span class="font-normal text-slate-500">({{ side.label }})</span></h2>
        <button v-if="!viewOnly" type="button" class="shrink-0 text-sm font-medium whitespace-nowrap text-brand-700 hover:underline" @click="addLine(side.isHome, `${side.tag} (${side.label})`)">
          <i class="fa-solid fa-plus mr-1" aria-hidden="true"></i>Add line
        </button>
      </div>
      <div class="relative overflow-x-auto">
        <table class="num w-full min-w-[64rem] text-sm">
          <thead class="bg-slate-50 text-xs font-semibold tracking-wide text-slate-600 uppercase">
            <tr>
              <th scope="col" class="px-3 py-2.5 text-left">#</th>
              <th scope="col" class="px-3 py-2.5 text-left">Player</th>
              <th scope="col" class="px-3 py-2.5 text-right">MIN</th>
              <th scope="col" class="px-3 py-2.5 text-right">PTS</th>
              <th scope="col" class="px-3 py-2.5 text-right"><abbr title="2-point field goals">2FG</abbr></th>
              <th scope="col" class="px-3 py-2.5 text-right"><abbr title="3-point field goals">3FG</abbr></th>
              <th scope="col" class="px-3 py-2.5 text-right"><abbr title="Free throws">FT</abbr></th>
              <th scope="col" class="px-3 py-2.5 text-right">REB</th>
              <th scope="col" class="px-3 py-2.5 text-right">AST</th>
              <th scope="col" class="px-3 py-2.5 text-right">STL</th>
              <th scope="col" class="px-3 py-2.5 text-right">TO</th>
              <th scope="col" class="px-3 py-2.5 text-right">BLK</th>
              <th scope="col" class="px-3 py-2.5 text-right">PF</th>
              <th scope="col" class="px-3 py-2.5 text-right">+/-</th>
              <th scope="col" class="px-3 py-2.5 text-right">PIR</th>
              <th scope="col" class="px-3 py-2.5 text-left">Status</th>
              <th scope="col" class="px-3 py-2.5"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="line in side.lines" :key="line.playerCode" class="hover:bg-slate-50">
              <td class="px-3 py-2.5 text-slate-500">{{ line.dorsal ?? '' }}</td>
              <td class="px-3 py-2.5 font-medium whitespace-nowrap text-slate-900">
                <RouterLink :to="`/players/${encodeURIComponent(line.playerCode)}`" class="hover:text-brand-700">{{ line.player?.name ?? line.playerCode }}</RouterLink>
                <span v-if="line.startFive" class="ml-1 text-xs font-semibold text-brand-700" title="Starter">S<span class="sr-only">tarter</span></span>
              </td>
              <td class="px-3 py-2.5 text-right"><span v-if="line.timePlayed">{{ minutes(line.timePlayed) }}</span><span v-else class="text-slate-500">DNP</span></td>
              <td class="px-3 py-2.5 text-right font-semibold">{{ line.points }}</td>
              <td class="px-3 py-2.5 text-right">{{ shots(line.fieldGoalsMade2, line.fieldGoalsAttempted2) }}</td>
              <td class="px-3 py-2.5 text-right">{{ shots(line.fieldGoalsMade3, line.fieldGoalsAttempted3) }}</td>
              <td class="px-3 py-2.5 text-right">{{ shots(line.freeThrowsMade, line.freeThrowsAttempted) }}</td>
              <td class="px-3 py-2.5 text-right">{{ line.totalRebounds }}</td>
              <td class="px-3 py-2.5 text-right">{{ line.assistances }}</td>
              <td class="px-3 py-2.5 text-right">{{ line.steals }}</td>
              <td class="px-3 py-2.5 text-right">{{ line.turnovers }}</td>
              <td class="px-3 py-2.5 text-right">{{ line.blocksFavour }}</td>
              <td class="px-3 py-2.5 text-right">{{ line.foulsCommited }}</td>
              <td class="px-3 py-2.5 text-right">{{ line.plusMinus }}</td>
              <td class="px-3 py-2.5 text-right font-semibold">{{ line.valuation }}</td>
              <td class="px-3 py-2.5"><LockBadge :locked="line.locked" /></td>
              <td class="px-3 py-2.5 text-right">
                <button v-if="!viewOnly" type="button" class="icon-btn" :aria-label="`Edit stats for ${line.player?.name ?? line.playerCode}`" @click="editLine(line)"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="!side.lines.length" class="px-5 py-6 text-center text-sm text-slate-600">No stat lines{{ game.played ? ' yet' : ': the game has not been played' }}.</p>
      </div>
    </section>

    <ModalDialog v-model:open="formOpen" size="lg" :title="`Edit schedule details · ${gameCode}`" description="Saving locks this game so the sync keeps your values." @submit="submit">
      <FormMessage :message="save.message.value" />
      <GameFormFields v-model="form" :errors="save.errors.value" :creating="false" :teams="[]" />
      <template #actions>
        <button type="submit" class="btn-primary" :disabled="save.saving.value">Save game</button>
      </template>
    </ModalDialog>

    <StatLineDialog
      v-model:open="lineOpen"
      :line="editingLine"
      :game-code="gameCode"
      :is-home="newLineSide.isHome"
      :team-label="newLineSide.label"
      @saved="lineChanged('Stat line saved and locked.')"
      @deleted="lineChanged('Stat line deleted.')"
    />
    <ConfirmDialog
      v-model:open="confirmOpen"
      :title="`Delete game ${gameCode}?`"
      :message="`This also deletes its ${game.stats.length} stat lines. A game that is still in the API comes back on the next sync.`"
      :busy="remove.saving.value"
      :error="remove.message.value"
      @confirm="confirmDelete"
    />
  </template>
  <p v-else class="text-sm text-slate-600">Loading…</p>
</template>
