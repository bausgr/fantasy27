<script setup lang="ts">
import { nextTick, ref, useTemplateRef } from 'vue';
import { emailOnlySchema } from '@shared/accounts';
import { useApi } from '~/composables/useApi';

definePageMeta({ layout: 'auth', authPanel: 'recover', middleware: 'guest' });
useHead({ title: 'Forgot password' });

const api = useApi();
const email = ref('');
const error = ref('');
const busy = ref(false);
/** The address the link was asked for (shows the "check your email" screen, which never says if it exists). */
const sentTo = ref('');
const resent = ref('');
const doneHeading = useTemplateRef<HTMLHeadingElement>('doneHeading');

async function send(address: string) {
  await api('/api/auth/forgot', { method: 'POST', body: { email: address } });
}

async function onSubmit() {
  error.value = '';
  const parsed = emailOnlySchema.safeParse({ email: email.value });
  if (!parsed.success) {
    error.value = 'Enter an email like name@example.com.';
    document.getElementById('email')?.focus();
    return;
  }
  busy.value = true;
  try {
    await send(parsed.data.email);
    sentTo.value = parsed.data.email;
    await nextTick();
    doneHeading.value?.focus();
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Something went wrong. Try again.';
  } finally {
    busy.value = false;
  }
}

async function resend() {
  resent.value = '';
  try {
    await send(sentTo.value);
    resent.value = 'If the account exists, the email is on its way.';
  } catch (err) {
    resent.value = err instanceof Error ? err.message : 'Something went wrong. Try again.';
  }
}
</script>

<template>
  <div v-if="sentTo" class="slab p-6 grid gap-4">
    <h1 ref="doneHeading" tabindex="-1" class="display font-bold text-4xl leading-none">Check your email</h1>
    <p>If <strong>{{ sentTo }}</strong> has an account, we sent a reset link. It works once, for 1 hour.</p>
    <p class="text-sm text-(--muted)">
      Nothing after a few minutes? Check your spam folder or
      <button type="button" class="underline underline-offset-4 cursor-pointer" @click="resend">send it again</button>.
    </p>
    <p role="status" class="text-sm font-semibold empty:hidden">{{ resent }}</p>
    <NuxtLink to="/login" class="btn btn-orange tag !min-h-12 text-xl">Back to sign in</NuxtLink>
  </div>
  <div v-else>
    <h1 id="forgot-title" class="display font-bold text-4xl md:text-5xl leading-none">Forgot your password?</h1>
    <p class="text-(--muted) mt-2 mb-6">Enter your email and we'll send you a link to set a new one.</p>
    <form class="grid gap-4" novalidate aria-labelledby="forgot-title" @submit.prevent="onSubmit">
      <FormField id="email" v-slot="{ describedBy, invalid }" label="Email address" :error="error">
        <input id="email" v-model="email" type="email" class="field" autocomplete="email" maxlength="254" :aria-describedby="describedBy" :aria-invalid="invalid" />
      </FormField>
      <button class="btn btn-orange tag !min-h-12 text-xl" type="submit" :disabled="busy">{{ busy ? 'Sending…' : 'Send reset link' }}</button>
    </form>
    <p class="text-sm mt-6"><NuxtLink to="/login" class="underline underline-offset-4">Back to sign in</NuxtLink></p>
  </div>
</template>
