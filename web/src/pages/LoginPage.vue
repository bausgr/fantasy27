<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '@/api/client';
import FormField from '@/components/FormField.vue';
import FormMessage from '@/components/FormMessage.vue';
import { useSubmit } from '@/composables/useSubmit';
import { safeRedirect } from '@/router';
import { useSessionStore } from '@/stores/session';

const route = useRoute();
const router = useRouter();
const session = useSessionStore();
const { saving, message, run } = useSubmit();

const email = ref('');
const password = ref('');
const remember = ref(false);
const demo = ref<{ email: string; password: string } | null>(null);

onMounted(async () => {
  // Only answers when DEMO_LOGIN=true (local / Preview), so the password never ships in the bundle.
  demo.value = await api<{ email: string; password: string }>('/api/auth/demo').catch(() => null);
});

function fillDemo() {
  if (!demo.value) return;
  email.value = demo.value.email;
  password.value = demo.value.password;
}

async function submit() {
  const result = await run(() => session.login(email.value, password.value, remember.value));
  if (result.ok) await router.replace(safeRedirect(route.query['redirect']));
}
</script>

<template>
  <main class="flex min-h-screen items-center justify-center bg-slate-50 p-4">
    <div class="w-full max-w-sm">
      <div class="mb-8 flex flex-col items-center gap-3 text-center">
        <span class="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-600 text-xl text-white"><i class="fa-solid fa-basketball" aria-hidden="true"></i></span>
        <h1 class="text-2xl font-bold text-slate-900">Fantasy27 Admin</h1>
        <p class="text-sm text-slate-600">Sign in to manage teams, players, games and stats.</p>
      </div>
      <form class="card space-y-4 p-6" novalidate @submit.prevent="submit">
        <FormMessage :message="message" />
        <FormField v-model="email" label="Email" type="email" autocomplete="username" required />
        <FormField v-model="password" label="Password" type="password" autocomplete="current-password" required />
        <label class="flex items-center gap-2 text-sm text-slate-700">
          <input v-model="remember" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> Keep me signed in for 30 days
        </label>
        <button type="submit" class="btn-primary w-full" :disabled="saving">
          <i v-if="saving" class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>Sign in
        </button>
        <button v-if="demo" type="button" class="btn-secondary w-full" @click="fillDemo">Fill in the demo login</button>
      </form>
      <p class="mt-6 text-center text-xs text-slate-600">Administrators only. Ask an administrator for an account.</p>
    </div>
  </main>
</template>
