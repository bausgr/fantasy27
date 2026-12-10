<script setup lang="ts">
// Profile on the account page: names, country, city, date of birth, favourite team. The email is shown, locked.
import { nextTick, reactive, ref, useTemplateRef } from 'vue';
import { profileFields } from '@shared/accounts';
import { countryOptions } from '@shared/countries';
import FormAlert from '../FormAlert.vue';
import FormField from '../FormField.vue';
import { ApiError, apiRequest } from '~/composables/useApi';
import type { AccountView, PublicTeam } from '~/types/api';
import { apiFieldErrors, errorSummary, focusFirstInvalid, zodFieldErrors, type FieldErrors } from '~/utils/form-errors';
import { latestBirthDate } from '~/utils/signup-draft';

const props = defineProps<{ account: AccountView; teams: PublicTeam[] }>();
const emit = defineEmits<{ saved: [account: AccountView] }>();

const countries = countryOptions();
const maxDate = latestBirthDate();
const form = useTemplateRef<HTMLFormElement>('form');
const values = reactive({
  firstName: props.account.firstName ?? '',
  lastName: props.account.lastName ?? '',
  countryCode: props.account.countryCode ?? '',
  city: props.account.city ?? '',
  dateOfBirth: props.account.dateOfBirth ?? '',
  favouriteTeamCode: props.account.favouriteTeamCode ?? '',
});
const errors = ref<FieldErrors>({});
const formError = ref('');
const saved = ref('');
const saving = ref(false);

async function fail(found: FieldErrors, message?: string) {
  errors.value = found;
  formError.value = message ?? errorSummary(found);
  await nextTick();
  focusFirstInvalid(form.value);
}

async function onSubmit() {
  errors.value = {};
  formError.value = '';
  saved.value = '';
  const parsed = profileFields.safeParse(values);
  if (!parsed.success) return fail(zodFieldErrors(parsed.error));
  saving.value = true;
  try {
    const account = await apiRequest<AccountView>('/api/account', { method: 'PATCH', body: parsed.data });
    saved.value = 'Profile saved.';
    emit('saved', account);
  } catch (err) {
    if (err instanceof ApiError && Object.keys(err.fields).length) await fail(apiFieldErrors(err.fields));
    else formError.value = err instanceof Error ? err.message : 'Something went wrong. Try again.';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <form ref="form" class="grid gap-4" novalidate aria-labelledby="profile-title" @submit.prevent="onSubmit">
    <FormAlert :message="formError" />
    <div class="grid sm:grid-cols-2 gap-4">
      <FormField id="firstName" v-slot="{ describedBy, invalid }" label="First name" :error="errors.firstName">
        <input id="firstName" v-model="values.firstName" class="field" autocomplete="given-name" maxlength="60" :aria-describedby="describedBy" :aria-invalid="invalid" />
      </FormField>
      <FormField id="lastName" v-slot="{ describedBy, invalid }" label="Last name" :error="errors.lastName">
        <input id="lastName" v-model="values.lastName" class="field" autocomplete="family-name" maxlength="60" :aria-describedby="describedBy" :aria-invalid="invalid" />
      </FormField>
    </div>
    <FormField id="email" v-slot="{ describedBy }" label="Email address" hint="Your email can't be changed here. To change it, contact us.">
      <input id="email" :value="account.email" type="email" class="field" readonly :aria-describedby="describedBy" />
    </FormField>
    <div class="grid sm:grid-cols-2 gap-4">
      <FormField id="countryCode" v-slot="{ describedBy, invalid }" label="Country" :error="errors.countryCode">
        <select id="countryCode" v-model="values.countryCode" class="field" autocomplete="country" :aria-describedby="describedBy" :aria-invalid="invalid">
          <option value="">Select your country</option>
          <option v-for="[code, name] in countries" :key="code" :value="code">{{ name }}</option>
        </select>
      </FormField>
      <FormField id="city" v-slot="{ describedBy, invalid }" label="City" :error="errors.city">
        <input id="city" v-model="values.city" class="field" autocomplete="address-level2" maxlength="80" :aria-describedby="describedBy" :aria-invalid="invalid" />
      </FormField>
      <FormField id="dateOfBirth" v-slot="{ describedBy, invalid }" label="Date of birth" :error="errors.dateOfBirth">
        <input
          id="dateOfBirth"
          v-model="values.dateOfBirth"
          type="date"
          class="field"
          autocomplete="bday"
          min="1900-01-01"
          :max="maxDate"
          :aria-describedby="describedBy"
          :aria-invalid="invalid"
        />
      </FormField>
      <FormField id="favouriteTeamCode" v-slot="{ describedBy, invalid }" label="Favourite team" :error="errors.favouriteTeamCode">
        <select id="favouriteTeamCode" v-model="values.favouriteTeamCode" class="field" :aria-describedby="describedBy" :aria-invalid="invalid">
          <option value="">Pick your team</option>
          <option v-for="team in teams" :key="team.code" :value="team.code">{{ team.name }}</option>
        </select>
      </FormField>
    </div>
    <div class="flex flex-wrap items-center gap-3">
      <button class="btn btn-orange tag" type="submit" :disabled="saving">{{ saving ? 'Saving…' : 'Save profile' }}</button>
      <p role="status" class="text-sm font-semibold text-(--good) empty:hidden">{{ saved }}</p>
    </div>
  </form>
</template>
