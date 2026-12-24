<!-- Confirms Reset ↺: an empty team (its first Round), back to the team at the start of the Round (trades open), to the last Turn's lineup (substitutions open) or to the saved team. -->
<script setup lang="ts">
import { ref } from 'vue';

defineProps<{ mode: 'empty' | 'round' | 'turn' | 'saved'; roundNumber: number | null; lastTurn: string }>();
const emit = defineEmits<{ confirm: [] }>();
const dialog = ref<HTMLDialogElement | null>(null);

function open() {
  dialog.value?.showModal();
}
function choose(yes: boolean) {
  dialog.value?.close();
  if (yes) emit('confirm');
}
defineExpose({ open });
</script>

<template>
  <dialog ref="dialog" aria-labelledby="reset-h" @click.self="choose(false)">
    <div class="slab p-6 grid gap-4 max-w-[460px] mx-auto">
      <h2 id="reset-h" class="display font-bold text-3xl">{{ mode === 'empty' ? 'Empty your team?' : mode === 'round' ? 'Reset your team?' : mode === 'turn' ? `Back to ${lastTurn}?` : 'Reset your changes?' }}</h2>
      <p v-if="mode === 'empty'">All your players, your head coach and your captain are removed, and you get their credits back. A team you have already saved stays as it is until you save a new one.</p>
      <p v-else-if="mode === 'round'">
        Your team goes back to the one you had at the start of {{ roundNumber ? `Round ${roundNumber}` : 'this Round' }}. Every buy and sale this Round is undone and your trades are given back. Save to keep it.
      </p>
      <p v-else-if="mode === 'turn'">Your lineup and captain go back to the ones you played {{ lastTurn }} with. Every substitution since then is undone. Save to keep it.</p>
      <p v-else>Your lineup goes back to the one you last saved.</p>
      <div class="flex justify-end gap-3">
        <button type="button" class="btn btn-ghost" @click="choose(false)">{{ mode === 'empty' ? 'Keep my team' : 'Keep my changes' }}</button>
        <button type="button" class="btn btn-orange" @click="choose(true)">{{ mode === 'empty' ? 'Empty team' : mode === 'round' ? 'Reset team' : mode === 'turn' ? 'Reset lineup' : 'Reset changes' }}</button>
      </div>
    </div>
  </dialog>
</template>
