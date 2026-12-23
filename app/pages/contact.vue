<script setup lang="ts">
// Contact: the form (saved for the admin panel's Messages page) and quick answers with links to the rules.
import { onMounted } from 'vue';
import ContactForm from '~/components/ContactForm.vue';
import { useSessionStore } from '~/stores/session';

definePageMeta({ layout: 'app' });
useHead({ title: 'Contact us' });

const session = useSessionStore();
onMounted(() => void session.load());

const FAQ = [
  { q: 'When does my team lock?', a: 'At the first tip-off of each game day. The countdown at the top shows the time left.', anchor: 'turns' },
  { q: 'How many trades do I have?', a: 'Each Round has a set number of trades. A trade is a new player or coach you buy; sales and swaps are free. A new team has unlimited trades in the Round it is created, and some Rounds are unlimited for everyone.', anchor: 'trades' },
  { q: 'Why did my player score half?', a: 'Bench players score 50%. Move him to the court before the next lock.', anchor: 'subs' },
];
</script>

<template>
  <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-8 grid gap-10 lg:grid-cols-[1.2fr_1fr] items-start">
    <section aria-labelledby="contact-title" class="slab p-6 sm:p-8">
      <h1 id="contact-title" class="display font-bold text-4xl md:text-5xl mb-2">Contact us</h1>
      <p class="text-(--muted) mb-6">Questions about the rules, your account or a score? We usually reply within two working days.</p>
      <ClientOnly>
        <ContactForm v-if="session.checked" :user="session.user" />
        <p v-else class="text-(--muted)">Loading the form…</p>
        <template #fallback><p class="text-(--muted)">Loading the form…</p></template>
      </ClientOnly>
    </section>
    <aside aria-labelledby="faq-h" class="grid gap-3">
      <h2 id="faq-h" class="display font-bold text-3xl">Quick answers</h2>
      <details v-for="item in FAQ" :key="item.anchor" class="slab px-4 py-3">
        <summary class="cursor-pointer font-semibold min-h-8">{{ item.q }}</summary>
        <p class="text-(--muted) mt-2">{{ item.a }} <NuxtLink :to="`/rules#${item.anchor}`" class="underline underline-offset-4 text-(--text)">Read the rule</NuxtLink></p>
      </details>
    </aside>
  </div>
</template>
