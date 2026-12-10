<script setup lang="ts">
import { computed } from 'vue';

// A label, the control (slot) and its hint and error text. The slot gets the ids the control should point to.
const props = defineProps<{ id: string; label: string; hint?: string; error?: string; extraDescribedBy?: string }>();
const slots = defineSlots<{
  default(props: { id: string; describedBy: string; invalid: 'true' | undefined }): unknown;
  hint?(): unknown;
}>();

const hasHint = computed(() => Boolean(props.hint || slots.hint));
const describedBy = computed(() =>
  [hasHint.value ? `${props.id}-hint` : '', props.extraDescribedBy ?? '', `${props.id}-err`].filter(Boolean).join(' '),
);
</script>

<template>
  <div class="grid gap-1.5">
    <label :for="id" class="font-semibold">{{ label }}</label>
    <slot :id="id" :described-by="describedBy" :invalid="error ? 'true' : undefined" />
    <p v-if="hasHint" :id="`${id}-hint`" class="text-sm text-(--muted)">
      <slot name="hint">{{ hint }}</slot>
    </p>
    <p :id="`${id}-err`" class="text-sm text-(--bad) font-semibold" :hidden="!error">{{ error }}</p>
  </div>
</template>
