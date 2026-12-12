<!--
  "Create team" (nav, home card, team chips). Teams can be created only while trades are open: in any other status the
  link becomes a button that opens the "Team creation is closed" dialog instead (the API answers 409 anyway).
-->
<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import { useGameState } from '~/composables/useGameState';
import { STATUS_LABEL } from '~/utils/game';

defineOptions({ inheritAttrs: false });
const { state } = useGameState();
const closed = computed(() => !!state.value && state.value.status !== 'TRADES_OPEN');
const dialog = ref<HTMLDialogElement | null>(null);
const headingId = useId();
</script>

<template>
  <NuxtLink v-if="!closed" to="/create-team" v-bind="$attrs"><slot /></NuxtLink>
  <button v-else type="button" v-bind="$attrs" class="text-left cursor-pointer" aria-haspopup="dialog" @click="dialog?.showModal()"><slot /></button>
  <dialog v-if="closed && state" ref="dialog" :aria-labelledby="headingId" @click.self="dialog?.close()">
    <div class="slab p-6 grid gap-4 max-w-[460px] mx-auto">
      <div class="flex items-start gap-3">
        <span class="w-11 h-11 shrink-0 grid place-items-center bg-(--panel-2) text-(--orange)" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5zM12 15v2" /></svg>
        </span>
        <div>
          <h2 :id="headingId" class="display font-bold text-3xl leading-tight">Team creation is closed</h2>
          <p class="text-(--muted) mt-1">{{ STATUS_LABEL[state.status] }} now.</p>
        </div>
      </div>
      <p>
        You can create a team when trades open<template v-if="state.round">, after Round {{ state.round.number }} is completed</template>. Your team then plays
        from the next Round, starting from 0 points.
      </p>
      <div class="flex justify-end"><button type="button" class="btn btn-orange" autofocus @click="dialog?.close()">Got it</button></div>
    </div>
  </dialog>
</template>
