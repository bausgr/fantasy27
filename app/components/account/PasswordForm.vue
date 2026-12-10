<script setup lang="ts">
// Change the password (asks for the current one) or, for a Google-only account, set one.
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import { passwordField } from '@shared/accounts';
import FormAlert from '../FormAlert.vue';
import PasswordInput from '../PasswordInput.vue';
import { ApiError, apiRequest } from '~/composables/useApi';
import type { AccountView } from '~/types/api';
import { apiFieldErrors, errorSummary, focusFirstInvalid, type FieldErrors } from '~/utils/form-errors';

const props = defineProps<{ hasPassword: boolean }>();
const emit = defineEmits<{ saved: [account: AccountView] }>();

const form = useTemplateRef<HTMLFormElement>('form');
const current = ref('');
const next = ref('');
const repeat = ref('');
const errors = ref<FieldErrors>({});
const formError = ref('');
const done = ref('');
const saving = ref(false);
const label = computed(() => (props.hasPassword ? 'Change password' : 'Set password'));

async function fail(found: FieldErrors, message?: string) {
  errors.value = found;
  formError.value = message ?? errorSummary(found);
  await nextTick();
  focusFirstInvalid(form.value);
}

async function onSubmit() {
  errors.value = {};
  formError.value = '';
  done.value = '';
  const found: FieldErrors = {};
  if (props.hasPassword && !current.value) found.currentPassword = 'Enter your current password.';
  const rule = passwordField.safeParse(next.value);
  if (!rule.success) found.newPassword = rule.error.issues[0]?.message ?? 'Choose another password.';
  if (!found.newPassword && repeat.value !== next.value) found.repeat = repeat.value ? 'The passwords do not match.' : 'Repeat your new password.';
  if (Object.keys(found).length) return fail(found);

  const hadPassword = props.hasPassword;
  saving.value = true;
  try {
    const account = await apiRequest<AccountView>('/api/account/password', {
      method: 'POST',
      body: { ...(hadPassword && { currentPassword: current.value }), newPassword: next.value },
    });
    current.value = '';
    next.value = '';
    repeat.value = '';
    done.value = hadPassword ? 'Password changed. Other devices were signed out.' : 'Password set.';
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
  <form ref="form" class="grid gap-4 max-w-[440px]" novalidate aria-labelledby="password-title" @submit.prevent="onSubmit">
    <FormAlert :message="formError" />
    <PasswordInput v-if="hasPassword" id="currentPassword" v-model="current" label="Current password" autocomplete="current-password" :error="errors.currentPassword" />
    <PasswordInput id="newPassword" v-model="next" label="New password" autocomplete="new-password" rules :error="errors.newPassword" />
    <PasswordInput id="repeatPassword" v-model="repeat" label="Repeat new password" autocomplete="new-password" :error="errors.repeat" />
    <div class="flex flex-wrap items-center gap-3">
      <button class="btn btn-orange tag" type="submit" :disabled="saving">{{ saving ? 'Saving…' : label }}</button>
      <p role="status" class="text-sm font-semibold text-(--good) empty:hidden">{{ done }}</p>
    </div>
  </form>
</template>
