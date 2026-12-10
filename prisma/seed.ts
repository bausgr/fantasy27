// Creates (or resets the password of) the admin login. Never deletes anything.
// Run with: npm run db:seed
import 'dotenv/config';
import { hash } from '@node-rs/argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { seedPassword } from './seed-password.js';

if (process.env['NODE_ENV'] === 'production') throw new Error('Refusing to seed with NODE_ENV=production.');

const connectionString = process.env['DIRECT_URL'] || process.env['DATABASE_URL'];
if (!connectionString) throw new Error('DATABASE_URL is not set.');
// Throws before connecting when a non-local database has no SEED_ADMIN_PASSWORD.
const password = seedPassword(connectionString, process.env['SEED_ADMIN_PASSWORD']);
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

async function main() {
  const passwordHash = await hash(password);
  await prisma.user.upsert({
    where: { email: 'admin@example.com' },
    create: { name: 'John Doe', email: 'admin@example.com', passwordHash, role: 'ADMIN', status: 'ACTIVE', emailVerifiedAt: new Date() },
    update: { passwordHash, role: 'ADMIN', status: 'ACTIVE', emailVerifiedAt: new Date() },
  });
  console.log('Seeded admin@example.com. EuroLeague data comes from `npm run sync`.');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
