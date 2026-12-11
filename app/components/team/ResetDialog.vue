<!-- Confirms Reset ↺: back to the team at the start of the Round (trades open) or to the saved team. -->
<script setup lang="ts">
import { ref } from 'vue';

defineProps<{ mode: 'round' | 'saved'; roundNumber: number | null }>();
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
      <h2 id="reset-h" class="display font-bold text-3xl">{{ mode === 'round' ? 'Reset your team?' : 'Reset your changes?' }}</h2>
      <p v-if="mode === 'round'">
        Your team goes back to the one you had at the start of {{ roundNumber ? `Round ${roundNumber}` : 'this Round' }}. Every buy and sale this Round is undone and your trades are given back. Save to keep it.
      </p>
      <p v-else>Your lineup goes back to the one you last saved.</p>
      <div class="flex justify-end gap-3">
        <button type="button" class="btn btn-ghost" @click="choose(false)">Keep my changes</button>
        <button type="button" class="btn btn-orange" @click="choose(true)">{{ mode === 'round' ? 'Reset team' : 'Reset changes' }}</button>
      </div>
    </div>
  </dialog>
</template>
