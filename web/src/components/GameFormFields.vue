<script setup lang="ts">
import type { Team } from '@/api/types';
import { browserTimeZone } from '@/lib/game';
import FormField from './FormField.vue';

export interface GameForm {
  game: string;
  homeCode: string;
  awayCode: string;
  gameday: string;
  round: string;
  groupName: string;
  date: string;
  startTime: string;
  endTime: string;
  arenaCode: string;
  arenaName: string;
  arenaCapacity: string;
  homeTv: string;
  awayTv: string;
  confirmedDate: boolean;
  confirmedTime: boolean;
  played: boolean;
  /** datetime-local value in the browser's time zone */
  tipOffAt: string;
  homeScore: string;
  awayScore: string;
  overtimes: string;
  homeOtPoints: string;
  awayOtPoints: string;
}

const form = defineModel<GameForm>({ required: true });
defineProps<{ errors: Record<string, string | undefined>; creating: boolean; teams: Team[] }>();
const timeZone = browserTimeZone();
</script>

<template>
  <div class="grid gap-4 sm:grid-cols-3">
    <template v-if="creating">
      <FormField v-model="form.game" label="Game number" type="number" :error="errors['game']" required />
      <FormField label="Home team" :error="errors['homeCode']" required>
        <template #default="{ id, invalid, describedBy }">
          <select :id="id" v-model="form.homeCode" class="field" :aria-invalid="invalid || undefined" :aria-describedby="describedBy">
            <option value="" disabled>Choose</option>
            <option v-for="t in teams" :key="t.code" :value="t.code">{{ t.name }}</option>
          </select>
        </template>
      </FormField>
      <FormField label="Away team" :error="errors['awayCode']" required>
        <template #default="{ id, invalid, describedBy }">
          <select :id="id" v-model="form.awayCode" class="field" :aria-invalid="invalid || undefined" :aria-describedby="describedBy">
            <option value="" disabled>Choose</option>
            <option v-for="t in teams" :key="t.code" :value="t.code">{{ t.name }}</option>
          </select>
        </template>
      </FormField>
    </template>
    <FormField v-model="form.date" label="Date" type="date" :error="errors['date']" required />
    <FormField v-model="form.startTime" label="Start time" type="time" :error="errors['startTime']" />
    <FormField v-model="form.endTime" label="End time" type="time" :error="errors['endTime']" />
    <FormField v-model="form.gameday" label="Round number" type="number" :error="errors['gameday']" required />
    <FormField v-model="form.round" label="Phase code" hint="e.g. RS, PI, PO, FF" :error="errors['round']" required />
    <FormField v-model="form.groupName" label="Group" :error="errors['groupName']" required />
    <FormField v-model="form.arenaName" label="Arena" :error="errors['arenaName']" />
    <FormField v-model="form.arenaCode" label="Arena code" :error="errors['arenaCode']" />
    <FormField v-model="form.arenaCapacity" label="Capacity" type="number" :error="errors['arenaCapacity']" />
    <FormField v-model="form.homeTv" label="Home TV code" :error="errors['homeTv']" />
    <FormField v-model="form.awayTv" label="Away TV code" :error="errors['awayTv']" />
    <FormField v-model="form.tipOffAt" label="Tip-off" type="datetime-local" :hint="`Your time zone: ${timeZone}`" :error="errors['tipOffAt']" />
    <FormField v-model="form.homeScore" label="Home score" type="number" :error="errors['homeScore']" />
    <FormField v-model="form.awayScore" label="Away score" type="number" :error="errors['awayScore']" />
    <FormField v-model="form.overtimes" label="Overtimes" type="number" hint="Number of extra periods" :error="errors['overtimes']" />
    <FormField v-model="form.homeOtPoints" label="Home points in overtime" type="number" hint="Part of the home score; standings leave them out" :error="errors['homeOtPoints']" />
    <FormField v-model="form.awayOtPoints" label="Away points in overtime" type="number" hint="Part of the away score; standings leave them out" :error="errors['awayOtPoints']" />
  </div>
  <fieldset class="flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-700">
    <legend class="sr-only">Flags</legend>
    <label class="flex items-center gap-2"><input v-model="form.played" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> Played</label>
    <label class="flex items-center gap-2"><input v-model="form.confirmedDate" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> Date confirmed</label>
    <label class="flex items-center gap-2"><input v-model="form.confirmedTime" type="checkbox" class="h-4 w-4 rounded border-slate-400 accent-brand-700" /> Time confirmed</label>
  </fieldset>
</template>
