<!-- Starts Google sign-in on the server (a full page navigation, not a router link). -->
<script setup lang="ts">
import GoogleIcon from './GoogleIcon.vue';
</script>

<template>
  <a href="/api/auth/google" class="btn btn-google"><GoogleIcon />Continue with Google</a>
</template>
