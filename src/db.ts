import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from './generated/prisma/client.js';
import { connectionConfig } from './lib/db-config.js';

export type Db = PrismaClient;
/** The client or an interactive transaction's client (for helpers that also run inside a transaction). */
export type DbClient = Db | Prisma.TransactionClient;

/** Shared client for the API and the sync CLI (connection settings and the UTC session in lib/db-config.ts). */
export const prisma: Db = new PrismaClient({ adapter: new PrismaPg(connectionConfig()) });
