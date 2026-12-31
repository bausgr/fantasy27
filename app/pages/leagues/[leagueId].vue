<script setup lang="ts">
// One league: the ranking by total or by Round, and what its owner (Invite, Manage) or a member (Options) can do. A public league
// is open to everyone, a private one only to its members. Ranks change when a Turn is completed, never during the games.
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';
import type { LeagueView } from '@shared/leagues';
import TeamCrest from '~/components/home/TeamCrest.vue';
import ConfirmDialog from '~/components/leagues/ConfirmDialog.vue';
import JoinLeagueDialog from '~/components/leagues/JoinLeagueDialog.vue';
import LeagueCodeDialog from '~/components/leagues/LeagueCodeDialog.vue';
import LeagueHead from '~/components/leagues/LeagueHead.vue';
import LeagueIcon from '~/components/leagues/LeagueIcon.vue';
import LeagueMenu, { type LeagueAction } from '~/components/leagues/LeagueMenu.vue';
import LeaguePager from '~/components/leagues/LeaguePager.vue';
import LeagueSettingsDialog from '~/components/leagues/LeagueSettingsDialog.vue';
import LeagueToast from '~/components/leagues/LeagueToast.vue';
import RemoveMembersDialog from '~/components/leagues/RemoveMembersDialog.vue';
import { apiRequest } from '~/composables/useApi';
import { useGameMoved } from '~/composables/useGameState';
import { usePublicContent } from '~/composables/usePublicContent';
import { useSessionStore } from '~/stores/session';
import { useUserteamsStore } from '~/stores/userteams';
import { formatRank, formatScore } from '~/utils/game';
import { isFull, teamsText, visibilityText } from '~/utils/leagues';

definePageMeta({ layout: 'app', key: (route) => route.path });

const route = useRoute();
const leagueId = Number(route.params.leagueId);
const session = useSessionStore();
const userteams = useUserteamsStore();

const scope = ref<'total' | 'round'>('total');
const round = ref<number | null>(null);
const page = ref(1);
const query = ref('');
const search = ref('');
let timer: ReturnType<typeof setTimeout> | undefined;
watch(query, (q) => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    search.value = q.trim();
    page.value = 1;
  }, 300);
});
onBeforeUnmount(() => clearTimeout(timer));

const path = computed(() => {
  const params = new URLSearchParams({ scope: scope.value, page: String(page.value) });
  if (scope.value === 'round' && round.value) params.set('round', String(round.value));
  if (search.value) params.set('q', search.value);
  if (session.user) params.set('signedIn', 'true');
  return `/api/leagues/${encodeURIComponent(String(route.params.leagueId))}?${params}`;
});
const { data, error, notFound, refresh } = usePublicContent<LeagueView>(() => path.value, () => session.load());
useGameMoved(() => void refresh());
useHead({ title: () => data.value?.name ?? 'League' });

const you = computed(() => data.value?.you ?? null);
const back = computed(() => {
  const own = you.value && userteams.teams.find((t) => t.id === you.value?.teamId);
  return own ? { to: `/team/${own.id}`, text: own.name } : { to: '/leagues', text: 'Public leagues' };
});
const subtitle = computed(() => {
  const l = data.value;
  if (!l) return '';
  const teams = l.maxTeams === null ? teamsText(l.teams) : `${formatRank(l.teams)} of ${teamsText(l.maxTeams)}`;
  return `Classic · ${visibilityText(l.visibility)} · ${teams} · ${l.started ? 'from' : 'starts in'} Round ${l.firstRound}`;
});
const toFirst = computed(() => {
  const y = you.value;
  if (!y || y.rank === null) return '–';
  if (y.rank === 1) return 'You lead';
  return y.toFirst > 0 ? `−${formatScore(y.toFirst)}` : 'Level';
});
const medal = (rank: number) => (rank <= 3 ? `medal-${rank}` : 'text-(--muted)');

function setScope(next: 'total' | 'round') {
  if (scope.value === next) return;
  scope.value = next;
  page.value = 1;
}
async function onTabKey(e: KeyboardEvent) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  setScope(scope.value === 'total' ? 'round' : 'total');
  await nextTick();
  document.getElementById(`tab-${scope.value}`)?.focus();
}
function pickRound(e: Event) {
  round.value = Number((e.target as HTMLSelectElement).value) || null;
  page.value = 1;
}

const toast = useTemplateRef<InstanceType<typeof LeagueToast>>('toast');
const invite = useTemplateRef<InstanceType<typeof LeagueCodeDialog>>('invite');
const joinDialog = useTemplateRef<InstanceType<typeof JoinLeagueDialog>>('joinDialog');
const settings = useTemplateRef<InstanceType<typeof LeagueSettingsDialog>>('settings');
const people = useTemplateRef<InstanceType<typeof RemoveMembersDialog>>('people');
const leaveDialog = useTemplateRef<InstanceType<typeof ConfirmDialog>>('leaveDialog');
const deleteDialog = useTemplateRef<InstanceType<typeof ConfirmDialog>>('deleteDialog');

function choose(action: LeagueAction) {
  ({ settings, people, leave: leaveDialog, delete: deleteDialog })[action].value?.open();
}
function join() {
  if (!data.value) return;
  if (session.user) joinDialog.value?.open(data.value);
  else void navigateTo({ path: '/login', query: { next: route.fullPath } });
}
function onJoined(name: string) {
  toast.value?.show('You joined the league', name);
  void refresh();
}
function onSaved() {
  toast.value?.show('Settings saved');
  void refresh();
}
const goToTeam = () => navigateTo(you.value ? `/team/${you.value.teamId}` : '/leagues', { replace: true });
async function leave() {
  await apiRequest(`/api/leagues/${leagueId}/members/${you.value?.memberId}`, { method: 'DELETE' });
  await goToTeam();
}
async function remove() {
  await apiRequest(`/api/leagues/${leagueId}`, { method: 'DELETE' });
  await goToTeam();
}
</script>

<template>
  <div class="mx-auto max-w-[1100px] px-4 md:px-6 py-8">
    <template v-if="!data">
      <LeagueHead title="League" :back="{ to: '/leagues', text: 'Public leagues' }" />
      <div v-if="notFound" class="bg-(--panel) rounded-[10px] px-4 py-6 grid gap-4 justify-items-start" role="alert">
        <p>No league found. It may be private, or deleted.</p>
        <NuxtLink v-if="!session.user" :to="`/login?next=${encodeURIComponent(route.fullPath)}`" class="btn btn-orange tag">Sign in to see your leagues</NuxtLink>
      </div>
      <p v-else-if="error" class="bg-(--panel) rounded-[10px] px-4 py-6" role="alert">{{ error }}</p>
      <p v-else class="bg-(--panel) rounded-[10px] px-4 py-6 text-(--muted)" role="status">Loading the league…</p>
    </template>
    <template v-else>
      <LeagueHead :title="data.name" :back="back">
        {{ subtitle }}
        <template #actions>
          <button v-if="data.code" type="button" class="btn btn-ghost rounded-lg max-sm:!px-3" aria-label="Invite" aria-haspopup="dialog" @click="invite?.open()"><LeagueIcon name="invite" /><span class="max-sm:hidden">Invite</span></button>
          <LeagueMenu v-if="you" :owner="you.owner" @choose="choose" />
          <span v-else-if="isFull(data)" class="font-semibold text-(--muted) self-center">Full</span>
          <button v-else type="button" class="btn btn-orange tag" @click="join">Join league</button>
        </template>
      </LeagueHead>

      <p v-if="!data.started" class="bg-(--panel) rounded-[10px] border-l-4 border-(--orange) px-4 py-3 mb-5">The league starts in Round {{ data.firstRound }}. Every team starts from 0 points.</p>
      <dl v-if="you && data.started" class="grid grid-cols-3 gap-px bg-(--line) rounded-[10px] overflow-hidden mb-5">
        <div class="bg-(--panel) px-3 sm:px-4 py-3">
          <dt class="text-xs text-(--muted)">Your rank</dt>
          <dd class="num text-2xl sm:text-3xl">{{ you.rank === null ? '–' : formatRank(you.rank) }}<span class="text-base text-(--muted) not-italic font-normal"> of {{ formatRank(data.teams) }}</span></dd>
        </div>
        <div class="bg-(--panel) px-3 sm:px-4 py-3">
          <dt class="text-xs text-(--muted)">Your points</dt>
          <dd class="num text-2xl sm:text-3xl">{{ formatScore(you.points) }}</dd>
        </div>
        <div class="bg-(--panel) px-3 sm:px-4 py-3">
          <dt class="text-xs text-(--muted)">To first place</dt>
          <dd class="num text-2xl sm:text-3xl">{{ toFirst }}</dd>
        </div>
      </dl>

      <div class="flex flex-wrap items-center gap-3 mb-4">
        <div v-if="data.rounds.length" role="tablist" aria-label="Ranking" class="flex gap-1" @keydown="onTabKey">
          <button
            v-for="t in (['total', 'round'] as const)"
            :id="`tab-${t}`"
            :key="t"
            type="button"
            role="tab"
            aria-controls="lg-panel"
            :aria-selected="scope === t"
            :tabindex="scope === t ? 0 : -1"
            class="chip tag px-5 !min-h-11 display text-lg"
            @click="setScope(t)"
          >
            {{ t === 'total' ? 'Total' : 'Round' }}
          </button>
        </div>
        <div v-if="scope === 'round' && data.rounds.length">
          <label class="sr-only" for="lg-view-round">Round</label>
          <select id="lg-view-round" class="field rounded-lg !w-auto !min-h-11 display font-bold" :value="data.round?.number ?? ''" @change="pickRound">
            <option v-for="r in data.rounds" :key="r.number" :value="r.number">{{ r.name }}{{ r.number === data.round?.number && data.round.provisional ? ' (provisional)' : '' }}</option>
          </select>
        </div>
        <div class="ml-auto w-full sm:w-72">
          <label class="sr-only" for="lg-view-q">Search teams or managers</label>
          <input id="lg-view-q" v-model="query" type="search" class="field rounded-lg" placeholder="Search teams or managers" maxlength="30" autocomplete="off" />
        </div>
      </div>

      <div id="lg-panel" :role="data.rounds.length ? 'tabpanel' : undefined" :aria-labelledby="data.rounds.length ? `tab-${scope}` : undefined">
        <section aria-label="League ranking">
          <table class="row-table row-hover w-full text-sm table-fixed sm:table-auto">
            <caption class="sr-only">{{ data.name }}, {{ data.scope === 'total' ? 'total points' : (data.round?.name ?? 'Round') }}</caption>
            <thead>
              <tr class="text-left text-(--muted) text-xs uppercase tracking-wider">
                <th scope="col" class="pl-3 sm:pl-4 pr-1 sm:pr-2 py-2 w-[4.6rem] sm:w-24">Rank</th>
                <th scope="col" class="px-2 py-2">Team</th>
                <th scope="col" class="pl-1 sm:pl-2 pr-3 sm:pr-4 py-2 text-right w-[5.4rem] sm:w-28">Points</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!data.items.length">
                <td colspan="3" class="px-4 py-8 text-(--muted)">{{ search ? 'No team matches this search. Try another name.' : 'No teams here.' }}</td>
              </tr>
              <tr v-for="r in data.items" :key="r.memberId" :class="{ 'rank-me': r.memberId === you?.memberId }">
                <td class="pl-3 sm:pl-4 pr-1 sm:pr-2 py-2 num text-xl sm:text-2xl" :class="data.started ? medal(r.rank) : 'text-(--muted)'">
                  <template v-if="data.started">{{ formatRank(r.rank) }}</template>
                  <template v-else><span aria-hidden="true">–</span><span class="sr-only">Not ranked yet</span></template>
                </td>
                <td class="px-2 py-1 min-w-0">
                  <NuxtLink :to="`/teams/${r.teamId}`" class="flex items-center gap-2 sm:gap-3 min-w-0 min-h-11 group">
                    <TeamCrest :code="r.favouriteTeamTag ?? ''" :url="r.crestUrl" />
                    <span class="min-w-0 flex-1">
                      <span class="block display font-bold text-lg leading-tight max-sm:text-base max-sm:break-words sm:truncate group-hover:text-(--orange)">{{ r.name }}</span>
                      <span class="block text-xs text-(--muted) truncate">{{ r.ownerName }}</span>
                    </span>
                  </NuxtLink>
                </td>
                <td class="pl-1 sm:pl-2 pr-3 sm:pr-4 py-2 text-right num text-xl sm:text-2xl">{{ formatScore(r.points) }}</td>
              </tr>
            </tbody>
          </table>
        </section>
      </div>
      <LeaguePager v-model="page" class="mt-4" :info="data" things="teams" />

      <template v-if="you">
        <LeagueCodeDialog v-if="data.code" ref="invite" mode="invite" :league-id="data.id" :name="data.name" :code="data.code" @renewed="refresh" />
        <template v-if="you.owner">
          <LeagueSettingsDialog ref="settings" :league="data" @saved="onSaved" />
          <RemoveMembersDialog ref="people" :league-id="data.id" :own-member-id="you.memberId" @removed="refresh" />
          <ConfirmDialog ref="deleteDialog" title="Delete the league?" confirm="Delete league" cancel="Keep league" :action="remove">
            <p>The league and its ranking disappear for {{ data.teams === 1 ? 'your team' : `all ${teamsText(data.teams)}` }}. You can't bring it back.</p>
            <p class="text-(--muted)">The teams keep their points and their other leagues.</p>
          </ConfirmDialog>
        </template>
        <ConfirmDialog ref="leaveDialog" title="Leave the league?" confirm="Leave league" cancel="Stay" :action="leave">
          <p v-if="data.teams === 1">Your team is the only one, so the league is deleted.</p>
          <p v-else>Your team disappears from the ranking. You can join again{{ data.visibility === 'PRIVATE' ? ' with the code' : '' }}.</p>
          <p v-if="you.owner && data.teams > 1" class="text-(--muted)">The team that joined first after you becomes the owner.</p>
        </ConfirmDialog>
      </template>
      <JoinLeagueDialog v-else ref="joinDialog" :preferred="null" @joined="onJoined" />
      <LeagueToast ref="toast" />
    </template>
  </div>
</template>
