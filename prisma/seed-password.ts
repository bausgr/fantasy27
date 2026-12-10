/** The public demo password: only ever used against a database on this machine. */
export const LOCAL_DEMO_PASSWORD = 'admin123';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * Password for the seeded admin. A local database may use the public demo password;
 * any other database (Vercel Preview/Production) needs SEED_ADMIN_PASSWORD (12+ characters),
 * so the password in the source never works on a deployed panel.
 */
export function seedPassword(connectionString: string, fromEnv: string | undefined): string {
  let host: string;
  try {
    host = new URL(connectionString).hostname.toLowerCase();
  } catch {
    throw new Error('DATABASE_URL is not a valid URL.');
  }
  const password = fromEnv?.trim() ? fromEnv : undefined;
  if (password !== undefined && password.length < 12) throw new Error('SEED_ADMIN_PASSWORD must be at least 12 characters.');
  if (password) return password;
  if (LOCAL_HOSTS.has(host)) return LOCAL_DEMO_PASSWORD;
  throw new Error(`Refusing to seed ${host} with the public demo password: set SEED_ADMIN_PASSWORD (12+ characters).`);
}
