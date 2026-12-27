<script setup lang="ts">
// Create team: name and favourite team. Players are picked on the team page while trades are open.
import { computed, nextTick, onMounted, ref } from 'vue';
import { createTeamSchema, TEAM_NAME_MAX } from '@shared/userteams';
import FormAlert from '~/components/FormAlert.vue';
import FormField from '~/components/FormField.vue';
import { ApiError } from '~/composables/useApi';
import { useGameState } from '~/composables/useGameState';
import { useSeasonTeams } from '~/composables/usePublicData';
import { useUserteamsStore } from '~/stores/userteams';

definePageMeta({ layout: 'app', middleware: 'signed-in' });
useHead({ title: 'Create team' });

const store = useUserteamsStore();
const { teams, error: teamsError } = useSeasonTeams();
const name = ref('');
const favourite = ref('');
const errors = ref<{ name?: string; favouriteTeamCode?: string }>({});
const formError = ref('');
const busy = ref(false);
// Teams can be created only while trades are open (the API refuses otherwise).
const { state: game } = useGameState();
const closed = computed(() => !!game.value && game.value.status !== 'TRADES_OPEN');

onMounted(() => void store.load());

const used = computed(() => store.teams.length);
const full = computed(() => store.list !== null && !store.canCreate);
/**
 * What a new team gets, by the Round it is created in (Chris, 2026-12-27): the current one while trades are open, else
 * the next one, with the late-join credits of one more Round played.
 */
const joining = computed(() => {
  const list = store.list;
  if (!list) return null;
  const next = closed.value && list.joiningRound;
  return {
    title: next ? `Joining in Round ${next.number + 1}` : list.joiningRound ? `Joining in ${list.joiningRound.name}` : 'Your new team',
    budget: (list.newTeamBudget + (next ? list.lateJoinPerRound : 0)).toFixed(1),
    roundsPlayed: list.roundsPlayed + (next ? 1 : 0),
  };
});

async function focusFirstError() {
  await nextTick();
  const id = errors.value.name ? 'team-name' : errors.value.favouriteTeamCode ? 'team-fav' : null;
  if (id) document.getElementById(id)?.focus();
}

async function submit() {
  formError.value = '';
  const parsed = createTeamSchema.safeParse({ name: name.value, favouriteTeamCode: favourite.value });
  if (!parsed.success) {
    const fields = parsed.error.flatten().fieldErrors;
    errors.value = { name: fields.name?.[0], favouriteTeamCode: fields.favouriteTeamCode?.[0] };
    await focusFirstError();
    return;
  }
  errors.value = {};
  busy.value = true;
  try {
    const id = await store.create(parsed.data.name, parsed.data.favouriteTeamCode);
    await navigateTo(`/team/${id}/roster`);
  } catch (err) {
    if (err instanceof ApiError && Object.keys(err.fields).length) {
      errors.value = { name: err.fields.name?.[0], favouriteTeamCode: err.fields.favouriteTeamCode?.[0] };
      await focusFirstError();
    } else {
      formError.value = err instanceof Error ? err.message : 'Your team was not created. Try again.';
    }
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-10 grid gap-10 lg:grid-cols-2 items-start">
    <section aria-labelledby="ct-h" class="slab p-6 sm:p-8">
      <p class="text-sm text-(--muted) font-semibold">Classic fantasy · {{ used }} of {{ store.maxTeams }} teams used</p>
      <h1 id="ct-h" class="display font-bold text-5xl leading-none mt-1 mb-6">Create your team</h1>
      <FormAlert v-if="store.error" :message="store.error" />
      <div v-if="full" class="grid gap-4">
        <p>You already have {{ store.maxTeams }} teams, the most a player can have.</p>
        <NuxtLink to="/team" class="btn btn-orange tag justify-self-start">My team</NuxtLink>
      </div>
      <div v-else-if="closed" class="grid gap-4" role="status">
        <p class="display font-bold text-2xl">Team creation is closed</p>
        <p>
          You can create a team when trades open<template v-if="game?.round">, after Round {{ game.round.number }} is completed</template>. Your team then plays
          from the next Round, starting from 0 points.
        </p>
        <NuxtLink to="/" class="btn btn-ghost justify-self-start">Home</NuxtLink>
      </div>
      <form v-else class="grid gap-5" novalidate @submit.prevent="submit">
        <FormAlert v-if="formError" :message="formError" />
        <FormField id="team-name" label="Team name" :hint="`3 to ${TEAM_NAME_MAX} characters. Shown in the Global League and the rankings.`" :error="errors.name">
          <template #default="{ id, describedBy, invalid }">
            <input :id="id" v-model="name" class="field" :maxlength="TEAM_NAME_MAX" autocomplete="off" :aria-describedby="describedBy" :aria-invalid="invalid" />
          </template>
        </FormField>
        <FormField id="team-fav" label="Favourite team" :error="errors.favouriteTeamCode || teamsError">
          <template #default="{ id, describedBy, invalid }">
            <select :id="id" v-model="favourite" class="field" :aria-describedby="describedBy" :aria-invalid="invalid">
              <option value="">Pick your team</option>
              <option v-for="t in teams" :key="t.code" :value="t.code">{{ t.name }}</option>
            </select>
          </template>
        </FormField>
        <button class="btn btn-orange tag !min-h-12 text-xl" type="submit" :disabled="busy">Next: pick your players</button>
      </form>
    </section>
    <section aria-labelledby="ct-info" class="grid gap-4">
      <h2 id="ct-info" class="display font-bold text-3xl">{{ joining?.title ?? 'Your new team' }}</h2>
      <dl class="grid grid-cols-2 gap-px bg-(--line) border border-(--line)">
        <div class="bg-(--panel) px-4 py-3">
          <dt class="text-xs text-(--muted)">Your budget</dt>
          <dd class="num text-4xl text-(--orange)">{{ joining?.budget ?? '–' }}</dd>
          <dd v-if="store.list && joining" class="text-xs text-(--muted)">{{ store.list.budget.toFixed(1) }} + {{ store.list.lateJoinPerRound.toFixed(1) }} × {{ joining.roundsPlayed }} Rounds played</dd>
        </div>
        <div class="bg-(--panel) px-4 py-3">
          <dt class="text-xs text-(--muted)">Picking players</dt>
          <dd class="num text-4xl">Trades open</dd>
          <dd class="text-xs text-(--muted)">The team counts from the Round you first save it</dd>
        </div>
      </dl>
      <ul class="slab divide-y divide-(--line)">
        <li class="px-4 py-3">
          <p class="display font-bold text-lg">10 players + 1 coach</p>
          <p class="text-sm text-(--muted)">4 guards, 4 forwards, 2 centers and a head coach.</p>
        </li>
        <li class="px-4 py-3">
          <p class="display font-bold text-lg">Max {{ store.list?.maxPerClub ?? 4 }} per club</p>
          <p class="text-sm text-(--muted)">At most {{ store.list?.maxPerClub ?? 4 }} players from the same EuroLeague team.</p>
        </li>
        <li class="px-4 py-3">
          <p class="display font-bold text-lg">Unlimited trades in your first Round</p>
          <p class="text-sm text-(--muted)">A new team buys and sells freely in the Round it is created.</p>
        </li>
      </ul>
    </section>
  </div>
</template>
