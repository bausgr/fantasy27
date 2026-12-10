import 'dotenv/config';
import { z } from 'zod';

export const seasonCodeSchema = z
  .string()
  .regex(/^E\d{4}$/, 'Season code must look like E2026 (E + start year)');

const envSchema = z.object({
  SEASON_CODE: seasonCodeSchema.default('E2026'),
  REQUEST_DELAY_MS: z.coerce.number().int().min(0).max(60_000).default(1000),
});

/** Sync settings. The database URL is read by src/db.ts. */
export interface Config {
  seasonCode: string;
  requestDelayMs: number;
}

/** Reads `--season E2025` or `--season=E2025` from the command line. */
export function seasonFromArgs(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--season') return argv[i + 1];
    if (arg?.startsWith('--season=')) return arg.slice('--season='.length);
  }
  return undefined;
}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  argv: readonly string[] = process.argv.slice(2),
): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(parsed.error)}`);
  }
  const cliSeason = seasonFromArgs(argv);
  const seasonCode = cliSeason === undefined ? parsed.data.SEASON_CODE : seasonCodeSchema.parse(cliSeason);
  return { seasonCode, requestDelayMs: parsed.data.REQUEST_DELAY_MS };
}
