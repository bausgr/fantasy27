<!--
  A player's slot, on the court and (builder) in the 6th man, coach and bench area: his jersey (ClubJersey; a coach: shirt and tie), standing on the name plate, with the injury and hot badges (top left, only when they apply), the captain mark
  (beside it, right), × sell (top right) and, while his game is on, a red "on air" mark in the same place (never both: no sales during games). Drag it onto another slot to swap (see useDragSlots). Under it the name plate: his Round points ("23.4 FPT") once his
  game has tipped off (0 until he has some), otherwise the price and the Turn with home/away and opponent, or only the word INACTIVE for a player who left his real club (he can be kept or sold). Empty: a slot to fill.
-->
<script setup lang="ts">
import type { Position, Slot } from '@shared/team-rules';
import type { MarketFixture, TeamPlayerView } from '@shared/userteams';
import AvailabilityLine from '~/components/team/AvailabilityLine.vue';
import ClubJersey from '~/components/team/ClubJersey.vue';
import FixtureTag from '~/components/team/FixtureTag.vue';
import HotBadge from '~/components/team/HotBadge.vue';
import InjuryBadge from '~/components/team/InjuryBadge.vue';
import { POSITION_NAME, fullName, shortName, shortPoints } from '~/utils/team';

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
  /** His Round points so far (null: none yet, his Turn and opponent show instead); undefined: no points shown. */
  score?: { points: number | null; dnp: boolean; playing?: boolean };
  /** Live games and Check results: his Turn and opponent only, no price. */
  hidePrice?: boolean;
  /** Smaller jersey and name plate, for the builder's low court. */
  compact?: boolean;
}>();
/** Shows the injury badge: never for a head coach, nor for a player who left (his box says Inactive). */
const isHurt = (player: TeamPlayerView, position: Position) => player.active && position !== 'HC' && player.availabilityStatus !== 'READY';
/** The jersey button's name: it ends with what the jersey shows (club and number; a coach's shirt has no number), for voice control. */
const cardLabel = (player: TeamPlayerView, position: Position) =>
  `Open ${fullName(player)} player card, ${player.teamTag}${position !== 'HC' && player.jerseyNumber ? ` ${player.jerseyNumber}` : ''}`;
const hasPoints = (score: { points: number | null; dnp: boolean } | undefined) => !!score && (score.dnp || score.points !== null);
const emit = defineEmits<{ open: [player: TeamPlayerView]; sell: [player: TeamPlayerView]; find: [position: Position] }>();
</script>

<template>
  <div v-if="!player" class="flex flex-col items-center gap-1" :class="{ 'token-target': target, 'token-over': over }" :data-slot="place.slot">
    <button
      type="button"
      :disabled="!canTrade"
      class="token-empty rounded-full border-2 border-dashed border-(--muted)/60 grid place-items-center display font-bold text-(--muted) hover:border-(--orange) hover:text-(--text) cursor-pointer disabled:cursor-not-allowed"
      :class="compact ? 'w-12 h-12 text-lg' : 'w-16 h-16 sm:w-20 sm:h-20 text-2xl'"
      :aria-label="`Empty ${POSITION_NAME[place.position]} slot: find a ${POSITION_NAME[place.position]}`"
      @click="emit('find', place.position)"
    >
      {{ place.position }}
    </button>
    <span class="text-xs text-(--muted) bg-(--ink)/80 px-2">Empty</span>
  </div>
  <div v-else class="flex flex-col items-center" :class="[compact ? 'w-[92px] sm:w-[112px]' : 'w-[112px] sm:w-[150px]', { 'token-picked': picked, 'token-target': target, 'token-over': over, 'token-grab': movable }]" :data-slot="place.slot">
    <div class="relative" data-tip-host>
      <button
        type="button"
        class="block rounded-t-lg cursor-pointer"
        :aria-label="cardLabel(player, place.position)"
        @click="emit('open', player)"
      >
        <ClubJersey :team-code="player.teamCode" :tag="player.teamTag" :number="player.jerseyNumber" :coach="place.position === 'HC'" :size="compact ? 'court' : 'lg'" class="drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]" />
      </button>
      <span v-if="captain" class="absolute left-full ml-1 bottom-1 bg-(--orange) text-(--on-orange) font-extrabold grid place-items-center rounded-full" :class="compact ? 'w-[18px] h-[18px] text-[11px]' : 'w-5 h-5 text-xs'" aria-label="Captain">C</span>
      <span v-if="isHurt(player, place.position) || player.hot" class="absolute top-0 -left-3 flex flex-col items-center gap-0.5">
        <InjuryBadge v-if="isHurt(player, place.position)" :status="player.availabilityStatus" :label="player.availability" :note="player.availabilityNote" />
        <HotBadge v-if="player.hot" :name="fullName(player)" :hurt="isHurt(player, place.position)" :class="{ '-translate-x-0.5': place.position === 'HC' }" />
      </span>
      <span v-if="score?.playing" class="absolute top-0.5 left-full ml-1 grid" data-testid="playing-now" title="Playing now"><svg class="playing-mark" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="#fff" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="1.3" fill="#fff" stroke="none" /><path d="M6.9 6.9a3 3 0 0 0 0 4.2M11.1 6.9a3 3 0 0 1 0 4.2M5 5.3a5.4 5.4 0 0 0 0 7.4M13 5.3a5.4 5.4 0 0 1 0 7.4" /></svg><span class="sr-only">Playing now</span></span>
      <button
        v-if="canTrade"
        type="button"
        class="sell-x absolute -top-1 -right-4 w-6 h-6 grid place-items-center cursor-pointer"
        :aria-label="`Sell ${shortName(player)} for ${player.price?.toFixed(1) ?? '–'} credits`"
        @click="emit('sell', player)"
      >
        <span class="sell-x-mark"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></span>
      </button>
    </div>
    <!-- Name above (24px), details below (32px). The plate opens the card too, for the pointer only: the jersey is the button for the keyboard and screen readers. -->
    <div class="token-plate w-full rounded-md overflow-hidden bg-(--ink) cursor-pointer grid grid-cols-[minmax(0,1fr)] grid-rows-[1.5rem_auto_auto]" data-testid="token-plate" @click="emit('open', player)">
      <p class="display font-bold leading-tight px-1 truncate text-center self-center" :class="compact ? 'text-xs sm:text-sm' : 'text-sm sm:text-base'"><span class="text-(--orange)">{{ place.position }}</span> {{ shortName(player) }}</p>
      <!-- The player's status as a colour (green: Ready); a coach is always available. Not Ready: the injury badge already says it. -->
      <span v-if="!player.active" class="block h-[3px] bg-(--muted)" aria-hidden="true"></span>
      <AvailabilityLine v-else-if="place.position === 'HC'" class="!h-[3px]" status="READY" label="Ready" />
      <AvailabilityLine v-else class="!h-[3px]" :aria-hidden="player.availabilityStatus !== 'READY' || undefined" :status="player.availabilityStatus" :label="player.availability" />
      <p v-if="hasPoints(score)" class="token-details flex items-center justify-center gap-1 px-2 py-0.5" data-testid="token-points">
        <span class="sr-only">Round points: </span>
        <span class="num token-score leading-none" :class="compact ? 'text-lg' : 'text-2xl sm:text-3xl'">{{ score!.dnp ? '0' : shortPoints(score!.points!) }}</span>
        <span class="text-xs font-normal text-(--muted)" aria-hidden="true">FPT</span>
      </p>
      <p v-else-if="!player.active" class="token-details grid place-items-center" title="Not in the game any more: you can keep him or sell him" data-testid="inactive-flag"><span class="text-[#b3261e] text-xs sm:text-sm font-bold uppercase">Inactive</span></p>
      <div v-else class="token-details grid items-center text-center leading-tight py-0.5" :class="{ 'grid-cols-2': !hidePrice }">
        <span v-if="!hidePrice" class="flex flex-col items-center">
          <span class="num !font-medium !not-italic" :class="compact ? 'text-[15px] !leading-4 sm:text-base sm:!leading-[17px]' : 'text-lg !leading-5 sm:text-xl sm:!leading-6'">{{ player.price?.toFixed(1) ?? '–' }}</span>
          <span class="text-[10px] !leading-3 font-bold tracking-wider text-(--muted)"><span aria-hidden="true">CR</span><span class="sr-only">credits</span></span>
        </span>
        <!-- Beside the price: the opponent under the Turn. Alone: both on one line. -->
        <span class="flex flex-col items-center justify-center text-(--muted)" :class="hidePrice ? 'text-xs' : 'text-[10px]'">
          <FixtureTag :fixtures="fixtures" :stacked="!hidePrice" :big-turn="hidePrice" :size="hidePrice ? 12 : 10" />
        </span>
      </div>
    </div>
  </div>
</template>
