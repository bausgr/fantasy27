<script setup lang="ts">
import { MIN_AGE } from '@shared/accounts';
import FormField from '../FormField.vue';
import type { FieldErrors } from '~/utils/form-errors';
import { latestBirthDate, type SignupDraft } from '~/utils/signup-draft';

defineProps<{ errors: FieldErrors }>();
const draft = defineModel<SignupDraft>('draft', { required: true });
const maxDate = latestBirthDate();
</script>

<template>
  <FormField
    id="dateOfBirth"
    v-slot="{ describedBy, invalid }"
    label="Date of birth"
    :hint="`You must be ${MIN_AGE} or older to play.`"
    :error="errors.dateOfBirth"
  >
    <input
      id="dateOfBirth"
      v-model="draft.dateOfBirth"
      type="date"
      class="field"
      autocomplete="bday"
      min="1900-01-01"
      :max="maxDate"
      :aria-describedby="describedBy"
      :aria-invalid="invalid"
    />
  </FormField>
  <FormField id="city" v-slot="{ describedBy, invalid }" label="City" :error="errors.city">
    <input id="city" v-model="draft.city" class="field" autocomplete="address-level2" maxlength="80" :aria-describedby="describedBy" :aria-invalid="invalid" />
  </FormField>
</template>
