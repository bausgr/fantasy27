// The app shell's navigation, in groups by subject (Chris, 2026-12-31).
export type NavIcon = 'home' | 'stats' | 'lineups' | 'injuries' | 'news' | 'schedule' | 'standings' | 'rules' | 'prizes' | 'contact' | 'team' | 'more' | 'plus' | 'rankings' | 'leagues';

export interface NavItem {
  to: string;
  label: string;
  icon: NavIcon;
}

export interface NavGroup {
  /** Shown above the group; Home stands alone, without one. */
  title: string | null;
  items: readonly NavItem[];
}

export const MAIN_NAV: readonly NavGroup[] = [
  { title: null, items: [{ to: '/', label: 'Home', icon: 'home' }] },
  {
    title: 'Fantasy',
    items: [
      { to: '/rankings', label: 'Rankings', icon: 'rankings' },
      { to: '/leagues', label: 'Leagues', icon: 'leagues' },
      { to: '/prizes', label: 'Prizes', icon: 'prizes' },
    ],
  },
  {
    title: 'EuroLeague',
    items: [
      { to: '/lineups', label: 'Lineups', icon: 'lineups' },
      { to: '/injuries', label: 'Injuries', icon: 'injuries' },
      { to: '/stats', label: 'Stats centre', icon: 'stats' },
      { to: '/schedule', label: 'Schedule', icon: 'schedule' },
      { to: '/standings', label: 'Standings', icon: 'standings' },
      { to: '/news', label: 'News', icon: 'news' },
    ],
  },
  {
    title: 'Help',
    items: [
      { to: '/rules', label: 'Rules', icon: 'rules' },
      { to: '/contact', label: 'Contact us', icon: 'contact' },
    ],
  },
];

/** The phone's bottom bar (More opens the drawer with the rest); short names, the buttons are small. */
export const PHONE_NAV: readonly NavItem[] = [
  { to: '/', label: 'Home', icon: 'home' },
  { to: '/team', label: 'My team', icon: 'team' },
  { to: '/lineups', label: 'Lineups', icon: 'lineups' },
  { to: '/stats', label: 'Stats', icon: 'stats' },
];

/** Whether `to` is the page at `path` (or one of its sub-pages, e.g. a news item). */
export function isCurrent(path: string, to: string): boolean {
  return to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`);
}

/** "Nikos Galis" → "NG". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')).toUpperCase() || '?';
}
