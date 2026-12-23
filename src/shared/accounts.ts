// Account forms: one set of Zod schemas for the server (authoritative) and the Nuxt app (same messages).
// No server imports here. Whether the favourite team exists is checked on the server only.
import { z } from 'zod';
import { COUNTRY_CODES } from './countries.js';

export const MIN_AGE = 16;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/** The password checklist shown under the field; the same tests make up the schema. */
export const PASSWORD_RULES = [
  { key: 'length', label: `At least ${PASSWORD_MIN} characters`, test: (v: string) => v.length >= PASSWORD_MIN },
  { key: 'number', label: '1 number', test: (v: string) => /\d/.test(v) },
  { key: 'upper', label: '1 capital letter', test: (v: string) => /[A-Z]/.test(v) },
  { key: 'lower', label: '1 lowercase letter', test: (v: string) => /[a-z]/.test(v) },
  { key: 'special', label: '1 special character', test: (v: string) => /[^A-Za-z0-9]/.test(v) },
] as const;

export const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'Use at most 254 characters.')
  .pipe(z.email('Enter an email like name@example.com.'));

export const passwordField = z
  .string()
  .max(PASSWORD_MAX, `Use at most ${PASSWORD_MAX} characters.`)
  .superRefine((value, ctx) => {
    const missing = PASSWORD_RULES.filter((rule) => !rule.test(value)).map((rule) => rule.label.toLowerCase());
    if (missing.length) ctx.addIssue({ code: 'custom', message: `Your password needs ${missing.join(', ')}.` });
  });

const name = (what: string) =>
  z.string().trim().min(1, `Enter your ${what}.`).max(60, 'Use at most 60 characters.');

/** Whole years between a YYYY-MM-DD birth date and `today` (UTC). */
export function ageOn(dateOfBirth: string, today: Date = new Date()): number {
  const [y, m, d] = dateOfBirth.split('-').map(Number) as [number, number, number];
  let age = today.getUTCFullYear() - y;
  const month = today.getUTCMonth() + 1;
  if (month < m || (month === m && today.getUTCDate() < d)) age -= 1;
  return age;
}

const isRealDate = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export const dateOfBirthField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter your date of birth.')
  .refine(isRealDate, 'Enter a real date.')
  .refine((v) => v >= '1900-01-01', 'Enter a real date.')
  .refine((v) => ageOn(v) >= MIN_AGE, `You must be ${MIN_AGE} or older to play.`);

/** Profile fields shared by sign-up, the Google sign-up and the account page. No defaults (PATCH uses .partial()). */
export const profileFields = z.object({
  firstName: name('first name'),
  lastName: name('last name'),
  countryCode: z.enum(COUNTRY_CODES, 'Select your country.'),
  dateOfBirth: dateOfBirthField,
  city: z.string().trim().min(1, 'Enter your city.').max(80, 'Use at most 80 characters.'),
  favouriteTeamCode: z.string().trim().min(1, 'Pick your favourite team.').max(10),
});

const termsField = z.literal(true, 'Accept the Terms and Conditions to create your account.');

export const signupSchema = profileFields.extend({
  email: emailField,
  password: passwordField,
  terms: termsField,
  marketingOptIn: z.boolean().default(false),
});

export const googleCompleteSchema = profileFields.extend({
  terms: termsField,
  marketingOptIn: z.boolean().default(false),
});

export const profileUpdateSchema = profileFields.partial().extend({
  marketingOptIn: z.boolean().optional(),
  /** Phase 6: an email 24 h before each Round's first lock (off by default). */
  roundReminders: z.boolean().optional(),
});

export const emailOnlySchema = z.object({ email: emailField });

export const tokenSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'This link is not valid.') });

export const resetPasswordSchema = tokenSchema.extend({ password: passwordField });

export const changePasswordSchema = z.object({
  currentPassword: z.string().max(200).optional(),
  newPassword: passwordField,
});

export const deleteAccountSchema = z.object({
  password: z.string().max(200).optional(),
  confirm: z.string().max(20).optional(),
});

export type SignupInput = z.input<typeof signupSchema>;
export type GoogleCompleteInput = z.input<typeof googleCompleteSchema>;
export type ProfileUpdateInput = z.input<typeof profileUpdateSchema>;

/** What GET /api/account returns. */
export interface AccountView {
  id: number;
  email: string;
  role: 'ADMIN' | 'USER';
  firstName: string | null;
  lastName: string | null;
  countryCode: string | null;
  dateOfBirth: string | null;
  city: string | null;
  favouriteTeamCode: string | null;
  marketingOptIn: boolean;
  roundReminders: boolean;
  hasPassword: boolean;
  google: { email: string } | null;
  /** Google-only accounts: this browser confirmed with Google in the last 10 minutes (needed to set a password or delete). */
  googleConfirmed: boolean;
}
