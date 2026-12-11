<script setup lang="ts">
import ComingSoon from '~/components/ComingSoon.vue';

definePageMeta({ layout: 'app' });
useHead({ title: 'Standings' });
</script>

<template>
  <ComingSoon title="Standings" text="The EuroLeague standings, computed from the played games." />
</template>
