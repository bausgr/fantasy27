import type { Db } from '../db.js';

/** Codes of the given players that are locked (edited in the admin panel). */
export async function lockedPlayerCodes(db: Db, codes: readonly string[]): Promise<Set<string>> {
  if (codes.length === 0) return new Set();
  const rows = await db.elgPlayer.findMany({ where: { locked: true, code: { in: [...codes] } }, select: { code: true } });
  return new Set(rows.map((row) => row.code));
}
