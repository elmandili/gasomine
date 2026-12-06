import { execFileSync } from 'node:child_process';
import { prisma, serverRoot } from '../src/db.js';
import {
  backupCurrentDatabase,
  beginMaintenance,
  databaseEnvironment,
  finishMaintenance,
  installStagedPair,
  migrateDatabase,
  validateDatabase,
  type Maintenance,
} from './safety.js';

let context: Maintenance | undefined;
try {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Demo reset is disabled in production.');
  context = beginMaintenance('reset');
  await prisma.$disconnect();
  // Archive the old identities and evidence before creating any fixed-ID demo accounts.
  await backupCurrentDatabase(context, 'before-reset');
  migrateDatabase(context.stagedDatabase);
  execFileSync(process.execPath, ['--import', 'tsx', 'prisma/seed.ts'], {
    cwd: serverRoot,
    stdio: 'inherit',
    env: {
      ...databaseEnvironment(context.stagedDatabase),
      GSMS_UPLOADS_DIR: context.stagedUploads,
    },
  });
  validateDatabase(context.stagedDatabase);
  // The new demo uses a genuinely empty uploads directory, never old private images.
  installStagedPair(context);
  console.log(
    'Demo database reset. Old attachments were archived; new accounts do not inherit them.',
  );
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  try {
    await prisma.$disconnect();
  } finally {
    if (context) finishMaintenance(context);
  }
}
