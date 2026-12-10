<script setup lang="ts">
import { nextTick, ref, useTemplateRef } from 'vue';
import { emailOnlySchema } from '@shared/accounts';
import { ApiError, useApi } from '~/composables/useApi';
import { useGoogleSignIn } from '~/composables/usePublicData';
import { useSessionStore } from '~/stores/session';
import type { SessionUser } from '~/types/api';
import { errorSummary, focusFirstInvalid, type FieldErrors } from '~/utils/form-errors';
import { safeNext } from '~/utils/safe-next';

definePageMeta({ layout: 'auth', authPanel: 'signin', middleware: 'guest' });
useHead({ title: 'Sign in' });

const api = useApi();
const route = useRoute();
const session = useSessionStore();
const googleEnabled = useGoogleSignIn();
const form = useTemplateRef<HTMLFormElement>('form');

const email = ref('');
const password = ref('');
const remember = ref(false);
const errors = ref<FieldErrors>({});
const formError = ref('');
const busy = ref(false);
/** Set after a correct password on an account whose email isn't verified yet. */
const unverified = ref('');
const resent = ref('');

const NOTICES: Record<string, string> = {
  google: 'Google sign-in did not finish. Try again, or sign in with your email.',
  'google-admin': 'Admin accounts sign in with their email and password, not Google.',
  deleted: 'Your account was deleted.',
  expired: 'Your session ended. Sign in again.',
};
const notice = NOTICES[String(route.query.error ?? '')] ?? (route.query.deleted ? NOTICES.deleted : route.query.expired ? NOTICES.expired : '');

async function fail(found: FieldErrors) {
  errors.value = found;
  formError.value = errorSummary(found);
  await nextTick();
  focusFirstInvalid(form.value);
}

async function onSubmit() {
  errors.value = {};
  formError.value = '';
  unverified.value = '';
  resent.value = '';
  const found: FieldErrors = {};
  const parsedEmail = emailOnlySchema.safeParse({ email: email.value });
  if (!email.value.trim()) found.email = 'Enter your email.';
  else if (!parsedEmail.success) found.email = 'Enter an email like name@example.com.';
  if (!password.value) found.password = 'Enter your password.';
  if (Object.keys(found).length) return fail(found);

  busy.value = true;
  try {
    const res = await api<{ user: SessionUser }>('/api/auth/login', {
      method: 'POST',
      body: { email: parsedEmail.data!.email, password: password.value, remember: remember.value },
    });
    session.signedIn(res.user);
    await navigateTo(safeNext(route.query.next));
  } catch (err) {
    if (err instanceof ApiError && err.code === 'EMAIL_NOT_VERIFIED') unverified.value = parsedEmail.data!.email;
    else formError.value = err instanceof Error ? err.message : 'Something went wrong. Try again.';
  } finally {
    busy.value = false;
  }
}

async function resend() {
  resent.value = '';
  try {
    await api('/api/auth/resend-verification', { method: 'POST', body: { email: unverified.value } });
    resent.value = 'A new verification link is on its way.';
  } catch (err) {
    resent.value = err instanceof Error ? err.message : 'Something went wrong. Try again.';
  }
}
</script>

<template>
  <div>
    <h1 id="login-title" class="display font-bold text-4xl md:text-5xl leading-none">Welcome back</h1>
    <p class="text-(--muted) mt-2">Sign in to set your lineup.</p>
    <StatusNote v-if="notice" class="mt-4">{{ notice }}</StatusNote>
    <nav aria-label="Account" class="grid grid-cols-2 gap-1 mt-6 mb-6">
      <NuxtLink to="/login" aria-current="page" class="chip tag !min-h-11 text-lg grid place-items-center">Sign in</NuxtLink>
      <NuxtLink to="/signup" class="chip tag !min-h-11 text-lg grid place-items-center">Create account</NuxtLink>
    </nav>
    <form ref="form" class="grid gap-4" novalidate aria-labelledby="login-title" @submit.prevent="onSubmit">
      <FormAlert :message="formError" />
      <StatusNote v-if="unverified">
        <p class="font-semibold">Verify your email first.</p>
        <p class="text-(--muted)">
          Open the link we sent to {{ unverified }}.
          <button type="button" class="underline underline-offset-4 text-(--text) cursor-pointer min-h-8" @click="resend">Send it again</button>
        </p>
        <p v-if="resent" class="mt-1">{{ resent }}</p>
      </StatusNote>
      <FormField id="email" v-slot="{ describedBy, invalid }" label="Email" :error="errors.email">
        <input id="email" v-model="email" type="email" class="field" autocomplete="email" maxlength="254" :aria-describedby="describedBy" :aria-invalid="invalid" />
      </FormField>
      <PasswordInput id="password" v-model="password" label="Password" autocomplete="current-password" :error="errors.password" />
      <div class="flex items-center justify-between gap-3">
        <label class="flex items-center gap-2 min-h-11 cursor-pointer"><input v-model="remember" type="checkbox" class="w-4 h-4 accent-(--orange)" /> Keep me signed in</label>
        <NuxtLink to="/forgot-password" class="text-sm font-semibold underline underline-offset-4 hover:text-(--orange)">Forgot password?</NuxtLink>
      </div>
      <button class="btn btn-orange tag !min-h-12 text-xl mt-1" type="submit" :disabled="busy">{{ busy ? 'Signing in…' : 'Sign in' }}</button>
    </form>
    <div v-if="googleEnabled" class="grid gap-4 mt-4">
      <p class="or">or</p>
      <GoogleButton />
    </div>
  </div>
</template>
