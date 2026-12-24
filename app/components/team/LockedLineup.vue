<!--
  A locked lineup, read-only, with each player's Round points: another team at its latest lock (pages/teams) and the own
  team in a past Round. It looks like the own team page's court and reserves (pages/team/[teamId]/roster.vue): keep the two alike.
-->
<script setup lang="ts">
import { computed, useId } from 'vue';
import type { Position, Role, Slot } from '@shared/team-rules';
import type { MarketFixture, ScoredSlot, TeamPlayerView } from '@shared/userteams';
import CourtLines from '~/components/CourtLines.vue';
import PlayerToken from '~/components/team/PlayerToken.vue';
import { courtSpotsOf } from '~/utils/team';

const props = defineProps<{
  slots: ScoredSlot[];
  captainPlayerId: number | null;
  /** The Turn and opponent of the players still to play. */
  fixtures?: Record<string, MarketFixture[]>;
  /** A completed Round: whoever had no points shows 0, and today's injuries and hot badges stay off. */
  past?: boolean;
}>();
const emit = defineEmits<{ open: [player: TeamPlayerView] }>();
const headingId = useId();

const asSlot = (s: ScoredSlot): Slot => ({ slot: s.slot, position: s.position as Position, role: s.role as Role, playerId: s.player?.id ?? null });
const ofRole = (role: Role) => props.slots.filter((s) => s.role === role);
const shown = (s: ScoredSlot): TeamPlayerView | undefined =>
  s.player && props.past ? { ...s.player, availabilityStatus: 'READY', availability: 'Ready', hot: false } : (s.player ?? undefined);
/** His Round points so far (a Turn 1 player keeps his during Turn 2). */
const scoreOf = (s: ScoredSlot) => (props.past ? { points: s.roundPoints ?? 0, dnp: s.roundDnp } : { points: s.roundPoints, dnp: s.roundDnp });
const fixturesOf = (s: ScoredSlot) => (s.player ? props.fixtures?.[s.player.teamCode] : undefined);
const courtSpots = computed(() => courtSpotsOf(ofRole('STARTER')));
/** The pop-up gets the player as he is today, not as the token shows him. */
function open(player: TeamPlayerView) {
  emit('open', props.slots.find((s) => s.player?.id === player.id)?.player ?? player);
}
</script>

<template>
  <section :aria-labelledby="headingId" class="min-w-0">
    <h2 :id="headingId" class="sr-only">Starting five</h2>
    <div class="court court-warm rounded-[10px] border border-(--line) h-[440px] sm:h-[520px]">
      <CourtLines />
      <div v-for="{ slot, spot } in courtSpots" :key="slot.slot" class="absolute -translate-x-1/2 -translate-y-1/2" :class="spot">
        <PlayerToken
          :place="asSlot(slot)"
          :player="shown(slot)"
          :captain="slot.player !== null && slot.player.id === captainPlayerId"
          :played="false"
          :picked="false"
          :target="false"
          :can-trade="false"
          :fixtures="fixturesOf(slot)"
          :score="scoreOf(slot)"
          compact
          @open="open"
        />
      </div>
    </div>
    <div class="mt-4 grid justify-center gap-x-10 lg:gap-x-16 xl:gap-x-9 2xl:gap-x-20 gap-y-8 sm:grid-cols-[auto_auto]">
      <div>
        <h3 class="display font-bold text-lg leading-tight mb-5 uppercase text-center">6th <span class="sr-only">man &amp; coach</span> <span class="text-sm font-semibold text-(--muted)">(100% FPT)</span></h3>
        <ul class="reserve-grid grid-cols-2 sm:grid-cols-1">
          <li v-for="s in ofRole('SIXTH')" :key="s.slot" class="pale-slot">
            <span class="sr-only">6th man</span>
            <PlayerToken
              :place="asSlot(s)"
              :player="shown(s)"
              :captain="false"
              :played="false"
              :picked="false"
              :target="false"
              :can-trade="false"
              :fixtures="fixturesOf(s)"
              :score="scoreOf(s)"
              compact
              @open="open"
            />
          </li>
          <li v-for="s in ofRole('COACH')" :key="s.slot" class="pale-slot pale-slot-dim">
            <span class="sr-only">Head coach</span>
            <PlayerToken
              :place="asSlot(s)"
              :player="shown(s)"
              :captain="false"
              :played="false"
              :picked="false"
              :target="false"
              :can-trade="false"
              :fixtures="fixturesOf(s)"
              :score="scoreOf(s)"
              compact
              @open="open"
            />
          </li>
        </ul>
      </div>
      <div>
        <h3 class="display font-bold text-lg leading-tight mb-5 uppercase text-center">Bench <span class="text-sm font-semibold text-(--muted)">(50% FPT)</span></h3>
        <ul class="reserve-grid grid-cols-2 pale-slot">
          <li v-for="s in ofRole('BENCH')" :key="s.slot">
            <span class="sr-only">Bench</span>
            <PlayerToken
              :place="asSlot(s)"
              :player="shown(s)"
              :captain="false"
              :played="false"
              :picked="false"
              :target="false"
              :can-trade="false"
              :fixtures="fixturesOf(s)"
              :score="scoreOf(s)"
              compact
              @open="open"
            />
          </li>
        </ul>
      </div>
    </div>
  </section>
</template>
