<!-- Schedule › Difficulty: each club's next 5 Rounds, every opponent with the FPT it allows per game to guards,
     forwards or centers, in five bands (red = hard, grey = average, blue = easy). The number and an sr-only band name
     are in every cell, so colour is never the only cue. Colours checked with the dataviz validator: each arm one hue
     with stepped lightness, text at least 5.5:1 on every band. -->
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
  'Very hard': 'bg-[#eb6263] text-(--ink)',
  Hard: 'bg-[#8a3536] text-(--text)',
  Average: 'bg-[#383838] text-(--text)',
  Easy: 'bg-[#22579a] text-(--text)',
  'Very easy': 'bg-[#338ced] text-(--ink)',
};

const pos = ref<FieldPosition>('G');
const posName = computed(() => POSITIONS.find((p) => p.key === pos.value)!.plural);
const view = computed(() => difficulty(props.stats, pos.value));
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
        Each cell is the opponent and the FPT it allows per game to {{ posName }} this season (league average {{ fixed(view.leagueAverage) }}). More allowed = an
        easier game for your {{ posName }}.
      </p>
    </div>
    <p v-if="!view.rounds.length" class="slab p-6 text-(--muted)">No games to come this season.</p>
    <template v-else>
      <section aria-labelledby="easy-h" class="mb-8">
        <h2 id="easy-h" class="display font-bold text-2xl mb-3">
          Easiest runs for {{ posName }}, Rounds {{ view.rounds[0] }} to {{ view.rounds.at(-1) }}
        </h2>
        <ol class="grid gap-2 md:grid-cols-3">
          <li v-for="(r, i) in view.rows.slice(0, 3)" :key="r.club" class="flex items-center gap-3 bg-(--panel) border-l-4 border-(--orange) px-3 py-2.5">
            <span class="num text-3xl text-(--orange) w-6" aria-hidden="true">{{ i + 1 }}</span>
            <TeamCrest :code="clubTag(stats.clubs, r.club)" :url="crest(r.club)" />
            <span class="min-w-0 flex-1">
              <span class="block display font-bold text-lg truncate">{{ name(r.club) }}</span>
              <span class="block text-xs text-(--muted)">Opponents allow {{ fixed(r.run) }} FPT per game to {{ posName }}</span>
            </span>
          </li>
        </ol>
      </section>
      <section aria-labelledby="grid-h">
        <div class="flex flex-wrap items-baseline justify-between gap-2 mb-3">
          <h2 id="grid-h" class="display font-bold text-2xl">Fixture difficulty for {{ posName }}</h2>
          <ul class="text-sm text-(--muted) flex flex-wrap gap-3" aria-label="Legend">
            <li v-for="b in DIFFICULTY_BANDS" :key="b" class="inline-flex items-center gap-1.5"><span class="w-3 h-3" :class="BAND_CLASS[b]" aria-hidden="true"></span>{{ b }}</li>
            <li>@ = away</li>
          </ul>
        </div>
        <div class="slab relative overflow-x-auto scroll-x">
          <table class="w-full text-sm border-collapse">
            <caption class="sr-only">Opponents of each club in the next {{ view.rounds.length }} Rounds, with the FPT each allows per game to {{ posName }}</caption>
            <thead>
              <tr class="text-left text-(--muted)">
                <th scope="col" class="px-3 py-2 font-semibold sticky left-0 bg-(--panel) z-10">Club</th>
                <th v-for="rd in view.rounds" :key="rd" scope="col" class="px-1 py-2 font-semibold text-center display text-base">R{{ rd }}</th>
                <th scope="col" class="px-3 py-2 font-semibold text-right">Run average</th>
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
                  <span v-else class="block text-center py-1 min-w-16" :class="BAND_CLASS[c.band]">
                    <span class="display font-bold block leading-tight">{{ c.home ? '' : '@' }}{{ clubTag(stats.clubs, c.opponent) }}</span>
                    <span class="text-[11px] tabular-nums">{{ fixed(c.allowed) }}</span>
                    <span class="sr-only">, {{ c.home ? 'home' : 'away' }}, {{ c.band.toLowerCase() }}</span>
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
