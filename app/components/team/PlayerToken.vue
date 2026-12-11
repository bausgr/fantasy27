<!-- A starter on the court: photo, captain mark, sell and swap buttons, price and next game. Empty: a slot to fill. -->
<script setup lang="ts">
import type { Position, Slot } from '@shared/team-rules';
import type { TeamPlayerView } from '@shared/userteams';
import AvailabilityBar from '~/components/AvailabilityBar.vue';
import PlayerPhoto from '~/components/team/PlayerPhoto.vue';
import { POSITION_NAME, fullName, shortName } from '~/utils/team';

defineProps<{
  /** The squad slot (named "place": "slot" is reserved in templates). */
  place: Slot;
  player: TeamPlayerView | undefined;
  captain: boolean;
  played: boolean;
  picked: boolean;
  /** A dragged player is over this slot. */
  target: boolean;
  capMode: boolean;
  canTrade: boolean;
  canEdit: boolean;
  fixture: string;
}>();
const emit = defineEmits<{ open: [player: TeamPlayerView]; sell: [player: TeamPlayerView]; swap: [slot: number]; captain: [player: TeamPlayerView]; find: [position: Position] }>();
</script>

<template>
  <div v-if="!player" class="flex flex-col items-center gap-1" :data-slot="place.slot">
    <button
      type="button"
      :disabled="!canTrade"
      class="w-16 h-16 sm:w-20 sm:h-20 rounded-full border-2 border-dashed border-(--muted)/60 grid place-items-center display font-bold text-2xl text-(--muted) hover:border-(--orange) hover:text-(--text) cursor-pointer disabled:cursor-not-allowed"
      :aria-label="`Empty ${POSITION_NAME[place.position]} slot: find a ${POSITION_NAME[place.position]}`"
      @click="emit('find', place.position)"
    >
      {{ place.position }}
    </button>
    <span class="text-xs text-(--muted) bg-(--ink)/80 px-2">Empty</span>
  </div>
  <div v-else class="flex flex-col items-center w-[112px] sm:w-[150px]" :class="{ 'token-picked': picked, 'token-target': target }" :data-slot="place.slot">
    <div class="relative">
      <button
        type="button"
        class="block rounded-full overflow-hidden ring-2 cursor-pointer"
        :class="captain ? 'ring-(--orange)' : 'ring-(--text)/40'"
        :aria-label="capMode ? `Make ${shortName(player)} captain` : `Open ${fullName(player)} player card`"
        @click="capMode ? emit('captain', player) : emit('open', player)"
      >
        <PlayerPhoto :url="player.headshotUrl" :label="place.position" size="lg" />
      </button>
      <span v-if="captain" class="absolute -top-1 -left-1 bg-(--orange) text-(--on-orange) text-xs font-extrabold w-6 h-6 grid place-items-center rounded-full" aria-label="Captain">C</span>
      <button
        v-if="canTrade"
        type="button"
        class="absolute -top-1 -right-2 w-7 h-7 rounded-full bg-(--ink) border border-(--line) grid place-items-center hover:border-(--orange) cursor-pointer"
        :aria-label="`Sell ${shortName(player)} for ${player.price?.toFixed(1) ?? '–'} credits`"
        @click="emit('sell', player)"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
      <button
        v-if="canEdit && !played"
        type="button"
        class="absolute -bottom-1 -left-2 w-7 h-7 rounded-full bg-(--ink) border border-(--line) grid place-items-center text-(--muted) hover:text-(--text) hover:border-(--orange) aria-pressed:border-(--orange) aria-pressed:text-(--orange) cursor-pointer"
        :aria-pressed="picked"
        :aria-label="`Swap ${shortName(player)}`"
        title="Swap"
        @click="emit('swap', place.slot)"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M7 7h11l-3-3M17 17H6l3 3" /></svg>
      </button>
    </div>
    <div class="mt-1 w-full bg-(--ink) tag">
      <p class="display font-bold text-sm sm:text-base leading-tight px-2 pt-0.5 truncate"><span class="text-(--orange)">{{ place.position }}</span> {{ shortName(player) }}</p>
      <p class="flex justify-between gap-1 px-2 text-[11px] sm:text-xs text-(--muted)">
        <span class="whitespace-nowrap">{{ player.price?.toFixed(1) ?? '–' }} cr</span><span class="truncate">{{ played ? 'Played' : fixture }}</span>
      </p>
      <p class="px-2 pb-0.5"><AvailabilityBar :status="player.availabilityStatus" :label="player.availability" compact /></p>
    </div>
  </div>
</template>
