<!-- A 6th man, bench player or head coach row: photo with the injury badge (only when not Ready), name, hot badge, availability line, price and next game, his Round points once he has some, then Sell. Drag it onto another slot to swap (see useDragSlots). -->
<script setup lang="ts">
import type { Position, Slot } from '@shared/team-rules';
import type { MarketFixture, TeamPlayerView } from '@shared/userteams';
import AvailabilityLine from '~/components/team/AvailabilityLine.vue';
import FixtureTag from '~/components/team/FixtureTag.vue';
import HotBadge from '~/components/team/HotBadge.vue';
import InjuryBadge from '~/components/team/InjuryBadge.vue';
import PlayerPhoto from '~/components/team/PlayerPhoto.vue';
import { formatScore } from '~/utils/game';
import { POSITION_NAME, fullName, shortName } from '~/utils/team';

defineProps<{
  /** The squad slot (named "place": "slot" is reserved in templates). */
  place: Slot;
  label: string;
  player: TeamPlayerView | undefined;
  played: boolean;
  /** This player is being dragged. */
  picked: boolean;
  /** A dragged player can be dropped here. */
  target: boolean;
  /** A dragged player is over this slot, and can be dropped here. */
  over?: boolean;
  canTrade: boolean;
  canEdit: boolean;
  fixtures: MarketFixture[] | undefined;
  /** His Round points so far (null: none yet); undefined: no points shown. */
  score?: { points: number | null; dnp: boolean };
}>();
const hasPoints = (score: { points: number | null; dnp: boolean } | undefined) => !!score && (score.dnp || score.points !== null);
const emit = defineEmits<{ open: [player: TeamPlayerView]; sell: [player: TeamPlayerView]; find: [position: Position] }>();
</script>

<template>
  <!-- Empty: the same dashed circle as on the court. -->
  <li v-if="!player" class="flex flex-col items-center justify-center gap-1" :class="{ 'token-target': target, 'token-over': over }" :data-slot="place.slot">
    <button
      type="button"
      :disabled="!canTrade"
      class="w-14 h-14 sm:w-16 sm:h-16 rounded-full border-2 border-dashed border-(--muted)/60 grid place-items-center display font-bold text-xl text-(--muted) hover:border-(--orange) hover:text-(--text) cursor-pointer disabled:cursor-not-allowed"
      :aria-label="`${label}, empty ${POSITION_NAME[place.position]} slot: find a ${POSITION_NAME[place.position]}`"
      @click="emit('find', place.position)"
    >
      {{ place.position }}
    </button>
    <span class="text-xs text-(--muted) bg-(--ink)/80 px-2">Empty</span>
  </li>
  <!-- A click anywhere in the row opens the card (the inner button's click bubbles up here), except on ×. -->
  <li v-else class="cursor-pointer relative flex items-center gap-2 min-h-16 px-3 py-2 reserve-warm" :class="{ 'token-picked': picked, 'token-target': target, 'token-over': over, 'token-grab': canEdit && !played && place.role !== 'COACH' }" :data-slot="place.slot" @click="emit('open', player)">
    <button type="button" class="flex items-center flex-1 min-w-0 gap-3 text-left cursor-pointer">
      <span class="sr-only">{{ `Open player card: ${fullName(player)}, ` }}</span>
      <span class="relative shrink-0">
        <PlayerPhoto :url="player.headshotUrl" :crest="place.position === 'HC' ? player.crestUrl : null" :label="place.position" size="sm" />
        <InjuryBadge v-if="player.availabilityStatus !== 'READY' && place.position !== 'HC'" class="absolute -top-0.5 -left-0.5 !w-3.5 !h-3.5" :status="player.availabilityStatus" :label="player.availability" />
      </span>
      <span class="min-w-0 flex-1">
        <span class="flex items-center gap-1.5 font-semibold min-w-0">
          <span class="text-(--orange) display">{{ place.position }}</span> <span class="truncate">{{ shortName(player) }}</span><HotBadge v-if="player.hot" small />
        </span>
        <AvailabilityLine v-if="place.position !== 'HC'" class="w-full" :aria-hidden="player.availabilityStatus !== 'READY' || undefined" :status="player.availabilityStatus" :label="player.availability" />
        <span class="flex items-center gap-2 text-xs text-(--muted)">
          <span class="text-(--text) font-semibold">{{ player.price?.toFixed(1) ?? '–' }} cr</span>
          <template v-if="played">Played</template>
          <FixtureTag v-else :fixtures="fixtures" />
        </span>
      </span>
    </button>
    <span v-if="hasPoints(score)" class="flex flex-col items-end leading-none w-14" data-testid="row-points">
      <span class="sr-only">Round points: </span>
      <span class="num text-xl">{{ score!.dnp ? 'DNP' : formatScore(score!.points!) }}</span>
      <span v-if="!score!.dnp" class="text-[10px] font-bold tracking-wider text-(--muted)" aria-hidden="true">FPT</span>
    </span>
    <button
      v-if="canTrade"
      type="button"
      class="sell-x w-8 h-8 grid place-items-center cursor-pointer shrink-0"
      :aria-label="`Sell ${shortName(player)} for ${player.price?.toFixed(1) ?? '–'} credits`"
      @click.stop="emit('sell', player)"
    >
      <span class="sell-x-mark"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></span>
    </button>
  </li>
</template>
