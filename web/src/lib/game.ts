import type { AvailabilityStatus, ContactTopic, GameOutcome, GamePosition, GameStatus, JobStatus, RoundStatus, TurnStatus } from '@/api/types';

/** Mirrors src/game/rules.ts (the API also sends `availability` with each game player). */
export const AVAILABILITY: readonly { value: AvailabilityStatus; label: string; bar: number }[] = [
  { value: 'READY', label: 'Ready', bar: 100 },
  { value: 'EXPECTED', label: 'Expected', bar: 85 },
  { value: 'GAME_TIME', label: 'Game-time decision', bar: 65 },
  { value: 'QUESTIONABLE', label: 'Questionable', bar: 50 },
  { value: 'UNCERTAIN', label: 'Uncertain', bar: 50 },
  { value: 'DOUBTFUL', label: 'Doubtful', bar: 25 },
  { value: 'OUT', label: 'Out', bar: 0 },
];

export const POSITIONS: readonly { value: GamePosition; label: string }[] = [
  { value: 'G', label: 'Guard' },
  { value: 'F', label: 'Forward' },
  { value: 'C', label: 'Center' },
  { value: 'HC', label: 'Head coach' },
];

export const GAME_STATUS_LABEL: Record<GameStatus, string> = {
  TRADES_OPEN: 'Trades open',
  GAME_LOCKED: 'Game locked',
  CHECK_LIVE_SCORES: 'Check live scores',
  SUBS_OPEN: 'Substitutions open',
};

export const OUTCOME_LABEL: Record<GameOutcome, string> = {
  PLAYED: 'Played',
  POSTPONED: 'Postponed',
  CANCELLED: 'Cancelled',
};

export const ROUND_STATUS_LABEL: Record<RoundStatus, string> = {
  UPCOMING: 'Upcoming',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
};

export const TURN_STATUS_LABEL: Record<TurnStatus, string> = {
  UPCOMING: 'Upcoming',
  LOCKED: 'Locked',
  COMPLETED: 'Completed',
};

export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  QUEUED: 'Queued',
  RUNNING: 'Running',
  SUCCEEDED: 'Done',
  FAILED: 'Failed',
};

export const PHASE_LABEL: Record<string, string> = {
  RS: 'Regular season',
  PI: 'Play-in',
  PO: 'Playoffs',
  FF: 'Final Four',
};

/** Badge classes per status tone (emerald/amber/slate/rose, ring-inset). */
export const TONE = {
  good: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  warn: 'bg-amber-50 text-amber-800 ring-amber-200',
  neutral: 'bg-slate-100 text-slate-700 ring-slate-300',
  bad: 'bg-rose-50 text-rose-800 ring-rose-200',
} as const;

export const GAME_STATUS_TONE: Record<GameStatus, keyof typeof TONE> = {
  TRADES_OPEN: 'good',
  GAME_LOCKED: 'bad',
  CHECK_LIVE_SCORES: 'warn',
  SUBS_OPEN: 'warn',
};

export const JOB_STATUS_TONE: Record<JobStatus, keyof typeof TONE> = {
  QUEUED: 'neutral',
  RUNNING: 'warn',
  SUCCEEDED: 'good',
  FAILED: 'bad',
};

/** Credits with one decimal ("12.5 cr"); "—" for null. */
export const credits = (value: number | null | undefined) => (value == null ? '—' : `${value.toFixed(1)} cr`);

/** The browser's time zone name, to label local times ("Europe/Athens"). */
export const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO instant → value for <input type="datetime-local"> in the browser's time zone. */
export function toDateTimeLocal(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** <input type="datetime-local"> value (browser time zone) → ISO instant; '' → null. */
export function fromDateTimeLocal(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const tipOffFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Tip-off in the browser's time zone, e.g. "Fri 4 Dec, 21:15". */
export const formatTipOff = (iso: string | null | undefined) => (iso ? tipOffFmt.format(new Date(iso)) : '—');

/** Contact form topics, as the player app words them. */
export const CONTACT_TOPIC_LABEL: Record<ContactTopic, string> = {
  RULES: 'Rules and scoring',
  ACCOUNT: 'My account',
  SCORE_OR_PRICE: 'A wrong score or price',
  PRIZES: 'Prizes',
  OTHER: 'Something else',
};

/** Image hosts the player app loads from (same list as src/shared/images.ts; the API checks it). */
export const IMAGE_HOSTS_HINT = 'An https link on media-cdn.incrowdsports.com or media-cdn.cortextech.io: the player app shows images from these hosts only.';

/** Tokens a Rules section may use; the player app fills them in from the game settings. */
export const CONTENT_TOKENS = ['{budget}', '{maxPerClub}', '{tradesPerRound}', '{lateJoinPerRound}', '{formations}'] as const;
