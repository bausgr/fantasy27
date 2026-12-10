<script setup lang="ts">
import { useId } from 'vue';

const model = defineModel<string | number | null>();
defineProps<{
  label: string;
  error?: string;
  hint?: string;
  type?: 'text' | 'email' | 'password' | 'number' | 'date' | 'url' | 'time' | 'datetime-local';
  required?: boolean;
  autocomplete?: string;
  inputmode?: 'numeric' | 'decimal' | 'text';
  placeholder?: string;
  disabled?: boolean;
}>();
const id = useId();
</script>

<template>
  <div>
    <label :for="id" class="mb-1.5 block text-sm font-medium text-slate-700">
      {{ label }}<span v-if="required" class="text-rose-700" aria-hidden="true"> *</span>
    </label>
    <slot :id="id" :invalid="Boolean(error)" :described-by="error ? `${id}-error` : hint ? `${id}-hint` : undefined">
      <input
        :id="id"
        v-model="model"
        :type="type ?? 'text'"
        class="field"
        :required="required"
        :disabled="disabled"
        :autocomplete="autocomplete"
        :inputmode="inputmode"
        :placeholder="placeholder"
        :aria-invalid="error ? 'true' : undefined"
        :aria-describedby="error ? `${id}-error` : hint ? `${id}-hint` : undefined"
      />
    </slot>
    <p v-if="hint && !error" :id="`${id}-hint`" class="mt-1 text-xs text-slate-600">{{ hint }}</p>
    <p v-if="error" :id="`${id}-error`" class="mt-1 text-xs text-rose-700">{{ error }}</p>
  </div>
</template>
