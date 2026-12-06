import 'dotenv/config';
import { PrismaClient, Prisma } from '@prisma/client';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const configured = process.env.DATABASE_URL || 'file:./dev.db';
if (
  !configured.startsWith('file:') ||
  !configured.slice(5).trim() ||
  /[?\u0000\r\n]/.test(configured) ||
  configured.slice(5) === ':memory:'
) {
  throw new Error(
    'DATABASE_URL must be a local SQLite file URL such as file:./dev.db. Unsupported URLs are rejected; no fallback database will be modified.',
  );
}
export const databasePath = path.resolve(serverRoot, 'prisma', configured.slice(5));
export const databaseUrl = `file:${databasePath.replaceAll('\\', '/')}`;
// Child migration/reset/seed processes must use exactly the same normalized file.
process.env.DATABASE_URL = databaseUrl;
export const prisma = new PrismaClient({
  datasources: { db: { url: databaseUrl } },
});
export type Db = Prisma.TransactionClient;

// Serializes local writes so concurrent requests cannot both pass a business-rule check.
// SQLite itself remains the final lock/constraint authority, including partial unique indexes.
let writeQueue: Promise<unknown> = Promise.resolve();
export function transaction<T>(operation: (tx: Db) => Promise<T>): Promise<T> {
  const result = writeQueue.then(() =>
    prisma.$transaction(operation, { maxWait: 10_000, timeout: 20_000 }),
  );
  writeQueue = result.catch(() => undefined);
  return result;
}
