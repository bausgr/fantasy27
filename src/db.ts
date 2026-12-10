import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';
import { connectionConfig } from './lib/db-config.js';

export type Db = PrismaClient;

/** Shared client for the API and the sync CLI (connection settings and the UTC session in lib/db-config.ts). */
export const prisma: Db = new PrismaClient({ adapter: new PrismaPg(connectionConfig()) });
