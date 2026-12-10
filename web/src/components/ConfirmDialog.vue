<script setup lang="ts">
import ModalDialog from './ModalDialog.vue';

const open = defineModel<boolean>('open', { required: true });
defineProps<{ title: string; message: string; confirmLabel?: string; busy?: boolean; error?: string | null }>();
const emit = defineEmits<{ confirm: [] }>();
</script>

<template>
  <ModalDialog v-model:open="open" :title="title" @submit="emit('confirm')">
    <p class="text-sm text-slate-700">{{ message }}</p>
    <p v-if="error" class="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">{{ error }}</p>
    <template #actions>
      <button type="submit" class="btn-danger" :disabled="busy">{{ confirmLabel ?? 'Delete' }}</button>
    </template>
  </ModalDialog>
</template>
