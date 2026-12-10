/**
 * Where to go after signing in: only a path inside the player app. Anything else (another site, a
 * protocol-relative //host, the API or the admin panel) falls back to /welcome.
 */
export function safeNext(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/welcome';
  if (/^\/(api|admin)(?:[/?#]|$)/.test(value)) return '/welcome';
  return value;
}
