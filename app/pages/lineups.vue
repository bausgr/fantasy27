<script setup lang="ts">
import ComingSoon from '~/components/ComingSoon.vue';

definePageMeta({ layout: 'app' });
useHead({ title: 'Lineups' });
</script>

<template>
  <ComingSoon title="Lineups" text="Each game's expected starting five and bench, with prices and availability." />
</template>
