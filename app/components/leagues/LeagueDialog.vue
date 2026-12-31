<!-- The frame of the league dialogs: a native modal, closed by Esc or a click beside it; the focus returns to the button that opened it. -->
<script setup lang="ts">
import { useId, useTemplateRef } from 'vue';

defineProps<{ title: string }>();
const emit = defineEmits<{ close: [] }>();
const dialog = useTemplateRef<HTMLDialogElement>('dialog');
const titleId = useId();
defineExpose({ open: () => dialog.value?.showModal(), close: () => dialog.value?.close(), root: dialog });
</script>

<template>
  <dialog ref="dialog" :aria-labelledby="titleId" @close="emit('close')" @click.self="dialog?.close()">
    <div class="bg-(--panel) rounded-[10px] p-6 grid gap-4 max-w-[480px] mx-auto">
      <h2 :id="titleId" class="display font-bold text-3xl leading-tight break-words">{{ title }}</h2>
      <slot />
    </div>
  </dialog>
</template>
