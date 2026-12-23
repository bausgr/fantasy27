<!--
  A starter on the court: photo with the injury and hot badges (top left, only when they apply), the captain mark
  (beside it, right) and × sell (top right). Drag it onto another slot to swap (see useDragSlots). Under it the name plate: his Round points ("23.4 FPT") once he
  has some, otherwise the price and the Turn with home/away and opponent. Empty: a slot to fill.
-->
<script setup lang="ts">
import type { Position, Slot } from '@shared/team-rules';
import type { MarketFixture, TeamPlayerView } from '@shared/userteams';
import FixtureTag from '~/components/team/FixtureTag.vue';
import HotBadge from '~/components/team/HotBadge.vue';
import InjuryBadge from '~/components/team/InjuryBadge.vue';
import PlayerPhoto from '~/components/team/PlayerPhoto.vue';
import { formatScore } from '~/utils/game';
import { POSITION_NAME, fullName, shortName } from '~/utils/team';

defineProps<{
  /** The squad slot (named "place": "slot" is reserved in templates). */
  place: Slot;
  player: TeamPlayerView | undefined;
  captain: boolean;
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
  /** His Round points so far (null: none yet, the price shows instead); undefined: no points shown. */
  score?: { points: number | null; dnp: boolean };
  /** Smaller photo and name plate, for the builder's low court. */
  compact?: boolean;
}>();
const hasPoints = (score: { points: number | null; dnp: boolean } | undefined) => !!score && (score.dnp || score.points !== null);
const emit = defineEmits<{ open: [player: TeamPlayerView]; sell: [player: TeamPlayerView]; find: [position: Position] }>();
</script>

<template>
  <div v-if="!player" class="flex flex-col items-center gap-1" :class="{ 'token-target': target, 'token-over': over }" :data-slot="place.slot">
    <button
      type="button"
      :disabled="!canTrade"
      class="rounded-full border-2 border-dashed border-(--muted)/60 grid place-items-center display font-bold text-(--muted) hover:border-(--orange) hover:text-(--text) cursor-pointer disabled:cursor-not-allowed"
      :class="compact ? 'w-14 h-14 text-xl' : 'w-16 h-16 sm:w-20 sm:h-20 text-2xl'"
      :aria-label="`Empty ${POSITION_NAME[place.position]} slot: find a ${POSITION_NAME[place.position]}`"
      @click="emit('find', place.position)"
    >
      {{ place.position }}
    </button>
    <span class="text-xs text-(--muted) bg-(--ink)/80 px-2">Empty</span>
  </div>
  <div v-else class="flex flex-col items-center" :class="[compact ? 'w-[104px] sm:w-[124px]' : 'w-[112px] sm:w-[150px]', { 'token-picked': picked, 'token-target': target, 'token-over': over, 'token-grab': canEdit && !played }]" :data-slot="place.slot">
    <div class="relative">
      <button
        type="button"
        class="block rounded-full overflow-hidden ring-2 cursor-pointer"
        :class="captain ? 'ring-(--orange)' : 'ring-(--text)/40'"
        :aria-label="`Open ${fullName(player)} player card`"
        @click="emit('open', player)"
      >
        <PlayerPhoto :url="player.headshotUrl" :label="place.position" :size="compact ? 'court' : 'lg'" />
      </button>
      <span v-if="captain" class="absolute left-full ml-1 bg-(--orange) text-(--on-orange) text-xs font-extrabold grid place-items-center rounded-full ring-2 ring-(--ink)" :class="compact ? 'bottom-0.5 w-5 h-5' : 'bottom-1 w-6 h-6'" aria-label="Captain">C</span>
      <span v-if="(player.availabilityStatus !== 'READY' && place.position !== 'HC') || player.hot" class="absolute -top-1.5 -left-2.5 flex flex-col gap-0.5">
        <InjuryBadge v-if="player.availabilityStatus !== 'READY' && place.position !== 'HC'" :status="player.availabilityStatus" :label="player.availability" />
        <HotBadge v-if="player.hot" />
      </span>
      <button
        v-if="canTrade"
        type="button"
        class="sell-x absolute -top-1.5 -right-2.5 rounded-full grid place-items-center cursor-pointer"
        :class="compact ? 'w-6 h-6' : 'w-7 h-7'"
        :aria-label="`Sell ${shortName(player)} for ${player.price?.toFixed(1) ?? '–'} credits`"
        @click="emit('sell', player)"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>
    <!-- The plate opens the card too, for the pointer only: the photo is the button for the keyboard and screen readers. -->
    <div class="mt-1 w-full bg-(--ink) tag cursor-pointer" data-testid="token-plate" @click="emit('open', player)">
      <p class="display font-bold text-sm leading-tight px-2 py-0.5 truncate border-b-2 border-(--orange)/70" :class="{ 'sm:text-base': !compact }"><span class="text-(--orange)">{{ place.position }}</span> {{ shortName(player) }}</p>
      <p v-if="hasPoints(score)" class="flex items-baseline justify-center gap-1 px-2 py-0.5" data-testid="token-points">
        <span class="sr-only">Round points: </span>
        <span class="num text-xl leading-none" :class="{ 'sm:text-2xl': !compact }">{{ score!.dnp ? 'DNP' : formatScore(score!.points!) }}</span>
        <span v-if="!score!.dnp" class="text-[10px] font-bold tracking-wider text-(--muted)" aria-hidden="true">FPT</span>
      </p>
      <div v-else class="grid grid-cols-2 text-center leading-tight py-0.5">
        <span class="flex flex-col items-center">
          <span class="num text-sm sm:text-base">{{ player.price?.toFixed(1) ?? '–' }}</span>
          <span class="text-[10px] font-bold tracking-wider text-(--muted)"><span aria-hidden="true">CR</span><span class="sr-only">credits</span></span>
        </span>
        <span class="flex flex-col items-center justify-center border-l border-(--line) text-[10px] sm:text-[11px] text-(--muted)">
          <template v-if="played">Played</template>
          <FixtureTag v-else :fixtures="fixtures" stacked :size="11" />
        </span>
      </div>
    </div>
  </div>
</template>
