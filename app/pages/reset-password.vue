<script setup lang="ts">
// Reset link (BASE_URL/reset-password?token=…): set a new password, which ends every other session and signs in.
import { nextTick, onMounted, ref, useTemplateRef } from 'vue';
import { passwordField, tokenSchema } from '@shared/accounts';
import { ApiError, useApi } from '~/composables/useApi';
import { useSessionStore } from '~/stores/session';
import type { SessionUser } from '~/types/api';
import { apiFieldErrors, errorSummary, focusFirstInvalid, type FieldErrors } from '~/utils/form-errors';

definePageMeta({ layout: 'auth', authPanel: 'recover' });
useHead({ title: 'Set a new password' });

const api = useApi();
const route = useRoute();
const router = useRouter();
const session = useSessionStore();
const form = useTemplateRef<HTMLFormElement>('form');

const token = ref('');
const expired = ref(false);
const password = ref('');
const repeat = ref('');
const errors = ref<FieldErrors>({});
const formError = ref('');
const busy = ref(false);

onMounted(async () => {
  const parsed = tokenSchema.safeParse({ token: route.query.token });
  // Keep the token in memory only.
  await router.replace({ query: {} });
  if (parsed.success) token.value = parsed.data.token;
  else expired.value = true;
});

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
  if (!found.password && repeat.value !== password.value) found.repeat = repeat.value ? 'The passwords do not match.' : 'Repeat your new password.';
  if (Object.keys(found).length) return fail(found);

  busy.value = true;
  try {
    const res = await api<{ user: SessionUser }>('/api/auth/reset', { method: 'POST', body: { token: token.value, password: password.value } });
    session.signedIn(res.user);
    await navigateTo({ path: '/welcome', query: { from: 'reset' } });
  } catch (err) {
    if (err instanceof ApiError && Object.keys(err.fields).length) await fail(apiFieldErrors(err.fields));
    else if (err instanceof ApiError && err.status === 400) expired.value = true;
    else formError.value = err instanceof Error ? err.message : 'Something went wrong. Try again.';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div v-if="expired" class="slab p-6 grid gap-4">
    <h1 class="display font-bold text-4xl leading-none">This link no longer works</h1>
    <p>Reset links work once, for 1 hour. Ask for a new one.</p>
    <NuxtLink to="/forgot-password" class="btn btn-orange tag !min-h-12 text-xl">Send a new link</NuxtLink>
  </div>
  <div v-else>
    <h1 id="reset-title" class="display font-bold text-4xl md:text-5xl leading-none">Set a new password</h1>
    <p class="text-(--muted) mt-2 mb-6">You'll be signed out on your other devices.</p>
    <form ref="form" class="grid gap-4" novalidate aria-labelledby="reset-title" @submit.prevent="onSubmit">
      <FormAlert :message="formError" />
      <PasswordInput id="password" v-model="password" label="New password" autocomplete="new-password" rules :error="errors.password" />
      <PasswordInput id="repeat" v-model="repeat" label="Repeat new password" autocomplete="new-password" :error="errors.repeat" />
      <button class="btn btn-orange tag !min-h-12 text-xl" type="submit" :disabled="busy || !token">{{ busy ? 'Saving…' : 'Save and sign in' }}</button>
    </form>
  </div>
</template>
