<!-- Statistics Centre › Difficulty: each club's next 5 Rounds, every opponent with the FPT it allows per game to guards,
     forwards or centers, in five bands (Chris, 2026-12-24: dark red = very hard, light red, light grey = average, light
     green, dark green = very easy). The number and an sr-only band name are in every cell, so colour is never the only
     cue; text at least 5.3:1 on every band. An opponent that hasn't played yet has no number and no band. -->
<script setup lang="ts">
import { computed, ref } from 'vue';
import TeamCrest from '~/components/home/TeamCrest.vue';
import { clubTag, difficulty, DIFFICULTY_BANDS, fixed, type DifficultyBand, type FieldPosition, type StatsIndex } from '~/utils/stats';

const props = defineProps<{ stats: StatsIndex }>();

const POSITIONS: { key: FieldPosition; label: string; plural: string }[] = [
  { key: 'G', label: 'Guards', plural: 'guards' },
  { key: 'F', label: 'Forwards', plural: 'forwards' },
  { key: 'C', label: 'Centers', plural: 'centers' },
];
const BAND_CLASS: Record<DifficultyBand, string> = {
  'Very hard': 'bg-[#a52a2a] text-(--text)',
  Hard: 'bg-[#f28b82] text-(--ink)',
  Average: 'bg-[#b4b4b4] text-(--ink)',
  Easy: 'bg-[#8fdc9b] text-(--ink)',
  'Very easy': 'bg-[#1b7038] text-(--text)',
};
const NO_BAND = 'bg-(--panel-2) text-(--text)';

const pos = ref<FieldPosition>('G');
const posName = computed(() => POSITIONS.find((p) => p.key === pos.value)!.plural);
const view = computed(() => difficulty(props.stats, pos.value));
/** The 3 easiest runs and the 3 hardest (hardest first), without a club in both. Empty before the first games. */
const runs = computed(() => {
  const rated = view.value.rows.filter((r) => r.run !== null);
  return [
    { key: 'easy', title: 'Best', rows: rated.slice(0, 3), edge: 'border-[#8fdc9b]', number: 'text-[#8fdc9b]' },
    { key: 'hard', title: 'Toughest', rows: rated.slice(3).slice(-3).reverse(), edge: 'border-[#e5383b]', number: 'text-[#e5383b]' },
  ].filter((g) => g.rows.length);
});
const roundsText = computed(() => {
  const { rounds } = view.value;
  return rounds.length > 1 ? `Rounds ${rounds[0]} to ${rounds.at(-1)}` : `Round ${rounds[0]}`;
});
const name = (code: string) => props.stats.clubs.get(code)?.shortName ?? code;
const crest = (code: string) => props.stats.clubs.get(code)?.crestUrl ?? null;
</script>

<template>
  <div>
    <div class="flex flex-wrap items-end justify-between gap-4 mb-5">
      <div class="grid gap-1">
        <span id="dpos-l" class="text-xs font-bold uppercase tracking-wider text-(--muted)">Position</span>
        <div class="flex gap-1" role="group" aria-labelledby="dpos-l">
          <button v-for="p in POSITIONS" :key="p.key" type="button" class="chip tag px-4" :aria-pressed="pos === p.key" @click="pos = p.key">{{ p.label }}</button>
        </div>
      </div>
      <p class="text-sm text-(--muted) max-w-[60ch]">
        Each cell is the opponent and the FPT it allows per game to {{ posName }} this season<template v-if="view.leagueAverage !== null"> (League Average: <strong class="font-bold">{{ fixed(view.leagueAverage) }}</strong>)</template>. More allowed = an
        easier game for your {{ posName }}.
      </p>
    </div>
    <p v-if="!view.rounds.length" class="slab rounded-[10px] p-6 text-(--muted)">No games to come this season.</p>
    <template v-else>
      <section v-for="g in runs" :key="g.key" :aria-labelledby="`${g.key}-h`" class="mb-8">
        <h2 :id="`${g.key}-h`" class="display font-bold text-2xl mb-3">{{ g.title }} upcoming games for {{ posName }}, {{ roundsText }}</h2>
        <ol class="grid gap-2 md:grid-cols-3">
          <li v-for="(r, i) in g.rows" :key="r.club" class="flex items-center gap-3 bg-(--panel) rounded-[10px] border-l-4 px-3 py-2.5" :class="g.edge">
            <span class="display font-normal text-3xl w-6" :class="g.number" aria-hidden="true">{{ i + 1 }}</span>
            <TeamCrest :code="clubTag(stats.clubs, r.club)" :url="crest(r.club)" />
            <span class="min-w-0 flex-1">
              <span class="block display font-normal text-xl truncate">{{ name(r.club) }}</span>
              <span class="block text-sm text-(--muted)">Next opponents allow <strong class="font-bold">{{ fixed(r.run) }}</strong> FPT per game to {{ posName }}</span>
            </span>
          </li>
        </ol>
      </section>
      <section aria-labelledby="grid-h">
        <h2 id="grid-h" class="sr-only">Fixture difficulty for {{ posName }}</h2>
        <ul class="text-sm text-(--muted) flex flex-wrap sm:justify-end gap-3 mb-3" aria-label="Legend">
          <li v-for="b in DIFFICULTY_BANDS" :key="b" class="inline-flex items-center gap-1.5"><span class="w-3 h-3 rounded-sm" :class="BAND_CLASS[b]" aria-hidden="true"></span>{{ b }}</li>
          <li>@ = away</li>
        </ul>
        <div class="slab rounded-[10px] relative overflow-x-auto scroll-x">
          <table class="w-full text-sm border-collapse">
            <caption class="sr-only">Opponents of each club in the next {{ view.rounds.length }} Rounds, with the FPT each allows per game to {{ posName }}</caption>
            <thead>
              <tr class="text-left text-(--muted) uppercase">
                <th scope="col" class="px-3 py-2 font-semibold sticky left-0 bg-(--panel) z-10">Team</th>
                <th v-for="rd in view.rounds" :key="rd" scope="col" class="px-1 py-2 font-semibold text-center display text-base">R{{ rd }}</th>
                <th scope="col" class="px-3 py-2 font-semibold text-right">Average</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in view.rows" :key="r.club" class="border-t border-(--line)">
                <th scope="row" class="px-3 py-1.5 font-normal sticky left-0 bg-(--panel) z-10">
                  <span class="flex items-center gap-2 whitespace-nowrap">
                    <TeamCrest :code="clubTag(stats.clubs, r.club)" :url="crest(r.club)" size="w-6 h-6" />
                    <span class="display font-bold text-base">{{ name(r.club) }}</span>
                  </span>
                </th>
                <td v-for="(c, i) in r.cells" :key="i" class="px-1 py-1">
                  <span v-if="!c" class="block text-center text-(--muted)">–</span>
                  <span v-else class="block text-center rounded-md py-1 min-w-16" :class="c.band ? BAND_CLASS[c.band] : NO_BAND">
                    <span class="display font-bold text-[17px] block leading-tight">{{ c.home ? '' : '@' }}{{ clubTag(stats.clubs, c.opponent) }}</span>
                    <span class="text-[13px] font-bold tabular-nums">{{ fixed(c.allowed) }}</span>
                    <span class="sr-only">, {{ c.home ? 'home' : 'away' }}, {{ c.band?.toLowerCase() ?? 'no games yet' }}</span>
                  </span>
                </td>
                <td class="px-3 text-right num text-lg">{{ fixed(r.run) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
  </div>
</template>
