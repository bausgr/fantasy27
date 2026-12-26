<script setup lang="ts">
useHead({ titleTemplate: (title) => (title ? `${title} | Fantasy Land` : 'Fantasy Land') });
</script>

<template>
  <a href="#main" class="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-(--orange) focus:text-(--on-orange) focus:px-4 focus:py-2">Skip to content</a>
  <NuxtRouteAnnouncer />
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
