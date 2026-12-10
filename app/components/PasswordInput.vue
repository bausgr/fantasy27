<script setup lang="ts">
import { ref } from 'vue';
import { PASSWORD_RULES } from '@shared/accounts';
import FormField from './FormField.vue';

// Password field with Show/Hide and, for new passwords, the live rule checklist.
defineProps<{ id: string; label: string; autocomplete: 'current-password' | 'new-password'; error?: string; rules?: boolean }>();
const value = defineModel<string>({ required: true });
const shown = ref(false);
</script>

<template>
  <FormField :id="id" :label="label" :error="error" :extra-described-by="rules ? `${id}-rules` : undefined">
    <template #default="{ describedBy, invalid }">
      <div class="relative">
        <input
          :id="id"
          v-model="value"
          :type="shown ? 'text' : 'password'"
          class="field !pr-20"
          :autocomplete="autocomplete"
          :aria-describedby="describedBy"
          :aria-invalid="invalid"
          maxlength="200"
        />
        <button
          type="button"
          class="absolute right-1 top-1/2 -translate-y-1/2 h-9 px-3 text-sm font-semibold text-(--muted) hover:text-(--text) cursor-pointer"
          :aria-pressed="shown"
          :aria-label="shown ? 'Hide password' : 'Show password'"
          @click="shown = !shown"
        >
          {{ shown ? 'Hide' : 'Show' }}
        </button>
      </div>
      <ul v-if="rules" :id="`${id}-rules`" class="grid sm:grid-cols-2 gap-x-4 gap-y-1 text-sm mt-1" aria-label="Password must have">
        <li
          v-for="rule in PASSWORD_RULES"
          :key="rule.key"
          class="flex items-center gap-2"
          :class="rule.test(value) ? 'text-(--good)' : 'text-(--muted)'"
        >
          <span class="w-4 text-center" aria-hidden="true">{{ rule.test(value) ? '✓' : '○' }}</span>{{ rule.label
          }}<span class="sr-only">{{ rule.test(value) ? ': done' : ': not yet' }}</span>
        </li>
      </ul>
    </template>
  </FormField>
</template>
