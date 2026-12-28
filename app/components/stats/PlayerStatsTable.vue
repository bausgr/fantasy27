<!-- Stats › Players: the official stats columns (FPT, CR, Plus, per-category stats, coach result bands) plus ours
     (FPT per credit, last 5), with filters. Minutes as mm:ss, the box score in whole numbers. 50 rows a page;
     on phones the name column stays put while the table scrolls sideways. -->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import type { StatsPlayer } from '@shared/stats';
import ColumnTip from '~/components/stats/ColumnTip.vue';
import FormSparkline from '~/components/stats/FormSparkline.vue';
import PlayerPhoto from '~/components/team/PlayerPhoto.vue';
import { useMediaQuery } from '~/composables/useMediaQuery';
import { displayName, minutesText } from '~/utils/team';
import {
  clubTag,
  COACH_BANDS,
  DEFAULT_FILTERS,
  filterRows,
  fixed,
  playerRows,
  sortRows,
  STAT_KEYS,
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

type ColKey = Exclude<SortKey, 'name'> | 'trend';
interface Col {
  key: ColKey;
  label: string;
  title: string;
}
const PLAYER_COLS: Col[] = [
  { key: 'fpt', label: 'FPT', title: 'Fantasy points' },
  { key: 'pos', label: 'POS', title: 'Position' },
  { key: 'club', label: 'TM', title: 'Team' },
  { key: 'price', label: 'CR', title: 'Quotation' },
  { key: 'plus', label: 'PLUS', title: 'Credits gained' },
  { key: 'vpc', label: 'FPT/CR', title: 'Fantasy points per credit' },
  { key: 'trend', label: 'LAST 5', title: 'Fantasy points in the last 5 games' },
  { key: 'gp', label: 'GP', title: 'Games played' },
  { key: 'min', label: 'MIN', title: 'Minutes' },
  { key: 'pts', label: 'PTS', title: 'Points' },
  { key: 'reb', label: 'REB', title: 'Rebounds' },
  { key: 'ast', label: 'AST', title: 'Assists' },
  { key: 'stl', label: 'STL', title: 'Steals' },
  { key: 'to', label: 'TO', title: 'Turnovers' },
  { key: 'blk', label: 'BLK', title: 'Blocks' },
  { key: 'blka', label: 'BLKA', title: 'Blocks against' },
  { key: 'fd', label: 'FD', title: 'Fouls drawn' },
  { key: 'fc', label: 'FC', title: 'Fouls committed' },
  { key: 'fgx', label: 'FGM', title: 'Missed shots' },
  { key: 'ftx', label: 'FTM', title: 'Missed free throws' },
];
const bandTitle = (b: CoachBand) => `${b.startsWith('W') ? 'Wins' : 'Losses'} ${b.endsWith('OT') ? 'in overtime' : `by ${b.slice(2)} points`}`;
const COACH_COLS: Col[] = [
  ...PLAYER_COLS.filter((c) => ['fpt', 'pos', 'club', 'price', 'plus', 'vpc', 'trend', 'gp'].includes(c.key)),
  ...COACH_BANDS.map((b) => ({ key: `band:${b}` as const, label: b, title: bandTitle(b) })),
];
const WHOLE = new Set<string>(STAT_KEYS);
const UNSORTABLE = new Set<string>(['trend']);

const rounds = computed(() => props.stats.playedRounds);
const firstRound = () => rounds.value[0] ?? 1;
const lastRound = () => rounds.value.at(-1) ?? 1;

const range = reactive({ from: firstRound(), to: lastRound() });
const mode = ref<StatsMode>('AVG');
const filters = reactive<StatsFilters>({ ...DEFAULT_FILTERS });
const sort = reactive<{ key: SortKey; dir: 1 | -1 }>({ key: 'fpt', dir: -1 });
const page = ref(1);

const wide = useMediaQuery('(min-width: 768px)');
const cols = computed(() => (filters.role === 'HC' ? COACH_COLS : PLAYER_COLS));
const clubs = computed(() => [...props.stats.clubs.values()].sort((a, b) => a.shortName.localeCompare(b.shortName)));

const all = computed(() => playerRows(props.stats, range.from, range.to, mode.value));
const list = computed(() => sortRows(filterRows(all.value, filters), sort.key, sort.dir));
const pages = computed(() => Math.max(1, Math.ceil(list.value.length / PAGE)));
const current = computed(() => Math.min(page.value, pages.value));
const offset = computed(() => (current.value - 1) * PAGE);
const shown = computed(() => list.value.slice(offset.value, offset.value + PAGE));

const scrollBox = ref<HTMLElement | null>(null);
function goTo(n: number) {
  if (n < 1 || n > pages.value || n === current.value) return;
  page.value = n;
  if (scrollBox.value) scrollBox.value.scrollTop = 0;
}
/** The pager's buttons, either side of "2/7". */
const PAGER_BEFORE = [
  { label: 'First page', path: 'M18 6l-6 6 6 6M7 6v12', to: () => 1 },
  { label: 'Previous page', path: 'M15 6l-6 6 6 6', to: () => current.value - 1 },
];
const PAGER_AFTER = [
  { label: 'Next page', path: 'M9 6l6 6-6 6', to: () => current.value + 1 },
  { label: 'Last page', path: 'M6 6l6 6-6 6M17 6v12', to: () => pages.value },
];

function setFrom(e: Event) {
  range.from = Number((e.target as HTMLSelectElement).value);
  if (range.from > range.to) range.to = range.from;
  page.value = 1;
}
function setTo(e: Event) {
  range.to = Number((e.target as HTMLSelectElement).value);
  if (range.to < range.from) range.from = range.to;
  page.value = 1;
}
function setRole(role: StatsFilters['role']) {
  filters.role = role;
  const keys = (role === 'HC' ? COACH_COLS : PLAYER_COLS).map((c) => c.key as string);
  if (sort.key !== 'name' && !keys.includes(sort.key)) Object.assign(sort, { key: 'fpt', dir: -1 });
  page.value = 1;
}
async function sortBy(key: SortKey) {
  sort.dir = sort.key === key ? (sort.dir === 1 ? -1 : 1) : ['name', 'club', 'pos'].includes(key) ? 1 : -1;
  sort.key = key;
  page.value = 1;
  await nextTick();
  document.getElementById(`sort-${key}`)?.focus();
}
function reset() {
  Object.assign(filters, DEFAULT_FILTERS);
  Object.assign(range, { from: firstRound(), to: lastRound() });
  Object.assign(sort, { key: 'fpt', dir: -1 });
  mode.value = 'AVG';
  page.value = 1;
}
const ariaSort = (key: SortKey) => (sort.key === key ? (sort.dir === -1 ? 'descending' : 'ascending') : 'none');

/** The tooltip of a column title, on hover and on keyboard focus; Esc closes it. Fixed to the window, so the table's own
    scroll box never cuts it off, and it follows its column when anything scrolls. */
const tip = reactive({ key: '', left: 0, bottom: 0 });
let tipHead: HTMLElement | null = null;
const TIP_MARGIN = 110;
function placeTip() {
  if (!tipHead) return;
  const box = tipHead.getBoundingClientRect();
  tip.left = Math.max(TIP_MARGIN, Math.min(window.innerWidth - TIP_MARGIN, box.left + box.width / 2));
  tip.bottom = window.innerHeight - box.top;
}
function showTip(key: string, e: Event) {
  tipHead = e.currentTarget as HTMLElement;
  tip.key = key;
  placeTip();
}
function hideTip() {
  tipHead = null;
  tip.key = '';
}
const tipEvents = (key: string) => ({
  mouseenter: (e: Event) => showTip(key, e),
  mouseleave: hideTip,
  focusin: (e: Event) => showTip(key, e),
  focusout: hideTip,
  keydown: (e: KeyboardEvent) => e.key === 'Escape' && hideTip(),
});
const tipStyle = computed(() => ({ left: `${tip.left}px`, bottom: `${tip.bottom}px` }));
onMounted(() => window.addEventListener('scroll', placeTip, { capture: true, passive: true }));
onBeforeUnmount(() => window.removeEventListener('scroll', placeTip, { capture: true }));

const short = (p: StatsPlayer) => (p.firstName ? `${p.firstName.charAt(0).toUpperCase()}. ${displayName(p.surname)}` : displayName(p.surname));
const numeric = (r: PlayerRow, key: ColKey): string => {
  if (key.startsWith('band:')) return String(r.bands[key.slice(5) as CoachBand] ?? '–');
  if (key === 'vpc') return fixed(r.vpc, 2);
  if (key === 'gp') return String(r.gp);
  if (key === 'min') return r.min === null ? '–' : minutesText(Math.round(r.min * 60));
  const v = r[key as keyof PlayerRow];
  return typeof v === 'number' ? fixed(v, WHOLE.has(key) ? 0 : 1) : '–';
};
</script>

<template>
  <!-- Two boxes: the filters, then the table. -->
  <div class="grid grid-cols-[minmax(0,1fr)] gap-4">
    <details class="slab group" :open="wide || undefined">
      <summary class="md:hidden list-none cursor-pointer flex items-center justify-between px-3 min-h-12 display font-bold text-lg">
        Filters<span aria-hidden="true" class="text-(--muted) group-open:rotate-180 transition-transform motion-reduce:transition-none">▾</span>
      </summary>
      <div class="p-3 md:p-4 grid gap-3">
        <div class="flex flex-wrap gap-3 items-end">
          <div class="grid gap-1">
            <label for="st-from" class="text-xs font-bold uppercase tracking-wider text-(--muted)">From</label>
            <select id="st-from" class="field rounded-lg !w-auto" :value="range.from" @change="setFrom">
              <option v-for="r in rounds" :key="r" :value="r">Round {{ r }}</option>
            </select>
          </div>
          <div class="grid gap-1">
            <label for="st-to" class="text-xs font-bold uppercase tracking-wider text-(--muted)">To</label>
            <select id="st-to" class="field rounded-lg !w-auto" :value="range.to" @change="setTo">
              <option v-for="r in rounds" :key="r" :value="r">Round {{ r }}</option>
            </select>
          </div>
          <div class="grid gap-1">
            <span id="st-mode-l" class="text-xs font-bold uppercase tracking-wider text-(--muted)">Stats type</span>
            <div class="flex gap-1" role="group" aria-labelledby="st-mode-l">
              <button type="button" class="chip rounded-lg px-4" :aria-pressed="mode === 'AVG'" title="Per game" @click="mode = 'AVG'">AVG</button>
              <button type="button" class="chip rounded-lg px-4" :aria-pressed="mode === 'TOT'" title="Totals" @click="mode = 'TOT'">TOT</button>
            </div>
          </div>
          <div class="grid gap-1">
            <span id="st-role-l" class="text-xs font-bold uppercase tracking-wider text-(--muted)">Role</span>
            <div class="flex gap-1" role="group" aria-labelledby="st-role-l">
              <button v-for="r in ROLES" :key="r" type="button" class="chip rounded-lg px-3" :aria-pressed="filters.role === r" @click="setRole(r)">{{ r === 'ALL' ? 'All' : r }}</button>
            </div>
          </div>
          <div class="grid gap-1">
            <label for="st-club" class="text-xs font-bold uppercase tracking-wider text-(--muted)">Club</label>
            <select id="st-club" v-model="filters.club" class="field rounded-lg !w-auto" @change="page = 1">
              <option value="">All clubs</option>
              <option v-for="c in clubs" :key="c.code" :value="c.code">{{ c.shortName }}</option>
            </select>
          </div>
          <div class="grid gap-1">
            <label for="st-avail" class="text-xs font-bold uppercase tracking-wider text-(--muted)">Availability</label>
            <select id="st-avail" v-model="filters.availability" class="field rounded-lg !w-auto" @change="page = 1">
              <option value="">All statuses</option>
              <option v-for="[value, label] in AVAILABILITY" :key="value" :value="value">{{ label }}</option>
            </select>
          </div>
        </div>
        <div class="flex flex-wrap gap-3 items-center">
          <label class="sr-only" for="st-q">Search players</label>
          <input id="st-q" v-model="filters.search" class="field rounded-lg md:!w-64" type="search" placeholder="Search by name" autocomplete="off" maxlength="40" @input="page = 1" />
          <label class="flex items-center gap-2 text-sm text-(--muted)">
            Max credits
            <input v-model.number="filters.maxPrice" type="range" min="4" max="30" step="0.5" class="w-28 accent-(--orange)" @input="page = 1" />
            <output class="num text-lg text-(--text) w-10">{{ fixed(filters.maxPrice) }}</output>
          </label>
          <label class="flex items-center gap-2 text-sm text-(--muted)">
            Min games
            <select v-model.number="filters.minGames" class="field rounded-lg !w-auto !min-h-10 text-(--text)" @change="page = 1">
              <option v-for="n in [0, 1, 3, 5, 10]" :key="n" :value="n">{{ n || 'Any' }}</option>
            </select>
          </label>
          <label class="flex items-center gap-2 text-sm text-(--muted) min-h-11 cursor-pointer">
            <input v-model="filters.activeOnly" type="checkbox" class="w-4 h-4 accent-(--orange)" @change="page = 1" /> Active players only
          </label>
          <button type="button" class="ml-auto text-sm text-(--orange) underline underline-offset-4 min-h-11 cursor-pointer" @click="reset">Reset filters</button>
          <span class="text-sm text-(--muted)" aria-live="polite">{{ list.length }} {{ filters.role === 'HC' ? 'coaches' : 'players' }}</span>
        </div>
      </div>
    </details>
    <div class="slab">
      <div ref="scrollBox" class="relative overflow-x-auto scroll-x max-h-[72vh]">
        <table class="w-full text-sm border-collapse">
          <caption class="sr-only">Player stats. Select a column heading to sort.</caption>
          <thead class="sticky top-0 z-20 bg-(--panel)">
            <tr class="text-left text-(--muted)">
              <th scope="col" class="hidden md:table-cell px-3 py-2 font-semibold w-10" v-on="tipEvents('rank')">
                RNK<ColumnTip v-if="tip.key === 'rank'" text="Rank" :style="tipStyle" />
              </th>
              <th scope="col" class="px-2 py-2 font-semibold sticky left-0 bg-(--panel) z-10" :aria-sort="ariaSort('name')" v-on="tipEvents('name')">
                <button id="sort-name" type="button" class="inline-flex items-center gap-1 min-h-9 cursor-pointer hover:text-(--text)" :class="{ 'text-(--orange)': sort.key === 'name' }" @click="sortBy('name')">
                  NAME<span aria-hidden="true" class="w-2">{{ sort.key === 'name' ? (sort.dir === -1 ? '↓' : '↑') : '' }}</span>
                </button>
                <ColumnTip v-if="tip.key === 'name'" text="Player name" :style="tipStyle" />
              </th>
              <th
                v-for="c in cols"
                :key="c.key"
                scope="col"
                class="px-3 py-2 font-semibold whitespace-nowrap text-center"
                :class="{ 'bg-(--panel-2)': c.key === 'fpt' }"
                :aria-sort="UNSORTABLE.has(c.key) ? undefined : ariaSort(c.key as SortKey)"
                v-on="tipEvents(c.key)"
              >
                <span v-if="UNSORTABLE.has(c.key)">{{ c.label }}</span>
                <button
                  v-else
                  :id="`sort-${c.key}`"
                  type="button"
                  :aria-describedby="tip.key === c.key ? 'column-tip' : undefined"
                  class="relative inline-flex items-center min-h-9 cursor-pointer hover:text-(--text)"
                  :class="{ 'text-(--orange)': sort.key === c.key }"
                  @click="sortBy(c.key as SortKey)"
                >
                  {{ c.label }}<span aria-hidden="true" class="absolute left-full">{{ sort.key === c.key ? (sort.dir === -1 ? '↓' : '↑') : '' }}</span>
                </button>
                <ColumnTip v-if="tip.key === c.key" :text="c.title" :style="tipStyle" />
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="!list.length">
              <td :colspan="cols.length + 2" class="px-4 py-8 text-center text-(--muted)">No players match these filters. Clear the search or raise the max credits.</td>
            </tr>
            <tr v-for="(r, i) in shown" :key="r.player.id" class="border-t border-(--line) hover:bg-(--panel-2)/60">
              <td class="hidden md:table-cell px-3 py-1.5 text-(--muted) tabular-nums">{{ offset + i + 1 }}</td>
              <th scope="row" class="px-2 py-1.5 whitespace-nowrap font-normal sticky left-0 bg-(--panel) z-10">
                <button type="button" class="flex items-center gap-2 text-left cursor-pointer hover:text-(--orange) min-h-9" @click="emit('open', r.player)">
                  <PlayerPhoto :url="r.player.headshotUrl" :label="r.player.position" size="xs" />
                  <span class="font-semibold">{{ short(r.player) }}</span>
                </button>
              </th>
              <td
                v-for="c in cols"
                :key="c.key"
                class="px-3 py-1.5 whitespace-nowrap text-center"
                :class="{
                  'tabular-nums': c.key !== 'fpt',
                  'num text-lg bg-(--panel-2)/60': c.key === 'fpt',
                  'text-(--orange)': c.key === 'fpt' && mode === 'AVG' && (r.fpt ?? 0) >= 15,
                  'text-(--good)': c.key === 'plus' && (r.plus ?? 0) > 0,
                  'text-(--bad)': c.key === 'plus' && (r.plus ?? 0) < 0,
                  'text-(--muted)': c.key === 'plus' && !r.plus,
                }"
              >
                <span v-if="c.key === 'pos'" class="display font-bold text-(--orange)">{{ r.player.position }}</span>
                <template v-else-if="c.key === 'club'">{{ clubTag(stats.clubs, r.player.club) }}</template>
                <FormSparkline v-else-if="c.key === 'trend'" class="inline-block" :values="r.trend" />
                <template v-else-if="c.key === 'plus'">{{ (r.plus ?? 0) > 0 ? '+' : '' }}{{ fixed(r.plus) }}</template>
                <template v-else>{{ numeric(r, c.key) }}</template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="p-3 flex flex-wrap items-center justify-between gap-3 border-t border-(--line)">
        <p class="text-xs text-(--muted)">
          FPT = PIR plus 10% of |PIR| on a win (coaches: their result band). PLUS = price change since the start of the season. Rounds {{ rounds[0] }}–{{
            rounds.at(-1)
          }}
          played so far.
        </p>
        <!-- aria-disabled, not disabled: the keyboard focus stays on the button at the first and last page. -->
        <nav v-if="pages > 1" aria-label="Table pages" class="flex items-center gap-1 shrink-0 mx-auto sm:mr-0">
          <template v-for="(group, g) in [PAGER_BEFORE, PAGER_AFTER]" :key="g">
            <p v-if="g" class="num text-lg min-w-14 text-center" aria-live="polite"><span class="sr-only">Page </span>{{ current }}<span class="text-(--muted)"><span aria-hidden="true">/</span><span class="sr-only"> of </span>{{ pages }}</span></p>
            <button
              v-for="b in group"
              :key="b.label"
              type="button"
              class="btn btn-ghost !min-h-11 !px-0 w-11 grid place-items-center aria-disabled:opacity-40 aria-disabled:cursor-not-allowed"
              :aria-label="b.label"
              :title="b.label"
              :aria-disabled="b.to() < 1 || b.to() > pages || b.to() === current"
              @click="goTo(b.to())"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path :d="b.path" /></svg>
            </button>
          </template>
        </nav>
      </div>
    </div>
  </div>
</template>
