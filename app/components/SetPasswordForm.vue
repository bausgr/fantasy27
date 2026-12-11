<!-- Choose a password with a one-time reset token (POST /api/auth/reset): used by the reset link page and by the
     verify page when the link was opened away from the sign-up browser. Saving ends every other session and
     signs in; the page decides where to go next. -->
<script setup lang="ts">
import { nextTick, ref, useTemplateRef } from 'vue';
import { passwordField } from '@shared/accounts';
import FormAlert from './FormAlert.vue';
import PasswordInput from './PasswordInput.vue';
import { ApiError, apiRequest } from '~/composables/useApi';
import type { SessionUser } from '~/types/api';
import { apiFieldErrors, errorSummary, focusFirstInvalid, type FieldErrors } from '~/utils/form-errors';

const props = withDefaults(defineProps<{ token: string; labelledby: string; passwordLabel?: string }>(), { passwordLabel: 'New password' });
const emit = defineEmits<{ saved: [user: SessionUser]; expired: [] }>();

const form = useTemplateRef<HTMLFormElement>('form');
const password = ref('');
const repeat = ref('');
const errors = ref<FieldErrors>({});
const formError = ref('');
const busy = ref(false);

async function fail(found: FieldErrors) {
  errors.value = found;
  formError.value = errorSummary(found);
  await nextTick();
  focusFirstInvalid(form.value);
}

async function onSubmit() {
  errors.value = {};
  formError.value = '';
  const found: FieldErrors = {};
  const rule = passwordField.safeParse(password.value);
  if (!rule.success) found.password = rule.error.issues[0]?.message ?? 'Choose another password.';
  if (!found.password && repeat.value !== password.value) found.repeat = repeat.value ? 'The passwords do not match.' : 'Repeat your password.';
  if (Object.keys(found).length) return fail(found);

  busy.value = true;
  try {
    const res = await apiRequest<{ user: SessionUser }>('/api/auth/reset', { method: 'POST', body: { token: props.token, password: password.value } });
    emit('saved', res.user);
  } catch (err) {
    if (err instanceof ApiError && Object.keys(err.fields).length) await fail(apiFieldErrors(err.fields));
    else if (err instanceof ApiError && err.status === 400) emit('expired');
    else formError.value = err instanceof Error ? err.message : 'Something went wrong. Try again.';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form ref="form" class="grid gap-4" novalidate :aria-labelledby="labelledby" @submit.prevent="onSubmit">
    <FormAlert :message="formError" />
    <PasswordInput id="password" v-model="password" :label="passwordLabel" autocomplete="new-password" rules :error="errors.password" />
    <PasswordInput id="repeat" v-model="repeat" :label="`Repeat ${passwordLabel.toLowerCase()}`" autocomplete="new-password" :error="errors.repeat" />
    <button class="btn btn-orange tag !min-h-12 text-xl" type="submit" :disabled="busy || !token">{{ busy ? 'Saving…' : 'Save and sign in' }}</button>
  </form>
</template>
