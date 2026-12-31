import { createRouter, createWebHistory, type RouteLocationNormalized, type Router, type RouterHistory } from 'vue-router';
import { setUnauthorizedHandler } from '@/api/client';
import AppLayout from '@/components/AppLayout.vue';
import { useSessionStore } from '@/stores/session';

declare module 'vue-router' {
  interface RouteMeta {
    /** Shown in the top bar and the document title. */
    title?: string;
    /** Sign-in page: reachable without a session. */
    public?: boolean;
  }
}

/** Only same-app paths, so ?redirect= can't send the user to another site. */
export function safeRedirect(value: unknown): string {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\') ? value : '/';
}

export function createAppRouter(history: RouterHistory = createWebHistory(import.meta.env.BASE_URL)): Router {
  const router = createRouter({
    history,
    routes: [
      { path: '/login', name: 'login', component: () => import('@/pages/LoginPage.vue'), meta: { public: true, title: 'Sign in' } },
      {
        path: '/',
        component: AppLayout,
        children: [
          { path: '', name: 'dashboard', component: () => import('@/pages/DashboardPage.vue'), meta: { title: 'Dashboard' } },
          { path: 'teams', name: 'teams', component: () => import('@/pages/TeamsPage.vue'), meta: { title: 'Raw teams' } },
          { path: 'players', name: 'players', component: () => import('@/pages/PlayersPage.vue'), meta: { title: 'Raw players' } },
          {
            path: 'players/:playerCode',
            name: 'player',
            component: () => import('@/pages/PlayerPage.vue'),
            props: true,
            meta: { title: 'Raw player' },
          },
          { path: 'rosters', name: 'rosters', component: () => import('@/pages/RostersPage.vue'), meta: { title: 'Raw rosters' } },
          { path: 'games', name: 'games', component: () => import('@/pages/GamesPage.vue'), meta: { title: 'Raw games' } },
          {
            path: 'games/:gameCode',
            name: 'game',
            component: () => import('@/pages/GamePage.vue'),
            props: true,
            meta: { title: 'Raw game' },
          },
          { path: 'euroleague-api', name: 'euroleague-api', component: () => import('@/pages/EuroleagueApiPage.vue'), meta: { title: 'EuroLeague API' } },
          { path: 'stats', name: 'stats', component: () => import('@/pages/StatLinesPage.vue'), meta: { title: 'Raw player stats' } },
          { path: 'turn-control', name: 'turn-control', component: () => import('@/pages/TurnControlPage.vue'), meta: { title: 'Turn control' } },
          { path: 'simulation', name: 'simulation', component: () => import('@/pages/SimulationPage.vue'), meta: { title: 'Season simulation' } },
          { path: 'reset', name: 'reset', component: () => import('@/pages/ResetPage.vue'), meta: { title: 'Reset to Round 1' } },
          { path: 'settings', name: 'game-settings', component: () => import('@/pages/GameSettingsPage.vue'), meta: { title: 'Game settings' } },
          { path: 'rounds', name: 'rounds', component: () => import('@/pages/RoundsPage.vue'), meta: { title: 'Rounds and turns' } },
          { path: 'game-players', name: 'game-players', component: () => import('@/pages/GamePlayersPage.vue'), meta: { title: 'Game players' } },
          { path: 'new-players', redirect: '/missing-prices' }, // merged into Missing prices (2026-12-25)
          { path: 'injuries', name: 'injuries', component: () => import('@/pages/InjuriesPage.vue'), meta: { title: 'Injuries' } },
          { path: 'missing-prices', name: 'missing-prices', component: () => import('@/pages/MissingPricesPage.vue'), meta: { title: 'Missing prices' } },
          { path: 'news', name: 'news', component: () => import('@/pages/NewsPage.vue'), meta: { title: 'News' } },
          { path: 'prizes', name: 'prizes', component: () => import('@/pages/PrizesPage.vue'), meta: { title: 'Prizes' } },
          { path: 'rules', name: 'rules', component: () => import('@/pages/RulesPage.vue'), meta: { title: 'Rules text' } },
          { path: 'userteams', name: 'userteams', component: () => import('@/pages/UserteamsPage.vue'), meta: { title: 'Userteams' } },
          { path: 'leagues', name: 'leagues', component: () => import('@/pages/LeaguesPage.vue'), meta: { title: 'Leagues' } },
          { path: 'messages', name: 'messages', component: () => import('@/pages/MessagesPage.vue'), meta: { title: 'Messages' } },
          { path: 'jobs', name: 'jobs', component: () => import('@/pages/JobsPage.vue'), meta: { title: 'Jobs' } },
          { path: 'users', name: 'users', component: () => import('@/pages/UsersPage.vue'), meta: { title: 'Users' } },
          { path: ':pathMatch(.*)*', name: 'not-found', component: () => import('@/pages/NotFoundPage.vue'), meta: { title: 'Not found' } },
        ],
      },
    ],
    scrollBehavior: () => ({ top: 0 }),
  });

  router.beforeEach(async (to: RouteLocationNormalized) => {
    const session = useSessionStore();
    // A player signed in to the game app shares the cookies but is not an admin here.
    const admin = (await session.load())?.role === 'ADMIN';
    if (to.meta.public) return admin && to.name === 'login' ? safeRedirect(to.query['redirect']) : true;
    if (!admin) return { name: 'login', query: to.fullPath === '/' ? {} : { redirect: to.fullPath } };
    return true;
  });

  router.afterEach((to) => {
    document.title = to.meta.title ? `${to.meta.title} · Fantasy Land Admin` : 'Fantasy Land Admin';
  });

  // A session that can't be refreshed any more: back to the sign-in page.
  setUnauthorizedHandler(() => {
    useSessionStore().clear();
    const current = router.currentRoute.value;
    if (current.matched.length && !current.meta.public) {
      void router.push({ name: 'login', query: { redirect: current.fullPath } });
    }
  });

  return router;
}
