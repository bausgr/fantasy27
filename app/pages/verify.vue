<script setup lang="ts">
// Email verification link (BASE_URL/verify?token=…). The token is posted from the page, so a mail scanner that
// only opens the link can't use it up. It is dropped from the address bar once read. The API signs in only the
// browser that signed up (src/auth/account-flows.ts); anywhere else the email is confirmed, the sign-up password is
// cleared and the owner chooses a password here (with the one-time reset token in the answer).
import { nextTick, onMounted, ref, useTemplateRef } from 'vue';
import { emailOnlySchema, tokenSchema } from '@shared/accounts';
import SetPasswordForm from '~/components/SetPasswordForm.vue';
import { ApiError, useApi } from '~/composables/useApi';
import { useSessionStore } from '~/stores/session';
import type { SessionUser } from '~/types/api';

definePageMeta({ layout: 'auth', authPanel: 'recover' });
useHead({ title: 'Verify your email' });

const api = useApi();
const route = useRoute();
const router = useRouter();
const session = useSessionStore();
const state = ref<'verifying' | 'done' | 'confirmed' | 'expired' | 'error'>('verifying');
// A failure that isn't a dead link (network, rate limit, server error): the token is kept so the visitor can retry.
const errorMessage = ref('');
let token = '';
const doneHeading = useTemplateRef<HTMLHeadingElement>('doneHeading');
/** Set when the link was opened away from the sign-up browser: the owner chooses a password with it. */
const resetToken = ref('');
/** Whose account that is, shown with the password form: the link may be somebody else's, passed on. */
const accountEmail = ref('');

const email = ref('');
const emailError = ref('');
const sent = ref('');

onMounted(async () => {
  const parsed = tokenSchema.safeParse({ token: route.query.token });
  await router.replace({ query: {} });
  if (!parsed.success) {
    state.value = 'expired';
    return;
  }
  token = parsed.data.token;
  await verify();
});

async function verify() {
  state.value = 'verifying';
  try {
    const res = await api<{ user?: SessionUser; verified?: true; resetToken?: string; email?: string }>('/api/auth/verify', { method: 'POST', body: { token } });
    if (res.user) {
      session.signedIn(res.user);
      state.value = 'done';
    } else {
      resetToken.value = res.resetToken ?? '';
      accountEmail.value = res.email ?? '';
      state.value = 'confirmed';
    }
    await nextTick();
    doneHeading.value?.focus();
  } catch (err) {
    if (err instanceof ApiError && err.status === 400) {
      state.value = 'expired';
      return;
    }
    errorMessage.value = err instanceof Error ? err.message : 'Something went wrong. Try again.';
    state.value = 'error';
  }
}

async function onPasswordSaved(user: SessionUser) {
  session.signedIn(user);
  await navigateTo('/welcome');
}

async function resend() {
  emailError.value = '';
  sent.value = '';
  const parsed = emailOnlySchema.safeParse({ email: email.value });
  if (!parsed.success) {
    emailError.value = 'Enter an email like name@example.com.';
    document.getElementById('email')?.focus();
    return;
  }
  try {
    await api('/api/auth/resend-verification', { method: 'POST', body: parsed.data });
    sent.value = 'If that address still needs verifying, a new link is on its way.';
  } catch (err) {
    emailError.value = err instanceof Error ? err.message : 'Something went wrong. Try again.';
  }
}
</script>

<template>
  <div v-if="state === 'verifying'" class="slab p-6 grid gap-4 justify-items-start" role="status">
    <span class="spin w-10 h-10 rounded-full border-4 border-(--line) border-t-(--orange)" aria-hidden="true"></span>
    <h1 class="display font-bold text-4xl leading-none">Verifying your email…</h1>
    <p class="text-(--muted)">This takes a moment.</p>
  </div>
  <div v-else-if="state === 'done'" class="slab p-6 grid gap-4">
    <span class="w-14 h-14 grid place-items-center bg-(--orange) text-(--on-orange)" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10" /></svg>
    </span>
    <h1 ref="doneHeading" tabindex="-1" class="display font-bold text-4xl leading-none">Email verified</h1>
    <p>Your account is active and you're signed in.</p>
    <NuxtLink to="/welcome" class="btn btn-orange tag !min-h-12 text-xl">Continue</NuxtLink>
  </div>
  <div v-else-if="state === 'confirmed'" class="slab p-6 grid gap-4">
    <span class="w-14 h-14 grid place-items-center bg-(--orange) text-(--on-orange)" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10" /></svg>
    </span>
    <h1 id="confirmed-title" ref="doneHeading" tabindex="-1" class="display font-bold text-4xl leading-none">Email verified</h1>
    <template v-if="resetToken">
      <p>
        You opened the link in a different browser from the one you signed up in, so choose your password now. This
        keeps your account safe if someone else signed up with your email.
      </p>
      <p v-if="accountEmail">
        This account belongs to <strong class="break-words">{{ accountEmail }}</strong>. Not your address? Close this page.
      </p>
      <SetPasswordForm :token="resetToken" labelledby="confirmed-title" password-label="Password" @saved="onPasswordSaved" @expired="resetToken = ''" />
    </template>
    <template v-else>
      <p>Your account is active. Sign in to continue.</p>
      <NuxtLink to="/login" class="btn btn-orange tag !min-h-12 text-xl">Sign in</NuxtLink>
      <p class="text-sm text-(--muted)">
        Forgot your password?
        <NuxtLink to="/forgot-password" class="underline underline-offset-4 hover:text-(--orange)">Set a new one</NuxtLink>
      </p>
    </template>
  </div>
  <div v-else-if="state === 'error'" class="slab p-6 grid gap-4 justify-items-start">
    <h1 class="display font-bold text-4xl leading-none">We couldn't verify your email yet</h1>
    <FormAlert :message="errorMessage" />
    <p class="text-(--muted)">Your link still works. Try again in a moment.</p>
    <button class="btn btn-orange tag !min-h-12 text-xl" type="button" @click="verify">Try again</button>
  </div>
  <div v-else>
    <h1 id="expired-title" class="display font-bold text-4xl md:text-5xl leading-none">This link no longer works</h1>
    <p class="text-(--muted) mt-2 mb-6">
      Verification links work once, for 24 hours. If you already verified, just sign in. Otherwise ask for a new link.
    </p>
    <StatusNote tone="good" class="mb-4">{{ sent }}</StatusNote>
    <form class="grid gap-4" novalidate aria-labelledby="expired-title" @submit.prevent="resend">
      <FormField id="email" v-slot="{ describedBy, invalid }" label="Email address" :error="emailError">
        <input id="email" v-model="email" type="email" class="field" autocomplete="email" maxlength="254" :aria-describedby="describedBy" :aria-invalid="invalid" />
      </FormField>
      <button class="btn btn-orange tag !min-h-12 text-xl" type="submit">Send a new link</button>
    </form>
    <p class="text-sm mt-6"><NuxtLink to="/login" class="underline underline-offset-4">Back to sign in</NuxtLink></p>
  </div>
</template>
