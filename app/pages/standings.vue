<script setup lang="ts">
// Standings: the regular season from the played games (src/game/standings.ts), with the EuroLeague tie-break.
// 1st–6th go to the Playoffs, 7th–10th to the Play-in.
import { computed } from 'vue';
import type { StandingsResponse, WinLoss } from '@shared/stats';
import TeamCrest from '~/components/home/TeamCrest.vue';
import { usePublicContent } from '~/composables/usePublicContent';
import { clubTag } from '~/utils/stats';

definePageMeta({ layout: 'app' });
useHead({ title: 'Standings' });

const { data, loading, error } = usePublicContent<StandingsResponse>(() => '/api/public/standings');
const clubs = computed(() => new Map((data.value?.clubs ?? []).map((c) => [c.code, c])));

const COLUMNS = [
  ['GP', 'Games played'],
  ['W', 'Wins'],
  ['L', 'Losses'],
  ['Win%', 'Win percentage'],
  ['PTS+', 'Points scored'],
  ['PTS-', 'Points allowed'],
  ['+/-', 'Point difference'],
  ['H', 'Home record'],
  ['A', 'Away record'],
  ['OT', 'Record in overtime games'],
  ['L10', 'Last 10 games'],
  ['Streak', 'Current streak'],
] as const;

const season = computed(() => {
  const code = data.value?.season;
  return code ? `${code.slice(1)}-${String(Number(code.slice(1)) + 1).slice(2)}` : '';
});
/** The zone in words, for screen readers (the border colour shows it to everyone else). */
const zoneName = (rank: number) => (rank <= 6 ? 'Playoffs' : rank <= 10 ? 'Play-in' : '');
const zone = (rank: number) => (rank <= 6 ? 'border-(--orange)' : rank <= 10 ? 'border-[#f2d16b]' : 'border-transparent');
const record = (r: WinLoss) => `${r.w}-${r.l}`;
const pct = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}%`;
</script>

<template>
  <div class="mx-auto max-w-[1200px] px-4 md:px-6 py-8">
    <div class="flex flex-wrap items-end justify-between gap-3 mb-5">
      <h1 class="display font-bold text-4xl md:text-5xl leading-none">Standings</h1>
      <p v-if="data" class="text-(--muted)">
        EuroLeague regular season {{ season }}<template v-if="data.afterRound"> after Round {{ data.afterRound }}</template>
      </p>
    </div>
    <p v-if="error" role="alert" class="slab p-6 text-(--bad) font-semibold">{{ error }}</p>
    <p v-else-if="loading && !data" role="status" class="slab p-6 text-(--muted)">Loading the standings…</p>
    <template v-else-if="data">
      <div class="slab relative overflow-x-auto scroll-x" tabindex="0" role="region" aria-label="Standings table, scrolls sideways">
        <table class="w-full text-sm border-collapse">
          <caption class="sr-only">
            EuroLeague standings: games played, wins, losses, win percentage, points for and against, home, away and overtime records, last 10 games, streak
          </caption>
          <thead>
            <tr class="text-left text-(--muted)">
              <th scope="col" class="px-3 py-2 w-10">#</th>
              <th scope="col" class="px-3 py-2 sticky left-0 bg-(--panel) z-10">Club</th>
              <th v-for="[abbr, title] in COLUMNS" :key="abbr" scope="col" class="px-2 py-2 text-right whitespace-nowrap">
                <abbr :title="title" class="no-underline">{{ abbr }}</abbr>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in data.rows" :key="r.club" class="border-t border-(--line) hover:bg-(--panel-2)/60">
              <td class="px-3 py-2 border-l-4 num text-lg" :class="zone(r.rank)">{{ r.rank }}<span v-if="zoneName(r.rank)" class="sr-only">, {{ zoneName(r.rank) }}</span></td>
              <th scope="row" class="px-3 py-2 font-normal sticky left-0 bg-(--panel) z-10">
                <span class="flex items-center gap-2 whitespace-nowrap">
                  <TeamCrest :code="clubTag(clubs, r.club)" :url="clubs.get(r.club)?.crestUrl ?? null" size="w-7 h-7" />
                  <span class="display font-bold text-base">{{ clubs.get(r.club)?.shortName ?? r.club }}</span>
                </span>
              </th>
              <td class="px-2 text-right tabular-nums">{{ r.played }}</td>
              <td class="px-2 text-right tabular-nums font-semibold">{{ r.wins }}</td>
              <td class="px-2 text-right tabular-nums">{{ r.losses }}</td>
              <td class="px-2 text-right tabular-nums">{{ pct(r.winPct) }}</td>
              <td class="px-2 text-right tabular-nums">{{ r.pointsFor }}</td>
              <td class="px-2 text-right tabular-nums">{{ r.pointsAgainst }}</td>
              <td class="px-2 text-right tabular-nums" :class="{ 'text-(--good)': r.diff > 0, 'text-(--bad)': r.diff < 0 }">{{ r.diff > 0 ? '+' : '' }}{{ r.diff }}</td>
              <td class="px-2 text-right tabular-nums">{{ record(r.home) }}</td>
              <td class="px-2 text-right tabular-nums">{{ record(r.away) }}</td>
              <td class="px-2 text-right tabular-nums" :class="{ 'text-(--muted)': !r.overtime.w && !r.overtime.l }">
                {{ r.overtime.w || r.overtime.l ? record(r.overtime) : '–' }}
              </td>
              <td class="px-2 text-right tabular-nums">{{ record(r.last10) }}</td>
              <td class="px-3 text-right">
                <span
                  v-if="r.streak"
                  class="display font-bold px-1.5"
                  :class="r.streak.startsWith('W') ? 'bg-[#1c3a22] text-[#9fe8ad]' : 'bg-[#4a1d16] text-[#ffb8aa]'"
                ><span aria-hidden="true">{{ r.streak }}</span><span class="sr-only">{{ r.streak.startsWith('W') ? 'Won' : 'Lost' }} {{ r.streak.slice(1) }} in a row</span></span>
                <span v-else class="text-(--muted)">–</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <ul class="flex flex-wrap gap-x-6 gap-y-2 mt-3 text-sm text-(--muted)">
        <li class="flex items-center gap-2"><span class="w-1 h-5 bg-(--orange)" aria-hidden="true"></span>1st to 6th: Playoffs</li>
        <li class="flex items-center gap-2"><span class="w-1 h-5 bg-[#f2d16b]" aria-hidden="true"></span>7th to 10th: Play-in</li>
        <li>Ties: head-to-head wins among the tied clubs, then head-to-head point difference, then overall point difference, then points scored.</li>
      </ul>
    </template>
  </div>
</template>
