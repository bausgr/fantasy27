<!-- Join a public league: with which team, then yes. Without a saved team, the way to one. -->
<script setup lang="ts">
import { ref, useTemplateRef } from 'vue';
import { LEAGUES_PER_TEAM } from '@shared/leagues';
import FormAlert from '~/components/FormAlert.vue';
import { apiRequest } from '~/composables/useApi';
import { useLeagueTeams } from '~/composables/useLeagueTeams';
import { useUserteamsStore } from '~/stores/userteams';
import { messageOf } from '~/utils/leagues';
import LeagueDialog from './LeagueDialog.vue';
import NeedTeam from './NeedTeam.vue';
import TeamSelect from './TeamSelect.vue';

/** The team the player came from, chosen first. */
const props = defineProps<{ preferred: number | null }>();
const emit = defineEmits<{ joined: [name: string] }>();
const store = useUserteamsStore();
const { teams, unfinished, teamId, team, ready } = useLeagueTeams(() => props.preferred);

const frame = useTemplateRef<InstanceType<typeof LeagueDialog>>('frame');
const league = ref<{ id: number; name: string } | null>(null);
const error = ref('');
const busy = ref(false);

function open(target: { id: number; name: string }) {
  league.value = target;
  error.value = '';
  frame.value?.open();
}
defineExpose({ open });

async function join() {
  if (!league.value || teamId.value === null) return;
  error.value = '';
  busy.value = true;
  try {
    await apiRequest('/api/leagues/join', { method: 'POST', body: { teamId: teamId.value, leagueId: league.value.id } });
    frame.value?.close();
    emit('joined', league.value.name);
  } catch (err) {
    error.value = messageOf(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <LeagueDialog ref="frame" :title="`Join ${league?.name ?? 'the league'}?`">
    <p v-if="!ready" role="status">Loading your teams…</p>
    <NeedTeam v-else-if="!team" :unfinished="unfinished" :error="store.error" />
    <template v-else>
      <TeamSelect id="join-team" v-model="teamId" :teams="teams" />
      <p>You join with <b>{{ team.name }}</b>. All its points since the league's first Round count.</p>
      <p class="text-sm text-(--muted)">A team can be in {{ LEAGUES_PER_TEAM }} leagues. You can leave at any time.</p>
      <FormAlert :message="error" />
    </template>
    <div class="flex flex-wrap justify-end gap-3 mt-1">
      <button type="button" class="btn btn-ghost rounded-lg" @click="frame?.close()">Cancel</button>
      <button v-if="team" type="button" class="btn btn-orange rounded-lg" :disabled="busy" @click="join">{{ busy ? 'Joining…' : 'Join league' }}</button>
    </div>
  </LeagueDialog>
</template>
