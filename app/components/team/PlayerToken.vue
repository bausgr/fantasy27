<!--
  A player's slot, on the court and (builder) in the 6th man, coach and bench area: photo (a coach: the club's crest) with the injury and hot badges (top left, only when they apply), the captain mark
  (beside it, right) and × sell (top right). Drag it onto another slot to swap (see useDragSlots). Under it the name plate: his Round points ("23.4 FPT") once his
  game has tipped off (0 until he has some), otherwise the price and the Turn with home/away and opponent. Empty: a slot to fill.
-->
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
  player: TeamPlayerView | undefined;
  captain: boolean;
  /** He can be picked up and dragged to another slot. */
  movable?: boolean;
  /** This player is being dragged. */
  picked: boolean;
  /** A dragged player can be dropped here. */
  target: boolean;
  /** A dragged player is over this slot, and can be dropped here. */
  over?: boolean;
  canTrade: boolean;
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
      :class="compact ? 'w-12 h-12 sm:w-14 sm:h-14 text-lg' : 'w-16 h-16 sm:w-20 sm:h-20 text-2xl'"
      :aria-label="`Empty ${POSITION_NAME[place.position]} slot: find a ${POSITION_NAME[place.position]}`"
      @click="emit('find', place.position)"
    >
      {{ place.position }}
    </button>
    <span class="text-xs text-(--muted) bg-(--ink)/80 px-2">Empty</span>
  </div>
  <div v-else class="flex flex-col items-center" :class="[compact ? 'w-[104px] sm:w-[126px]' : 'w-[112px] sm:w-[150px]', { 'token-picked': picked, 'token-target': target, 'token-over': over, 'token-grab': movable }]" :data-slot="place.slot">
    <div class="relative">
      <button
        type="button"
        class="block rounded-full overflow-hidden ring-2 cursor-pointer"
        :class="captain ? 'ring-(--orange)' : 'ring-(--text)/40'"
        :aria-label="`Open ${fullName(player)} player card`"
        @click="emit('open', player)"
      >
        <PlayerPhoto :url="player.headshotUrl" :crest="place.position === 'HC' ? player.crestUrl : null" :label="place.position" :size="compact ? 'court' : 'lg'" />
      </button>
      <span v-if="captain" class="absolute left-full ml-1 bg-(--orange) text-(--on-orange) font-extrabold grid place-items-center rounded-full ring-2 ring-(--ink)" :class="compact ? 'bottom-0.5 w-4 h-4 text-[10px]' : 'bottom-1 w-5 h-5 text-xs'" aria-label="Captain">C</span>
      <span v-if="(player.availabilityStatus !== 'READY' && place.position !== 'HC') || player.hot" class="absolute -top-1 -left-2 flex flex-col gap-0.5">
        <InjuryBadge v-if="player.availabilityStatus !== 'READY' && place.position !== 'HC'" :status="player.availabilityStatus" :label="player.availability" :note="player.availabilityNote" />
        <HotBadge v-if="player.hot" />
      </span>
      <button
        v-if="canTrade"
        type="button"
        class="sell-x absolute -top-2 -right-3 w-6 h-6 grid place-items-center cursor-pointer"
        :aria-label="`Sell ${shortName(player)} for ${player.price?.toFixed(1) ?? '–'} credits`"
        @click="emit('sell', player)"
      >
        <span class="sell-x-mark"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></span>
      </button>
    </div>
    <!-- Name above, details below: two areas of the same width and height. The plate opens the card too, for the pointer only: the photo is the button for the keyboard and screen readers. -->
    <div class="token-plate mt-1 w-full rounded-md overflow-hidden bg-(--ink) cursor-pointer grid grid-cols-[minmax(0,1fr)] grid-rows-[1fr_auto_1fr]" data-testid="token-plate" @click="emit('open', player)">
      <p class="display font-bold leading-tight px-2 truncate text-center self-center" :class="compact ? 'text-[13px] sm:text-[15px]' : 'text-sm sm:text-base'"><span class="text-(--orange)">{{ place.position }}</span> {{ shortName(player) }}</p>
      <!-- The player's status as a colour (green: Ready); a coach is always available. Not Ready: the injury badge already says it. -->
      <AvailabilityLine v-if="place.position === 'HC'" class="!h-[3px]" status="READY" label="Ready" />
      <AvailabilityLine v-else class="!h-[3px]" :aria-hidden="player.availabilityStatus !== 'READY' || undefined" :status="player.availabilityStatus" :label="player.availability" />
      <p v-if="hasPoints(score)" class="token-details flex items-center justify-center gap-1 px-2 py-0.5" data-testid="token-points">
        <span class="sr-only">Round points: </span>
        <span class="num token-score leading-none" :class="compact ? 'text-xl' : 'text-3xl sm:text-4xl'">{{ score!.dnp || score!.points === 0 ? '0' : formatScore(score!.points!) }}</span>
        <span class="text-sm font-bold tracking-wider text-(--muted)" aria-hidden="true">FPT</span>
      </p>
      <div v-else class="token-details grid grid-cols-2 items-center text-center leading-tight py-0.5">
        <span class="flex flex-col items-center">
          <span class="num !font-medium !not-italic" :class="compact ? 'text-base !leading-[18px] sm:text-lg sm:!leading-5' : 'text-lg !leading-5 sm:text-xl sm:!leading-6'">{{ player.price?.toFixed(1) ?? '–' }}</span>
          <span class="text-[10px] sm:text-[11px] !leading-[14px] font-bold tracking-wider text-(--muted)"><span aria-hidden="true">CR</span><span class="sr-only">credits</span></span>
        </span>
        <span class="flex flex-col items-center justify-center border-l border-(--line) text-[10px] sm:text-[11px] text-(--muted)">
          <FixtureTag :fixtures="fixtures" stacked :size="11" />
        </span>
      </div>
    </div>
  </div>
</template>
