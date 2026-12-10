<script setup lang="ts">
import type { NuxtError } from '#app';

const props = defineProps<{ error: NuxtError }>();
useHead({ title: props.error.statusCode === 404 ? 'Page not found' : 'Something went wrong' });
</script>

<template>
  <main id="main" class="min-h-dvh grid place-items-center px-4">
    <div class="slab p-8 grid gap-4 max-w-[480px] w-full">
      <h1 class="display font-bold text-4xl leading-none">{{ error.statusCode === 404 ? 'Page not found' : 'Something went wrong' }}</h1>
      <p class="text-(--muted)">{{ error.statusCode === 404 ? 'This page does not exist.' : 'Try again in a moment.' }}</p>
      <button type="button" class="btn btn-orange tag" @click="clearError({ redirect: '/' })">Go to the start page</button>
    </div>
  </main>
</template>
