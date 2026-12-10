// Sign-up answers kept in sessionStorage while the visitor moves between steps. Never the password: it lives
// in memory only, so a reload asks for it again.
import { MIN_AGE } from '@shared/accounts';

export type SignupMode = 'email' | 'google';

export interface SignupDraft {
  firstName: string;
  lastName: string;
  email: string;
  countryCode: string;
  password: string;
  repeat: string;
  marketingOptIn: boolean;
  terms: boolean;
  dateOfBirth: string;
  city: string;
  favouriteTeamCode: string;
}

export function emptyDraft(): SignupDraft {
  return {
    firstName: '',
    lastName: '',
    email: '',
    countryCode: '',
    password: '',
    repeat: '',
    marketingOptIn: false,
    terms: false,
    dateOfBirth: '',
    city: '',
    favouriteTeamCode: '',
  };
}

const STORED = ['firstName', 'lastName', 'email', 'countryCode', 'marketingOptIn', 'terms', 'dateOfBirth', 'city', 'favouriteTeamCode'] as const;
const key = (mode: SignupMode) => `f27-signup-${mode}`;

/** The stored answers (only known keys of the right type). */
export function loadDraft(mode: SignupMode): Partial<SignupDraft> {
  try {
    const raw = JSON.parse(sessionStorage.getItem(key(mode)) ?? '{}') as Record<string, unknown>;
    const out: Partial<Record<keyof SignupDraft, string | boolean>> = {};
    for (const name of STORED) {
      const value = raw[name];
      const expected = typeof emptyDraft()[name];
      if (typeof value === expected) out[name] = value as string | boolean;
    }
    return out as Partial<SignupDraft>;
  } catch {
    return {};
  }
}

export function saveDraft(mode: SignupMode, draft: SignupDraft) {
  try {
    sessionStorage.setItem(key(mode), JSON.stringify(Object.fromEntries(STORED.map((name) => [name, draft[name]]))));
  } catch {
    // Storage full or blocked: the form still works, it just won't survive a reload.
  }
}

export function clearDraft(mode: SignupMode) {
  try {
    sessionStorage.removeItem(key(mode));
  } catch {
    // Nothing stored.
  }
}

/** Latest allowed date of birth (YYYY-MM-DD) for the date input's max. */
export function latestBirthDate(today: Date = new Date()): string {
  const d = new Date(Date.UTC(today.getUTCFullYear() - MIN_AGE, today.getUTCMonth(), today.getUTCDate()));
  return d.toISOString().slice(0, 10);
}
