<script setup lang="ts">
import FormAlert from '../FormAlert.vue';
import FormField from '../FormField.vue';
import type { PublicTeam } from '~/types/api';
import type { FieldErrors } from '~/utils/form-errors';
import type { SignupDraft } from '~/utils/signup-draft';

defineProps<{ errors: FieldErrors; teams: PublicTeam[]; teamsError?: string }>();
const draft = defineModel<SignupDraft>('draft', { required: true });
</script>

<template>
  <fieldset class="grid gap-2">
    <legend class="font-semibold mb-2">Competition</legend>
    <label class="slab flex items-center gap-3 px-4 min-h-12 cursor-pointer">
      <input type="radio" name="competition" value="EL" checked class="w-5 h-5 accent-(--orange)" /> EuroLeague
    </label>
    <label class="slab flex items-center gap-3 px-4 min-h-12 text-(--muted)">
      <input type="radio" name="competition" value="EC" disabled class="w-5 h-5" /> EuroCup
      <span class="ml-auto text-xs">Coming later</span>
    </label>
  </fieldset>
  <FormAlert :message="teamsError" />
  <FormField
    id="favouriteTeamCode"
    v-slot="{ describedBy, invalid }"
    label="Favourite team"
    hint="You can change it later in your account settings."
    :error="errors.favouriteTeamCode"
  >
    <select id="favouriteTeamCode" v-model="draft.favouriteTeamCode" class="field" :aria-describedby="describedBy" :aria-invalid="invalid">
      <option value="">Pick your team</option>
      <option v-for="team in teams" :key="team.code" :value="team.code">{{ team.name }}</option>
    </select>
  </FormField>
</template>
