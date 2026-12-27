<!-- Confirms Reset ↺: an empty team (its first Round), back to the team at the start of the Round (trades open), to the lineup of the Round's last lock (substitutions open) or to the saved team. -->
<script setup lang="ts">
import { ref } from 'vue';

defineProps<{ mode: 'empty' | 'round' | 'turn' | 'saved'; roundNumber: number | null; turnNumber: number | null; lastLock: string }>();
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
      <h2 id="reset-h" class="display font-bold text-3xl">{{ mode === 'empty' ? 'Empty your team?' : mode === 'round' ? 'Reset your team?' : mode === 'turn' ? 'Reset your lineup?' : 'Reset your changes?' }}</h2>
      <p v-if="mode === 'empty'">All your players, your head coach and your captain are removed, and you get their credits back. A team you have already saved stays as it is until you save a new one.</p>
      <p v-else-if="mode === 'round'">
        Your team goes back to the one you had at the start of {{ roundNumber ? `Round ${roundNumber}` : 'this Round' }}. Every buy and sale this Round is undone and your trades are given back. The reset team is saved at once.
      </p>
      <p v-else-if="mode === 'turn'">
        Your lineup and captain go back to how they were locked for {{ lastLock }}. The swaps you made since then are undone, including saved ones.
        {{ turnNumber ? `The game stays in Turn ${turnNumber}. ` : '' }}The reset lineup is saved at once.
      </p>
      <p v-else>Your lineup goes back to the one you last saved.</p>
      <div class="flex justify-end gap-3">
        <button type="button" class="btn btn-ghost rounded-lg" @click="choose(false)">{{ mode === 'empty' ? 'Keep my team' : 'Keep my changes' }}</button>
        <button type="button" class="btn btn-orange rounded-lg" @click="choose(true)">{{ mode === 'empty' ? 'Empty team' : mode === 'round' ? 'Reset team' : mode === 'turn' ? 'Reset lineup' : 'Reset changes' }}</button>
      </div>
    </div>
  </dialog>
</template>
