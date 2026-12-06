import { backupDatabase } from '../src/modules/admin/backup.js';
import { prisma } from '../src/db.js';
try {
  console.log(`Database backed up to ${await backupDatabase()}`);
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
