<script setup lang="ts">
// Create a league (Classic): name, private or public, first Round, most teams. Then its code, or "Your league is open".
import { computed, nextTick, onMounted, ref, useTemplateRef } from 'vue';
import { createLeagueSchema, LEAGUE_NAME_MAX } from '@shared/leagues';
import FormAlert from '~/components/FormAlert.vue';
import FormField from '~/components/FormField.vue';
import LeagueCodeDialog from '~/components/leagues/LeagueCodeDialog.vue';
import LeagueHead from '~/components/leagues/LeagueHead.vue';
import LeagueIcon from '~/components/leagues/LeagueIcon.vue';
import NeedTeam from '~/components/leagues/NeedTeam.vue';
import TeamSelect from '~/components/leagues/TeamSelect.vue';
import { ApiError, apiRequest } from '~/composables/useApi';
import { useGameState } from '~/composables/useGameState';
import { teamInQuery, useLeagueTeams } from '~/composables/useLeagueTeams';
import { useUserteamsStore } from '~/stores/userteams';
import { apiFieldErrors, focusFirstInvalid, zodFieldErrors, type FieldErrors } from '~/utils/form-errors';
import { messageOf, parseMaxTeams } from '~/utils/leagues';

definePageMeta({ layout: 'app', middleware: 'signed-in' });
useHead({ title: 'Create league' });

const route = useRoute();
const store = useUserteamsStore();
const { state: game } = useGameState();
const { teams, unfinished, teamId, team, ready } = useLeagueTeams(() => teamInQuery(route.query.team));

const name = ref('');
const visibility = ref<'PRIVATE' | 'PUBLIC'>('PRIVATE');
const firstRound = ref<number | null>(null);
const max = ref('');
const rounds = ref<number[] | null>(null);
const errors = ref<FieldErrors>({});
const formError = ref('');
const busy = ref(false);
const form = useTemplateRef<HTMLFormElement>('form');
const dialog = useTemplateRef<InstanceType<typeof LeagueCodeDialog>>('dialog');
const created = ref<{ id: number; name: string; code: string | null } | null>(null);

const CHOICES = [
  { value: 'PRIVATE', icon: 'lock', title: 'Private', text: 'Only people you give the code to. Nobody else sees the league.' },
  { value: 'PUBLIC', icon: 'globe', title: 'Public', text: 'Every player can find the league and join it.' },
] as const;
const facts = computed(() => [
  { title: 'Points from the first Round on', text: `Every team's points since ${firstRound.value === null ? 'the first Round' : `Round ${firstRound.value}`} count, also for teams that join later.` },
  { title: 'Join at any time', text: 'Teams can join until the season ends, or until the league is full.' },
  { title: 'Same order as the rankings', text: 'Level on points? The better Global League rank goes first.' },
]);

async function loadRounds() {
  try {
    rounds.value = (await apiRequest<{ rounds: number[] }>('/api/leagues/options')).rounds;
    if (firstRound.value === null || !rounds.value.includes(firstRound.value)) firstRound.value = rounds.value[0] ?? null;
  } catch (err) {
    formError.value = messageOf(err);
  }
}
onMounted(loadRounds);

async function fail(found: FieldErrors) {
  errors.value = found;
  await nextTick();
  focusFirstInvalid(form.value);
}

async function submit() {
  errors.value = {};
  formError.value = '';
  const parsed = createLeagueSchema.safeParse({ teamId: teamId.value, name: name.value, visibility: visibility.value, firstRound: firstRound.value, maxTeams: parseMaxTeams(max.value) });
  if (!parsed.success) return fail(zodFieldErrors(parsed.error));
  busy.value = true;
  try {
    const made = await apiRequest<{ id: number; code: string | null }>('/api/leagues', { method: 'POST', body: parsed.data });
    created.value = { ...made, name: parsed.data.name };
    await nextTick();
    dialog.value?.open();
  } catch (err) {
    if (err instanceof ApiError && Object.keys(err.fields).length) {
      // The Round may have started while the form was open.
      if (err.fields.firstRound) await loadRounds();
      await fail(apiFieldErrors(err.fields));
    } else formError.value = messageOf(err);
  } finally {
    busy.value = false;
  }
}

/** The league exists: this form is never shown again, however the dialog was closed. */
let left = false;
function goToLeague() {
  if (!created.value || left) return;
  left = true;
  void navigateTo(`/leagues/${created.value.id}`, { replace: true });
}
</script>

<template>
  <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-8">
    <LeagueHead title="Create a league" :back="team ? { to: `/team/${team.id}`, text: team.name } : { to: '/leagues', text: 'Public leagues' }">
      <template v-if="team">You enter with <b class="text-(--text)">{{ team.name }}</b> and manage the league.</template>
    </LeagueHead>
    <p v-if="!ready" class="text-(--muted)" role="status">Loading your teams…</p>
    <section v-else-if="!team" class="bg-(--panel) rounded-[10px] p-5 sm:p-8 grid gap-4" aria-label="Your team"><NeedTeam :unfinished="unfinished" :error="store.error" /></section>
    <p v-else-if="rounds?.length === 0" class="bg-(--panel) rounded-[10px] p-5 sm:p-8" role="status">The season's last Round has started, so no new league can start.</p>
    <div v-else class="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem] items-start">
      <form ref="form" class="bg-(--panel) rounded-[10px] p-5 sm:p-8 grid gap-7" novalidate @submit.prevent="submit">
        <FormAlert :message="formError" />
        <TeamSelect id="lg-team" v-model="teamId" :teams="teams" />
        <FormField id="lg-name" v-slot="{ describedBy, invalid }" label="League name" hint="3 to 30 characters." :error="errors.name">
          <input id="lg-name" v-model="name" class="field rounded-lg" :maxlength="LEAGUE_NAME_MAX" autocomplete="off" :aria-describedby="describedBy" :aria-invalid="invalid" />
        </FormField>
        <fieldset>
          <legend class="font-semibold mb-2">Who can join?</legend>
          <div class="grid sm:grid-cols-2 gap-2">
            <label v-for="c in CHOICES" :key="c.value" class="choice !rounded-lg">
              <input v-model="visibility" type="radio" name="visibility" :value="c.value" />
              <span class="min-w-0">
                <span class="flex items-center gap-2 font-semibold"><LeagueIcon :name="c.icon" :size="18" />{{ c.title }}</span>
                <span class="block text-sm text-(--muted) mt-0.5">{{ c.text }}</span>
              </span>
            </label>
          </div>
        </fieldset>
        <div class="grid sm:grid-cols-2 gap-5 items-start">
          <FormField id="lg-round" v-slot="{ describedBy, invalid }" label="First Round" hint="You can change it until the league starts." :error="errors.firstRound">
            <select id="lg-round" v-model="firstRound" class="field rounded-lg" :aria-describedby="describedBy" :aria-invalid="invalid">
              <option v-for="r in rounds ?? []" :key="r" :value="r">Round {{ r }}{{ r === game?.round?.number ? ' (now)' : '' }}</option>
            </select>
          </FormField>
          <FormField id="lg-max" v-slot="{ describedBy, invalid }" label="Most teams (optional)" hint="Leave empty for no limit." :error="errors.maxTeams">
            <input id="lg-max" v-model="max" class="field rounded-lg" inputmode="numeric" placeholder="No limit" autocomplete="off" :aria-describedby="describedBy" :aria-invalid="invalid" />
          </FormField>
        </div>
        <button class="btn btn-orange tag !min-h-12 !text-xl" type="submit" :disabled="busy || created !== null">{{ busy ? 'Creating…' : 'Create league' }}</button>
      </form>
      <section aria-labelledby="lg-how">
        <h2 id="lg-how" class="display font-bold text-2xl mb-3">How a league works</h2>
        <ul class="grid gap-1.5">
          <li v-for="f in facts" :key="f.title" class="bg-(--panel) rounded-[10px] px-4 py-3">
            <p class="display font-bold text-lg">{{ f.title }}</p>
            <p class="text-sm text-(--muted)">{{ f.text }}</p>
          </li>
        </ul>
      </section>
    </div>
    <LeagueCodeDialog v-if="created" ref="dialog" mode="created" :league-id="created.id" :name="created.name" :code="created.code" @done="goToLeague" />
  </div>
</template>
