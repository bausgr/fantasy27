<!-- A 6th man, bench player or head coach row: photo, name, price and next game, then Swap and Sell. -->
<script setup lang="ts">
import type { Position, Slot } from '@shared/team-rules';
import type { TeamPlayerView } from '@shared/userteams';
import AvailabilityBar from '~/components/AvailabilityBar.vue';
import PlayerPhoto from '~/components/team/PlayerPhoto.vue';
import { POSITION_NAME, fullName, shortName } from '~/utils/team';

defineProps<{
  /** The squad slot (named "place": "slot" is reserved in templates). */
  place: Slot;
  label: string;
  player: TeamPlayerView | undefined;
  played: boolean;
  picked: boolean;
  /** A dragged player is over this slot. */
  target: boolean;
  canTrade: boolean;
  canEdit: boolean;
  fixture: string;
}>();
const emit = defineEmits<{ open: [player: TeamPlayerView]; sell: [player: TeamPlayerView]; swap: [slot: number]; find: [position: Position] }>();
</script>

<template>
  <li v-if="!player" :data-slot="place.slot">
    <button
      type="button"
      :disabled="!canTrade"
      class="w-full flex items-center gap-3 bg-(--panel) px-3 py-2 border border-dashed border-(--line) text-(--muted) text-sm min-h-16 cursor-pointer hover:border-(--orange) text-left disabled:cursor-not-allowed"
      @click="emit('find', place.position)"
    >
      <span class="w-10 h-10 rounded-full border-2 border-dashed border-(--line) grid place-items-center display font-bold shrink-0">{{ place.position }}</span>
      {{ label }}: empty {{ POSITION_NAME[place.position] }} slot
    </button>
  </li>
  <li v-else class="flex items-center gap-2 bg-(--panel) px-3 py-2 min-h-16" :class="{ 'token-picked': picked, 'token-target': target }" :data-slot="place.slot">
    <button type="button" class="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer" :aria-label="`Open ${fullName(player)} player card`" @click="emit('open', player)">
      <PlayerPhoto :url="player.headshotUrl" :label="place.position" size="sm" />
      <span class="min-w-0">
        <span class="block font-semibold truncate"><span class="text-(--orange) display">{{ place.position }}</span> {{ shortName(player) }}</span>
        <span class="block text-xs text-(--muted)">{{ player.price?.toFixed(1) ?? '–' }} cr · {{ played ? 'Played' : fixture }}</span>
        <span v-if="place.position !== 'HC'" class="block"><AvailabilityBar :status="player.availabilityStatus" :label="player.availability" /></span>
      </span>
    </button>
    <button
      v-if="place.role !== 'COACH' && canEdit && !played"
      type="button"
      class="btn btn-ghost !min-h-10 !px-3 text-sm"
      :aria-pressed="picked"
      :aria-label="`Swap ${shortName(player)}`"
      @click="emit('swap', place.slot)"
    >
      Swap
    </button>
    <button
      v-if="canTrade"
      type="button"
      class="w-10 h-10 grid place-items-center text-(--muted) hover:text-(--text) cursor-pointer"
      :aria-label="`Sell ${shortName(player)} for ${player.price?.toFixed(1) ?? '–'} credits`"
      @click="emit('sell', player)"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
    </button>
  </li>
</template>
