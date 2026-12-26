<script setup lang="ts">
import { countryOptions } from '@shared/countries';
import FormField from '../FormField.vue';
import PasswordInput from '../PasswordInput.vue';
import type { FieldErrors } from '~/utils/form-errors';
import type { SignupDraft, SignupMode } from '~/utils/signup-draft';

defineProps<{ mode: SignupMode; errors: FieldErrors }>();
const draft = defineModel<SignupDraft>('draft', { required: true });
const countries = countryOptions();
</script>

<template>
  <div class="grid sm:grid-cols-2 gap-4">
    <FormField id="firstName" v-slot="{ describedBy, invalid }" label="First name" :error="errors.firstName">
      <input id="firstName" v-model="draft.firstName" class="field" autocomplete="given-name" maxlength="60" :aria-describedby="describedBy" :aria-invalid="invalid" />
    </FormField>
    <FormField id="lastName" v-slot="{ describedBy, invalid }" label="Last name" :error="errors.lastName">
      <input id="lastName" v-model="draft.lastName" class="field" autocomplete="family-name" maxlength="60" :aria-describedby="describedBy" :aria-invalid="invalid" />
    </FormField>
  </div>
  <FormField
    id="email"
    v-slot="{ describedBy, invalid }"
    label="Email address"
    :error="errors.email"
    :hint="mode === 'google' ? 'From your Google account.' : undefined"
  >
    <input
      id="email"
      v-model="draft.email"
      type="email"
      class="field"
      autocomplete="email"
      maxlength="254"
      :readonly="mode === 'google'"
      :aria-describedby="describedBy"
      :aria-invalid="invalid"
    />
  </FormField>
  <FormField id="countryCode" v-slot="{ describedBy, invalid }" label="Country" :error="errors.countryCode">
    <select id="countryCode" v-model="draft.countryCode" class="field" autocomplete="country" :aria-describedby="describedBy" :aria-invalid="invalid">
      <option value="">Select your country</option>
      <option v-for="[code, name] in countries" :key="code" :value="code">{{ name }}</option>
    </select>
  </FormField>
  <template v-if="mode === 'email'">
    <PasswordInput id="password" v-model="draft.password" label="Password" autocomplete="new-password" rules :error="errors.password" />
    <PasswordInput id="repeat" v-model="draft.repeat" label="Repeat password" autocomplete="new-password" :error="errors.repeat" />
  </template>
  <div class="slab px-4 py-3 grid gap-2">
    <label class="flex items-center justify-between gap-4 cursor-pointer">
      <span class="font-semibold">E-mail notifications</span>
      <input id="marketingOptIn" v-model="draft.marketingOptIn" type="checkbox" role="switch" class="switch" aria-describedby="marketingOptIn-hint" />
    </label>
    <p id="marketingOptIn-hint" class="text-sm text-(--muted)">
      I'd like to receive Round reminders, prize news and offers from Fantasy Land. You can turn this off at any time in your
      account. We use your data as described in the Privacy Policy.
    </p>
  </div>
  <div class="grid gap-1.5">
    <label class="flex items-start gap-2 cursor-pointer">
      <input
        id="terms"
        v-model="draft.terms"
        type="checkbox"
        class="w-5 h-5 mt-0.5 accent-(--orange)"
        aria-describedby="terms-err"
        :aria-invalid="errors.terms ? 'true' : undefined"
      />
      <span>
        I agree to the
        <NuxtLink to="/terms" target="_blank" class="underline underline-offset-4">Terms and Conditions<span class="sr-only"> (opens in a new tab)</span></NuxtLink>
        and the
        <NuxtLink to="/privacy" target="_blank" class="underline underline-offset-4">Privacy Policy<span class="sr-only"> (opens in a new tab)</span></NuxtLink>.
      </span>
    </label>
    <p id="terms-err" class="text-sm text-(--bad) font-semibold" :hidden="!errors.terms">{{ errors.terms }}</p>
  </div>
</template>
