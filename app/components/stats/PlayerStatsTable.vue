<!-- Stats › Players: the official stats columns (FPT, CR, Plus, per-category stats, coach result bands) plus ours
     (next opponent, availability, FPT per credit, last 5, FPT in wins and losses), with filters. 50 rows at a time;
     on phones the name column stays put while the table scrolls sideways. -->
<script setup lang="ts">
import { computed, nextTick, reactive, ref } from 'vue';
import type { StatsPlayer } from '@shared/stats';
import AvailabilityBar from '~/components/AvailabilityBar.vue';
import TeamCrest from '~/components/home/TeamCrest.vue';
import FormSparkline from '~/components/stats/FormSparkline.vue';
import PlayerPhoto from '~/components/team/PlayerPhoto.vue';
import { useMediaQuery } from '~/composables/useMediaQuery';
import { displayName } from '~/utils/team';
import {
  clubTag,
  COACH_BANDS,
  DEFAULT_FILTERS,
  filterRows,
  fixed,
  playerRows,
  sortRows,
  type CoachBand,
  type PlayerRow,
  type SortKey,
  type StatsFilters,
  type StatsIndex,
  type StatsMode,
} from '~/utils/stats';

const props = defineProps<{ stats: StatsIndex }>();
const emit = defineEmits<{ open: [player: StatsPlayer] }>();

const PAGE = 50;
const AVAILABILITY = [
  ['READY', 'Ready'],
  ['EXPECTED', 'Expected'],
  ['GAME_TIME', 'Game-time decision'],
  ['QUESTIONABLE', 'Questionable'],
  ['UNCERTAIN', 'Uncertain'],
  ['DOUBTFUL', 'Doubtful'],
  ['OUT', 'Out'],
] as const;
const ROLES = ['ALL', 'G', 'F', 'C', 'HC'] as const;

type ColKey = Exclude<SortKey, 'name'> | 'next' | 'trend';
interface Col {
  key: ColKey;
  label: string;
  title: string;
}
const PLAYER_COLS: Col[] = [
  { key: 'fpt', label: 'FPT', title: 'Fantasy points: PIR plus 10% on a win' },
  { key: 'pos', label: 'Pos', title: 'Position' },
  { key: 'club', label: 'Team', title: 'Club' },
  { key: 'next', label: 'Next', title: 'Next opponent' },
  { key: 'availability', label: 'Availability', title: 'Latest injury report' },
  { key: 'price', label: 'CR', title: 'Current price in credits' },
  { key: 'plus', label: 'Plus', title: 'Price change since the start of the season' },
  { key: 'vpc', label: 'FPT/CR', title: 'Average FPT per credit' },
  { key: 'trend', label: 'Last 5', title: 'FPT in the last 5 games' },
  { key: 'gp', label: 'GP', title: 'Games played' },
  { key: 'min', label: 'MIN', title: 'Minutes' },
  { key: 'pts', label: 'PTS', title: 'Points' },
  { key: 'reb', label: 'REB', title: 'Rebounds' },
  { key: 'ast', label: 'AST', title: 'Assists' },
  { key: 'stl', label: 'STL', title: 'Steals' },
  { key: 'to', label: 'TO', title: 'Turnovers' },
  { key: 'blk', label: 'BLK', title: 'Blocks' },
  { key: 'blka', label: 'BLKA', title: 'Shots blocked' },
  { key: 'fd', label: 'FD', title: 'Fouls drawn' },
  { key: 'fc', label: 'FC', title: 'Fouls committed' },
  { key: 'fgx', label: 'FG miss', title: 'Missed field goals' },
  { key: 'ftx', label: 'FT miss', title: 'Missed free throws' },
  { key: 'wfpt', label: 'W FPT', title: 'Average FPT in wins' },
  { key: 'lfpt', label: 'L FPT', title: 'Average FPT in losses' },
];
const bandTitle = (b: CoachBand) => `${b.startsWith('W') ? 'Wins' : 'Losses'} ${b.endsWith('OT') ? 'in overtime' : `by ${b.slice(2)} points`}`;
const COACH_COLS: Col[] = [
  ...PLAYER_COLS.filter((c) => ['fpt', 'pos', 'club', 'next', 'price', 'plus', 'vpc', 'trend', 'gp'].includes(c.key)),
  ...COACH_BANDS.map((b) => ({ key: `band:${b}` as const, label: b, title: bandTitle(b) })),
];
const TEXT_COLS = new Set<string>(['pos', 'club', 'next', 'availability', 'trend']);
const UNSORTABLE = new Set<string>(['next', 'trend']);

const rounds = computed(() => props.stats.playedRounds);
const firstRound = () => rounds.value[0] ?? 1;
const lastRound = () => rounds.value.at(-1) ?? 1;

const range = reactive({ from: firstRound(), to: lastRound() });
const mode = ref<StatsMode>('AVG');
const filters = reactive<StatsFilters>({ ...DEFAULT_FILTERS });
const sort = reactive<{ key: SortKey; dir: 1 | -1 }>({ key: 'fpt', dir: -1 });
const limit = ref(PAGE);

const wide = useMediaQuery('(min-width: 768px)');
const cols = computed(() => (filters.role === 'HC' ? COACH_COLS : PLAYER_COLS));
const clubs = computed(() => [...props.stats.clubs.values()].sort((a, b) => a.shortName.localeCompare(b.shortName)));

const all = computed(() => playerRows(props.stats, range.from, range.to, mode.value));
const list = computed(() => sortRows(filterRows(all.value, filters), sort.key, sort.dir));
const shown = computed(() => list.value.slice(0, limit.value));

function setFrom(e: Event) {
  range.from = Number((e.target as HTMLSelectElement).value);
  if (range.from > range.to) range.to = range.from;
  limit.value = PAGE;
}
function setTo(e: Event) {
  range.to = Number((e.target as HTMLSelectElement).value);
  if (range.to < range.from) range.from = range.to;
  limit.value = PAGE;
}
function setRole(role: StatsFilters['role']) {
  filters.role = role;
  const keys = (role === 'HC' ? COACH_COLS : PLAYER_COLS).map((c) => c.key as string);
  if (sort.key !== 'name' && !keys.includes(sort.key)) Object.assign(sort, { key: 'fpt', dir: -1 });
  limit.value = PAGE;
}
async function sortBy(key: SortKey) {
  sort.dir = sort.key === key ? (sort.dir === 1 ? -1 : 1) : ['name', 'club', 'pos'].includes(key) ? 1 : -1;
  sort.key = key;
  await nextTick();
  document.getElementById(`sort-${key}`)?.focus();
}
function reset() {
  Object.assign(filters, DEFAULT_FILTERS);
  Object.assign(range, { from: firstRound(), to: lastRound() });
  Object.assign(sort, { key: 'fpt', dir: -1 });
  mode.value = 'AVG';
  limit.value = PAGE;
}
const ariaSort = (key: SortKey) => (sort.key === key ? (sort.dir === -1 ? 'descending' : 'ascending') : 'none');

const short = (p: StatsPlayer) => (p.firstName ? `${p.firstName.charAt(0).toUpperCase()}. ${displayName(p.surname)}` : displayName(p.surname));
const numeric = (r: PlayerRow, key: ColKey): string => {
  if (key.startsWith('band:')) return String(r.bands[key.slice(5) as CoachBand] ?? '–');
  if (key === 'vpc') return fixed(r.vpc, 2);
  if (key === 'gp') return String(r.gp);
  const v = r[key as keyof PlayerRow];
  return typeof v === 'number' ? fixed(v) : '–';
};
</script>

<template>
  <div class="slab">
    <details class="group border-b border-(--line)" :open="wide || undefined">
      <summary class="md:hidden list-none cursor-pointer flex items-center justify-between px-3 min-h-12 display font-bold text-lg">
        Filters<span aria-hidden="true" class="text-(--muted) group-open:rotate-180 transition-transform motion-reduce:transition-none">▾</span>
      </summary>
      <div class="p-3 md:p-4 grid gap-3">
        <div class="flex flex-wrap gap-3 items-end">
          <div class="grid gap-1">
            <label for="st-from" class="text-xs font-bold uppercase tracking-wider text-(--muted)">From</label>
            <select id="st-from" class="field !w-auto" :value="range.from" @change="setFrom">
              <option v-for="r in rounds" :key="r" :value="r">Round {{ r }}</option>
            </select>
          </div>
          <div class="grid gap-1">
            <label for="st-to" class="text-xs font-bold uppercase tracking-wider text-(--muted)">To</label>
            <select id="st-to" class="field !w-auto" :value="range.to" @change="setTo">
              <option v-for="r in rounds" :key="r" :value="r">Round {{ r }}</option>
            </select>
          </div>
          <div class="grid gap-1">
            <span id="st-mode-l" class="text-xs font-bold uppercase tracking-wider text-(--muted)">Stats type</span>
            <div class="flex gap-1" role="group" aria-labelledby="st-mode-l">
              <button type="button" class="chip tag px-4" :aria-pressed="mode === 'AVG'" title="Per game" @click="mode = 'AVG'">AVG</button>
              <button type="button" class="chip tag px-4" :aria-pressed="mode === 'TOT'" title="Totals" @click="mode = 'TOT'">TOT</button>
            </div>
          </div>
          <div class="grid gap-1">
            <span id="st-role-l" class="text-xs font-bold uppercase tracking-wider text-(--muted)">Role</span>
            <div class="flex gap-1" role="group" aria-labelledby="st-role-l">
              <button v-for="r in ROLES" :key="r" type="button" class="chip tag px-3" :aria-pressed="filters.role === r" @click="setRole(r)">{{ r === 'ALL' ? 'All' : r }}</button>
            </div>
          </div>
          <div class="grid gap-1">
            <label for="st-club" class="text-xs font-bold uppercase tracking-wider text-(--muted)">Club</label>
            <select id="st-club" v-model="filters.club" class="field !w-auto" @change="limit = PAGE">
              <option value="">All clubs</option>
              <option v-for="c in clubs" :key="c.code" :value="c.code">{{ c.shortName }}</option>
            </select>
          </div>
          <div class="grid gap-1">
            <label for="st-avail" class="text-xs font-bold uppercase tracking-wider text-(--muted)">Availability</label>
            <select id="st-avail" v-model="filters.availability" class="field !w-auto" @change="limit = PAGE">
              <option value="">All statuses</option>
              <option v-for="[value, label] in AVAILABILITY" :key="value" :value="value">{{ label }}</option>
            </select>
          </div>
        </div>
        <div class="flex flex-wrap gap-3 items-center">
          <label class="sr-only" for="st-q">Search players</label>
          <input id="st-q" v-model="filters.search" class="field md:!w-64" type="search" placeholder="Search by name" autocomplete="off" maxlength="40" @input="limit = PAGE" />
          <label class="flex items-center gap-2 text-sm text-(--muted)">
            Max credits
            <input v-model.number="filters.maxPrice" type="range" min="4" max="30" step="0.5" class="w-28 accent-(--orange)" @input="limit = PAGE" />
            <output class="num text-lg text-(--text) w-10">{{ fixed(filters.maxPrice) }}</output>
          </label>
          <label class="flex items-center gap-2 text-sm text-(--muted)">
            Min games
            <select v-model.number="filters.minGames" class="field !w-auto !min-h-10 text-(--text)" @change="limit = PAGE">
              <option v-for="n in [0, 1, 3, 5, 10]" :key="n" :value="n">{{ n || 'Any' }}</option>
            </select>
          </label>
          <label class="flex items-center gap-2 text-sm text-(--muted) min-h-11 cursor-pointer">
            <input v-model="filters.activeOnly" type="checkbox" class="w-4 h-4 accent-(--orange)" @change="limit = PAGE" /> Active players only
          </label>
          <button type="button" class="ml-auto text-sm text-(--orange) underline underline-offset-4 min-h-11 cursor-pointer" @click="reset">Reset filters</button>
          <span class="text-sm text-(--muted)" aria-live="polite">{{ list.length }} {{ filters.role === 'HC' ? 'coaches' : 'players' }}</span>
        </div>
      </div>
    </details>
    <div class="relative overflow-x-auto scroll-x max-h-[72vh]">
      <table class="w-full text-sm border-collapse">
        <caption class="sr-only">Player stats. Select a column heading to sort.</caption>
        <thead class="sticky top-0 z-20 bg-(--panel)">
          <tr class="text-left text-(--muted)">
            <th scope="col" class="hidden md:table-cell px-3 py-2 font-semibold w-10">#</th>
            <th scope="col" class="px-2 py-2 font-semibold sticky left-0 bg-(--panel) z-10" :aria-sort="ariaSort('name')">
              <button id="sort-name" type="button" class="inline-flex items-center gap-1 min-h-9 cursor-pointer hover:text-(--text)" :class="{ 'text-(--orange)': sort.key === 'name' }" @click="sortBy('name')">
                Player<span aria-hidden="true" class="w-2">{{ sort.key === 'name' ? (sort.dir === -1 ? '↓' : '↑') : '' }}</span>
              </button>
            </th>
            <th
              v-for="c in cols"
              :key="c.key"
              scope="col"
              class="px-2 py-2 font-semibold whitespace-nowrap"
              :class="{ 'text-right': !TEXT_COLS.has(c.key), 'bg-(--panel-2)': c.key === 'fpt' }"
              :aria-sort="UNSORTABLE.has(c.key) ? undefined : ariaSort(c.key as SortKey)"
            >
              <abbr v-if="UNSORTABLE.has(c.key)" :title="c.title" class="no-underline">{{ c.label }}</abbr>
              <button
                v-else
                :id="`sort-${c.key}`"
                type="button"
                :title="c.title"
                class="inline-flex items-center gap-1 min-h-9 cursor-pointer hover:text-(--text)"
                :class="{ 'text-(--orange)': sort.key === c.key }"
                @click="sortBy(c.key as SortKey)"
              >
                {{ c.label }}<span aria-hidden="true" class="w-2">{{ sort.key === c.key ? (sort.dir === -1 ? '↓' : '↑') : '' }}</span>
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!list.length">
            <td :colspan="cols.length + 2" class="px-4 py-8 text-center text-(--muted)">No players match these filters. Clear the search or raise the max credits.</td>
          </tr>
          <tr v-for="(r, i) in shown" :key="r.player.id" class="border-t border-(--line) hover:bg-(--panel-2)/60">
            <td class="hidden md:table-cell px-3 py-1.5 text-(--muted) tabular-nums">{{ i + 1 }}</td>
            <th scope="row" class="px-2 py-1.5 whitespace-nowrap font-normal sticky left-0 bg-(--panel) z-10">
              <button type="button" class="flex items-center gap-2 text-left cursor-pointer hover:text-(--orange) min-h-9" @click="emit('open', r.player)">
                <PlayerPhoto :url="r.player.headshotUrl" :label="r.player.position" size="xs" />
                <span class="font-semibold">{{ short(r.player) }}</span>
              </button>
            </th>
            <td
              v-for="c in cols"
              :key="c.key"
              class="px-2 py-1.5 whitespace-nowrap"
              :class="{
                'text-right tabular-nums': !TEXT_COLS.has(c.key) && c.key !== 'fpt',
                'text-right num text-lg bg-(--panel-2)/60': c.key === 'fpt',
                'text-(--orange)': c.key === 'fpt' && mode === 'AVG' && (r.fpt ?? 0) >= 15,
                'text-(--good)': c.key === 'plus' && (r.plus ?? 0) > 0,
                'text-(--bad)': c.key === 'plus' && (r.plus ?? 0) < 0,
                'text-(--muted)': c.key === 'plus' && !r.plus,
              }"
            >
              <span v-if="c.key === 'pos'" class="display font-bold text-(--orange)">{{ r.player.position }}</span>
              <span v-else-if="c.key === 'club'" class="flex items-center gap-1.5">
                <TeamCrest :code="clubTag(stats.clubs, r.player.club)" :url="stats.clubs.get(r.player.club)?.crestUrl ?? null" size="w-5 h-5" />{{ clubTag(stats.clubs, r.player.club) }}
              </span>
              <template v-else-if="c.key === 'next'">
                <template v-if="r.next">
                  <span class="display font-bold">{{ r.next.home ? 'v' : '@' }} {{ clubTag(stats.clubs, r.next.opponent) }}</span>
                  <span v-if="r.next.turn" class="text-xs text-(--muted)"> T{{ r.next.turn }}</span>
                </template>
                <template v-else>–</template>
              </template>
              <AvailabilityBar v-else-if="c.key === 'availability'" :status="r.player.availabilityStatus" :label="r.player.availability" compact />
              <FormSparkline v-else-if="c.key === 'trend'" :values="r.trend" />
              <template v-else-if="c.key === 'plus'">{{ (r.plus ?? 0) > 0 ? '+' : '' }}{{ fixed(r.plus) }}</template>
              <template v-else>{{ numeric(r, c.key) }}</template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="p-3 flex flex-wrap items-center justify-between gap-3 border-t border-(--line)">
      <p class="text-xs text-(--muted)">
        FPT = PIR plus 10% of |PIR| on a win (coaches: their result band). Plus = price change since the start of the season. Rounds {{ rounds[0] }}–{{
          rounds.at(-1)
        }}
        played so far.
      </p>
      <button v-if="list.length > limit" type="button" class="btn btn-ghost !min-h-10 text-sm shrink-0" @click="limit += PAGE">Show {{ PAGE }} more</button>
    </div>
  </div>
</template>
