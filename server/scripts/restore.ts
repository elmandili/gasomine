import { copyFile, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
import { databasePath, prisma, serverRoot } from '../src/db.js';
import {
  referencedAttachments,
  requireAttachmentFiles,
  uploadsDirectory,
} from '../src/modules/admin/backup.js';
import { hasPath } from '../src/utils/lifecycle.js';
import {
  backupCurrentDatabase,
  beginMaintenance,
  finishMaintenance,
  installStagedPair,
  migrateDatabase,
  validateDatabase,
  type Maintenance,
} from './safety.js';

let context: Maintenance | undefined;
try {
  const argument = process.argv.slice(2).find((value) => value !== '--');
  if (!argument) throw new Error('Usage: npm run db:restore -- <path-to-backup.db>');
  const source = await realpath(path.resolve(serverRoot, argument));
  if (
    hasPath(databasePath) &&
    source.toLowerCase() === (await realpath(databasePath)).toLowerCase()
  )
    throw new Error('Provide a backup different from the current database.');
  context = beginMaintenance('restore');
  await prisma.$disconnect();
  const manifestFile = `${source}.manifest.json`;
  if (hasPath(manifestFile)) {
    const manifest = JSON.parse(await readFile(manifestFile, 'utf8')) as {
      application?: string;
      format?: number;
      complete?: boolean;
    };
    if (manifest.application !== 'GSMS' || manifest.format !== 1 || manifest.complete === false)
      throw new Error('This backup manifest is not compatible or complete.');
  }
  const backup = new Database(source, { readonly: true, fileMustExist: true });
  try {
    if (backup.pragma('quick_check', { simple: true }) !== 'ok')
      throw new Error('Backup integrity check failed.');
    // Never run migrations or authentication changes against the source backup or live file.
    await backup.backup(context.stagedDatabase);
  } finally {
    backup.close();
  }
  migrateDatabase(context.stagedDatabase);
  validateDatabase(context.stagedDatabase);
  const staged = new Database(context.stagedDatabase, { fileMustExist: true });
  let attachments: string[];
  try {
    attachments = referencedAttachments(staged);
    staged.transaction(() => {
      staged.prepare('DELETE FROM "Session"').run();
      staged
        .prepare(
          'UPDATE "User" SET "sessionVersion" = CASE WHEN "sessionVersion" >= 2147483647 THEN 1 ELSE "sessionVersion" + 1 END',
        )
        .run();
    })();
    // A self-contained, closed main file is what gets installed; no staged WAL is left behind.
    staged.pragma('journal_mode = DELETE');
  } finally {
    staged.close();
  }
  const companion = `${source}.uploads`;
  const attachmentSource = hasPath(companion) ? companion : uploadsDirectory;
  // Legacy/database-only backups are safe only when every referenced local image exists.
  await requireAttachmentFiles(attachmentSource, attachments);
  for (const name of attachments)
    await copyFile(path.join(attachmentSource, name), path.join(context.stagedUploads, name));
  await requireAttachmentFiles(context.stagedUploads, attachments);
  validateDatabase(context.stagedDatabase);
  await backupCurrentDatabase(context, 'before-restore');
  installStagedPair(context);
  console.log(
    `Restored ${source} with ${attachments.length} referenced attachments. Migrations applied; all previous sessions invalidated.`,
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
