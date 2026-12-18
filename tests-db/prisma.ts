// A Prisma client on the local test database, for db tests of TS code that takes a `db` (e.g. resetSeason).
// The guard in testDatabaseUrl() runs first, so this can only ever reach a local *_test database.
import { PrismaPg } from '@prisma/adapter-pg';
import type { Db } from '../src/db.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { connectionConfig } from '../src/lib/db-config.js';
import { testDatabaseUrl } from './guard.js';

export function testPrisma(): Db {
  return new PrismaClient({ adapter: new PrismaPg(connectionConfig({ DATABASE_URL: testDatabaseUrl() })) });
}
