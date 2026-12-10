import { describe, expect, it } from 'vitest';
import { signupSchema } from '@shared/accounts';
import { apiFieldErrors, errorSummary, zodFieldErrors } from '~/utils/form-errors';
import { safeNext } from '~/utils/safe-next';
import { clearDraft, emptyDraft, latestBirthDate, loadDraft, saveDraft } from '~/utils/signup-draft';

describe('safeNext', () => {
  it('keeps paths inside the player app', () => {
    expect(safeNext('/account')).toBe('/account');
    expect(safeNext('/account?tab=1')).toBe('/account?tab=1');
  });

  it.each([undefined, '', 'https://evil.example', '//evil.example', '/\\evil.example', '/api/auth/logout', '/admin/users', '/admin'])(
    'falls back to /welcome for %s',
    (value) => {
      expect(safeNext(value)).toBe('/welcome');
    },
  );
});

describe('form errors', () => {
  it('keeps the first message per field', () => {
    const result = signupSchema.safeParse({ email: 'nope', password: 'short' });
    const errors = zodFieldErrors(result.error!);
    expect(errors.email).toBe('Enter an email like name@example.com.');
    expect(errors.password).toMatch(/^Your password needs/);
    expect(errors.terms).toBe('Accept the Terms and Conditions to create your account.');
  });

  it('reads the API field errors and counts them', () => {
    const errors = apiFieldErrors({ city: ['Enter your city.', 'second'], email: undefined });
    expect(errors).toEqual({ city: 'Enter your city.' });
    expect(errorSummary(errors)).toBe('Fix the highlighted field.');
    expect(errorSummary({ a: 'x', b: 'y' })).toBe('Fix the 2 highlighted fields.');
  });
});

describe('sign-up draft', () => {
  it('never stores the password', () => {
    saveDraft('email', { ...emptyDraft(), firstName: 'Ana', password: 'Secret#123', repeat: 'Secret#123', terms: true });
    expect(sessionStorage.getItem('f27-signup-email')).not.toContain('Secret');
    expect(loadDraft('email')).toMatchObject({ firstName: 'Ana', terms: true });
    expect(loadDraft('email')).not.toHaveProperty('password');
    clearDraft('email');
    expect(loadDraft('email')).toEqual({});
  });

  it('ignores stored values of the wrong type', () => {
    sessionStorage.setItem('f27-signup-email', JSON.stringify({ firstName: 3, city: 'Athens', password: 'x' }));
    expect(loadDraft('email')).toEqual({ city: 'Athens' });
  });

  it('gives the latest birth date for a 16-year-old', () => {
    expect(latestBirthDate(new Date('2026-12-10T12:00:00Z'))).toBe('2010-12-10');
  });
});
