<script setup lang="ts">
import ComingSoon from '~/components/ComingSoon.vue';

definePageMeta({ layout: 'app' });
useHead({ title: 'My team' });
</script>

<template>
  <ComingSoon title="My team" text="Build your team of 10 players and a head coach, pick a captain and a formation, and make trades between Rounds." />
</template>
