<!-- One game of the Schedule as a scorebug (final score, or tip-off / TBC), with "Show key players": each side's 3 best
     FPT of that game once played, else the club's 3 best season averages. -->
<script setup lang="ts">
import { computed } from 'vue';
import type { ScheduleGame, StatsClub } from '@shared/stats';
import TeamCrest from '~/components/home/TeamCrest.vue';
import PlayerPhoto from '~/components/team/PlayerPhoto.vue';
import { formatDay, formatTime } from '~/utils/game';
import { displayName } from '~/utils/team';
import { clubTag, fixed, keyPlayers, type StatsIndex } from '~/utils/stats';

const props = defineProps<{
  game: ScheduleGame;
  clubs: Map<string, StatsClub>;
  /** Null while the stats load: no key players yet. */
  stats: StatsIndex | null;
  averages: Map<number, number>;
}>();

const final = computed(() => props.game.played && props.game.homeScore !== null && props.game.awayScore !== null);
const homeWon = computed(() => (final.value ? props.game.homeScore! > props.game.awayScore! : null));
const off = computed(() => (props.game.outcome === 'POSTPONED' ? 'Postponed' : props.game.outcome === 'CANCELLED' ? 'Cancelled' : ''));
const name = (code: string) => props.clubs.get(code)?.shortName ?? code;
const overtime = computed(() => (props.game.overtimes > 1 ? `${props.game.overtimes}OT` : props.game.overtimes === 1 ? 'OT' : ''));
const label = computed(() => {
  const g = props.game;
  if (final.value) return `${name(g.home)} ${g.homeScore}, ${name(g.away)} ${g.awayScore}, final${overtime.value ? ` after ${overtime.value}` : ''}`;
  if (off.value) return `${name(g.home)} against ${name(g.away)}, ${off.value.toLowerCase()}`;
  if (!g.tipOffAt || !g.confirmed) return `${name(g.home)} against ${name(g.away)}, time to be confirmed`;
  return `${name(g.home)} against ${name(g.away)}, ${formatDay(g.tipOffAt)} at ${formatTime(g.tipOffAt)}`;
});
const sides = computed(() =>
  props.stats
    ? [props.game.home, props.game.away].map((club) => ({ club, players: keyPlayers(props.stats!, props.game.code, club, props.averages) }))
    : [],
);
// On phones the FPT label is shown once above both lists (a row has no room for it).
const fptLabel = computed(() => {
  const first = sides.value.flatMap((s) => s.players)[0];
  return first ? (first.played ? 'FPT in this game' : 'Average FPT this season') : '';
});
const short = (first: string, surname: string) => (first ? `${first.charAt(0).toUpperCase()}. ${displayName(surname)}` : displayName(surname));
</script>

<template>
  <li class="bg-(--panel) border-l-4 px-3 py-2" :class="final || off ? 'border-(--line)' : 'border-(--orange)'">
    <p class="sr-only">{{ label }}</p>
    <div class="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3" aria-hidden="true">
      <span class="flex items-center gap-3 min-w-0">
        <TeamCrest :code="clubTag(clubs, game.home)" :url="clubs.get(game.home)?.crestUrl ?? null" />
        <span class="display font-bold text-lg leading-tight truncate" :class="{ 'text-(--muted)': homeWon === false }">
          <span class="sm:hidden">{{ clubTag(clubs, game.home) }}</span><span class="hidden sm:inline">{{ name(game.home) }}</span>
        </span>
      </span>
      <span class="text-center min-w-20 bg-(--ink) rounded-md px-2 py-1">
        <template v-if="final">
          <span class="num text-2xl">{{ game.homeScore }}<span class="text-(--muted) mx-1">-</span>{{ game.awayScore }}</span>
          <span class="block text-[11px] text-(--muted)">Final{{ overtime ? ` · ${overtime}` : '' }}</span>
        </template>
        <template v-else-if="off">
          <span class="display font-bold text-lg">{{ off }}</span>
        </template>
        <template v-else>
          <span class="num text-2xl">{{ game.tipOffAt && game.confirmed ? formatTime(game.tipOffAt) : 'TBC' }}</span>
          <span v-if="game.tipOffAt" class="block text-[11px] text-(--muted)">{{ formatDay(game.tipOffAt, { weekday: 'short', day: 'numeric' }) }}</span>
        </template>
      </span>
      <span class="flex items-center gap-3 min-w-0 flex-row-reverse text-right">
        <TeamCrest :code="clubTag(clubs, game.away)" :url="clubs.get(game.away)?.crestUrl ?? null" />
        <span class="display font-bold text-lg leading-tight truncate" :class="{ 'text-(--muted)': homeWon === true }">
          <span class="sm:hidden">{{ clubTag(clubs, game.away) }}</span><span class="hidden sm:inline">{{ name(game.away) }}</span>
        </span>
      </span>
    </div>
    <details v-if="sides.length" class="group">
      <summary class="cursor-pointer text-sm text-(--muted) hover:text-(--text) py-1 list-none flex items-center justify-center min-h-9">
        <span class="group-open:hidden">Show key players</span><span class="hidden group-open:inline">Hide key players</span>
        <span class="sr-only">, {{ name(game.home) }} against {{ name(game.away) }}</span>
      </summary>
      <p v-if="fptLabel" class="sm:hidden text-[11px] text-(--muted) text-center pb-1" aria-hidden="true">{{ fptLabel }}</p>
      <div class="grid grid-cols-2 gap-3 pt-1 pb-1">
        <ul v-for="s in sides" :key="s.club" class="grid gap-1 content-start min-w-0" :aria-label="`${name(s.club)} key players`">
          <li v-for="k in s.players" :key="k.player.id" class="flex items-center gap-2 min-w-0 bg-(--ink) px-2 py-1.5">
            <PlayerPhoto :url="k.player.headshotUrl" :label="k.player.position" size="xs" />
            <span class="flex-1 min-w-0 truncate text-sm">{{ short(k.player.firstName, k.player.surname) }}</span>
            <span class="num text-lg">{{ fixed(k.fpt) }}</span>
            <span class="text-[11px] text-(--muted) w-12 max-sm:sr-only">{{ k.played ? 'FPT' : 'avg FPT' }}</span>
          </li>
          <li v-if="!s.players.length" class="text-sm text-(--muted) px-2 py-1.5">No stats yet.</li>
        </ul>
      </div>
    </details>
  </li>
</template>
