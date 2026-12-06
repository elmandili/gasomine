import Database from 'better-sqlite3';
import { mkdir, cp, lstat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { databasePath, serverRoot } from '../../db.js';
import { hasPath } from '../../utils/lifecycle.js';

// Explicit overrides keep maintenance verification completely outside real user data.
export const uploadsDirectory = path.resolve(
  process.env.GSMS_UPLOADS_DIR || path.join(serverRoot, 'uploads'),
);
export const backupsDirectory = path.resolve(
  process.env.GSMS_BACKUP_DIR || path.join(serverRoot, '../backups'),
);

export function referencedAttachments(db: Database.Database): string[] {
  const rows = db
    .prepare(
      `
    SELECT "referenceImage" AS image FROM "Task" WHERE "referenceImage" IS NOT NULL
    UNION SELECT "evidenceImage" FROM "TaskCompletion" WHERE "evidenceImage" IS NOT NULL
    UNION SELECT "receiptImage" FROM "Expense" WHERE "receiptImage" IS NOT NULL
    UNION SELECT "image" FROM "Incident" WHERE "image" IS NOT NULL
  `,
    )
    .all() as { image: string }[];
  return rows.map(({ image }) => {
    const match = /^\/api\/uploads\/([a-zA-Z0-9_-]+\.(?:png|jpe?g|webp))$/.exec(image);
    if (!match) throw new Error(`Database contains an unsafe attachment path: ${image}`);
    return match[1];
  });
}

export async function requireAttachmentFiles(directory: string, names: string[]): Promise<void> {
  if (hasPath(directory) && !(await lstat(directory)).isDirectory())
    throw new Error(`Attachment source is not a directory: ${directory}`);
  for (const name of names) {
    const filename = path.join(directory, name);
    if (!hasPath(filename) || !(await lstat(filename)).isFile())
      throw new Error(`Required attachment is missing or not a regular file: ${filename}`);
  }
}

export async function backupDatabase(prefix = 'gsms') {
  await mkdir(backupsDirectory, { recursive: true });
  const destination = path.join(
    backupsDirectory,
    `${prefix}-${new Date().toISOString().replaceAll(/[:.]/g, '-')}-${randomUUID()}.db`,
  );
  const db = new Database(databasePath, { readonly: true, fileMustExist: true });
  try {
    await db.backup(destination);
  } finally {
    db.close();
  }
  // Snapshot first, then copy append-only uploads. Never publish a complete manifest early.
  const snapshot = new Database(destination, { readonly: true, fileMustExist: true });
  let attachments: string[];
  try {
    attachments = referencedAttachments(snapshot);
  } finally {
    snapshot.close();
  }
  await requireAttachmentFiles(uploadsDirectory, attachments);
  if (hasPath(uploadsDirectory)) {
    await cp(uploadsDirectory, `${destination}.uploads`, {
      recursive: true,
      errorOnExist: true,
      force: false,
      filter: async (filename) => {
        if ((await lstat(filename)).isSymbolicLink())
          throw new Error(`Refusing to back up symbolic-link attachment: ${filename}`);
        return true;
      },
    });
  } else await mkdir(`${destination}.uploads`);
  await requireAttachmentFiles(`${destination}.uploads`, attachments);
  await writeFile(
    `${destination}.manifest.json`,
    JSON.stringify(
      {
        application: 'GSMS',
        format: 1,
        complete: true,
        createdAt: new Date().toISOString(),
        database: path.basename(destination),
        uploads: `${path.basename(destination)}.uploads`,
        referencedAttachments: attachments.length,
        note: 'Keep the database, manifest, and companion uploads directory together. Browser downloads contain the database only.',
      },
      null,
      2,
    ),
    { flag: 'wx', mode: 0o600, flush: true },
  );
  return destination;
}
