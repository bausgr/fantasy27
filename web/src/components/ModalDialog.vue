<script setup lang="ts">
import { nextTick, onMounted, ref, useId, watch } from 'vue';

const open = defineModel<boolean>('open', { required: true });
defineProps<{ title: string; description?: string; size?: 'md' | 'lg' | 'xl' }>();
const emit = defineEmits<{ submit: [] }>();

const dialog = ref<HTMLDialogElement | null>(null);
const titleId = useId();

function sync(value: boolean) {
  const el = dialog.value;
  if (!el) return;
  if (value && !el.open) {
    // jsdom has no showModal.
    if (typeof el.showModal === 'function') el.showModal();
    else el.setAttribute('open', '');
    void nextTick(() => el.querySelector<HTMLElement>('[autofocus], input:not([type=hidden]), select, textarea')?.focus());
  } else if (!value && el.open) {
    if (typeof el.close === 'function') el.close();
    else el.removeAttribute('open');
  }
}
watch(open, sync);
onMounted(() => sync(open.value));
</script>

<template>
  <dialog
    ref="dialog"
    class="m-auto w-[calc(100%-2rem)] rounded-2xl p-0 shadow-xl"
    :class="{ 'max-w-lg': !size || size === 'md', 'max-w-2xl': size === 'lg', 'max-w-4xl': size === 'xl' }"
    :aria-labelledby="titleId"
    @close="open = false"
  >
    <form class="space-y-4 p-6" novalidate @submit.prevent="emit('submit')">
      <div class="flex items-start justify-between gap-4">
        <div>
          <h2 :id="titleId" class="text-lg font-semibold text-slate-900">{{ title }}</h2>
          <p v-if="description" class="mt-1 text-sm text-slate-600">{{ description }}</p>
        </div>
        <button type="button" class="icon-btn -mt-1 -mr-2" aria-label="Close" @click="open = false"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      </div>
      <slot />
      <div class="flex flex-wrap items-center justify-end gap-2 pt-2">
        <slot name="footer-start" />
        <button type="button" class="btn-secondary" @click="open = false">Cancel</button>
        <slot name="actions" />
      </div>
    </form>
  </dialog>
</template>
