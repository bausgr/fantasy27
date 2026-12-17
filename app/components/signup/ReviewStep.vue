<script setup lang="ts">
import { computed } from 'vue';
import { countryOptions } from '@shared/countries';
import type { PublicTeam } from '~/types/api';
import type { SignupDraft } from '~/utils/signup-draft';
import { NAME_SHOWN_NOTE } from '~/utils/privacy-notes';

const props = defineProps<{ draft: SignupDraft; teams: PublicTeam[] }>();
const emit = defineEmits<{ edit: [step: number] }>();

const countryNames = new Map<string, string>(countryOptions());
const birthDate = (value: string) =>
  value ? new Date(`${value}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';

/** Label, value, and the step that edits it (none for fixed values). */
const rows = computed<Array<{ label: string; value: string; step?: number; note?: string }>>(() => [
  { label: 'First name', value: props.draft.firstName, step: 0 },
  { label: 'Last name', value: props.draft.lastName, step: 0 },
  { label: 'Email', value: props.draft.email, note: '(locked)' },
  { label: 'Country', value: countryNames.get(props.draft.countryCode) ?? '', step: 0 },
  { label: 'Language', value: 'English' },
  { label: 'E-mail notifications', value: props.draft.marketingOptIn ? 'On' : 'Off', step: 0 },
  { label: 'Date of birth', value: birthDate(props.draft.dateOfBirth), step: 1 },
  { label: 'City', value: props.draft.city, step: 1 },
  { label: 'Favourite team', value: props.teams.find((t) => t.code === props.draft.favouriteTeamCode)?.name ?? '', step: 2 },
]);
</script>

<template>
  <p class="text-sm text-(--muted) mb-3">{{ NAME_SHOWN_NOTE }}</p>
  <dl class="slab divide-y divide-(--line)">
    <div v-for="row in rows" :key="row.label" class="grid grid-cols-[9rem_1fr_auto] sm:grid-cols-[12rem_1fr_auto] items-center gap-3 px-4 py-2.5">
      <dt class="text-sm text-(--muted) uppercase tracking-wide">{{ row.label }}</dt>
      <dd class="font-semibold min-w-0 break-words">
        {{ row.value }} <span v-if="row.note" class="text-xs text-(--muted) font-normal">{{ row.note }}</span>
      </dd>
      <dd>
        <button
          v-if="row.step !== undefined"
          type="button"
          class="text-sm underline underline-offset-4 hover:text-(--orange) min-h-11 px-1 cursor-pointer"
          :aria-label="`Edit ${row.label.toLowerCase()}`"
          @click="emit('edit', row.step)"
        >
          Edit
        </button>
      </dd>
    </div>
  </dl>
</template>
