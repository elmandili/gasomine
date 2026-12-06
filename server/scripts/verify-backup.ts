/** Manual smoke check: node --import tsx scripts/verify-backup.ts (from server).
 * All mutations and child utilities use a temporary database/uploads/backups tree.
 * No API listener is started. Real development files are fingerprinted before/after.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import Database from 'better-sqlite3';
import { acquireDatabaseOperation } from '../src/utils/lifecycle.js';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const realDatabase = path.join(serverRoot, 'prisma/dev.db');
const realUploads = path.join(serverRoot, 'uploads');
// Hold only a lifecycle lease (never open/write the real DB), making byte checks meaningful.
// Refuse rather than racing an already-running browser/dev server.
const developmentLease = existsSync(realDatabase)
  ? acquireDatabaseOperation(realDatabase, 'server')
  : undefined;
process.once('exit', () => developmentLease?.release());
const hashFile = (filename: string) =>
  existsSync(filename) ? createHash('sha256').update(readFileSync(filename)).digest('hex') : null;
function uploadFingerprint(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const filename = path.join(directory, entry.name);
      return entry.isDirectory()
        ? uploadFingerprint(filename).map((value) => `${entry.name}/${value}`)
        : [`${entry.name}:${entry.isFile() ? hashFile(filename) : 'non-regular-file'}`];
    });
}
const originalDatabase = ['', '-wal', '-shm', '-journal'].map((suffix) =>
  hashFile(realDatabase + suffix),
);
const originalUploads = uploadFingerprint(realUploads);
const tempRoot = process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, 'Temp/opencode')
  : path.resolve(serverRoot, '../.gsms-maintenance-tests');
mkdirSync(tempRoot, { recursive: true });
const directory = mkdtempSync(path.join(tempRoot, 'gsms-backup-'));
const filename = path.join(directory, 'isolated.db');
const uploads = path.join(directory, 'uploads');
const backups = path.join(directory, 'backups');
process.env.DATABASE_URL = `file:${filename.replaceAll('\\', '/')}`;
process.env.GSMS_UPLOADS_DIR = uploads;
process.env.GSMS_BACKUP_DIR = backups;
process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = 'isolated-backup-verification-secret-1234567890';
const { prisma } = await import('../src/db.js');
const { backupDatabase, referencedAttachments } = await import('../src/modules/admin/backup.js');
const { beginMaintenance, finishMaintenance, installStagedPair, validateDatabase } =
  await import('./safety.js');
const passed: string[] = [];
const pass = (name: string) => {
  passed.push(name);
  console.log(`PASS ${name}`);
};
function run(script: string, args: string[] = [], shouldFail = false): string {
  try {
    const output = execFileSync(process.execPath, ['--import', 'tsx', script, ...args], {
      cwd: serverRoot,
      env: { ...process.env },
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 120_000,
    });
    assert.equal(shouldFail, false, `Expected ${script} to refuse the operation.`);
    return output;
  } catch (error) {
    if (!shouldFail) throw error;
    assert.ok(
      error &&
        typeof error === 'object' &&
        'status' in error &&
        typeof error.status === 'number' &&
        error.status !== 0,
    );
    const result = error as { stdout?: string; stderr?: string };
    return `${result.stdout || ''}${result.stderr || ''}`;
  }
}
async function snapshot(destination: string): Promise<void> {
  const db = new Database(filename, { readonly: true, fileMustExist: true });
  try {
    await db.backup(destination);
  } finally {
    db.close();
  }
}
let success = false;
try {
  run('scripts/reset.ts');
  validateDatabase(filename);
  assert.deepEqual(readdirSync(uploads), []);
  pass('actual reset creates a migrated, seeded database with empty uploads');

  const bytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfZkAAAAASUVORK5CYII=',
    'base64',
  );
  const names = ['reference', 'completion', 'receipt', 'incident'].map(
    (label) => `station-demo--user-owner--${label}-${randomUUID()}.png`,
  );
  const fixture = new Database(filename, { fileMustExist: true });
  let version: number;
  try {
    for (const name of names) writeFileSync(path.join(uploads, name), bytes);
    fixture
      .prepare(
        'UPDATE "Task" SET "referenceImage" = ? WHERE "id" = (SELECT "id" FROM "Task" LIMIT 1)',
      )
      .run(`/api/uploads/${names[0]}`);
    fixture
      .prepare(
        'UPDATE "TaskCompletion" SET "evidenceImage" = ? WHERE "id" = (SELECT "id" FROM "TaskCompletion" LIMIT 1)',
      )
      .run(`/api/uploads/${names[1]}`);
    fixture
      .prepare(
        'UPDATE "Expense" SET "receiptImage" = ? WHERE "id" = (SELECT "id" FROM "Expense" LIMIT 1)',
      )
      .run(`/api/uploads/${names[2]}`);
    fixture
      .prepare(
        'UPDATE "Incident" SET "image" = ? WHERE "id" = (SELECT "id" FROM "Incident" LIMIT 1)',
      )
      .run(`/api/uploads/${names[3]}`);
    fixture
      .prepare('INSERT INTO "Session" ("id", "data", "expiresAt") VALUES (?, ?, ?)')
      .run(
        'restored-session-must-not-survive',
        JSON.stringify({ userId: 'user-owner', version: 1, authenticatedAt: Date.now() }),
        Date.now() + 86_400_000,
      );
    version = (
      fixture
        .prepare('SELECT "sessionVersion" AS version FROM "User" WHERE "id" = ?')
        .get('user-owner') as { version: number }
    ).version;
    assert.equal(referencedAttachments(fixture).length, 4);
  } finally {
    fixture.close();
  }
  const source = await backupDatabase('verification');
  const manifest = JSON.parse(readFileSync(`${source}.manifest.json`, 'utf8')) as {
    complete: boolean;
    referencedAttachments: number;
  };
  assert.equal(manifest.complete, true);
  assert.equal(manifest.referencedAttachments, 4);
  for (const name of names)
    assert.deepEqual(readFileSync(path.join(`${source}.uploads`, name)), bytes);
  pass('online backup includes all four attachment kinds and a completed manifest');

  const lease = acquireDatabaseOperation(filename, 'server');
  try {
    const before = hashFile(filename);
    assert.match(run('scripts/reset.ts', [], true), /Database is in use/);
    assert.match(run('scripts/restore.ts', [source], true), /Database is in use/);
    assert.equal(hashFile(filename), before);
    assert.throws(() => acquireDatabaseOperation(filename, 'server'), /Database is in use/);
  } finally {
    lease.release();
  }
  pass('one shared lease blocks concurrent servers, reset and restore');

  const markerLease = acquireDatabaseOperation(filename, 'restore');
  markerLease.release(); // Simulate a dead utility after it created its durable marker.
  assert.throws(() => acquireDatabaseOperation(filename, 'server'), /maintenance is incomplete/);
  assert.match(run('scripts/reset.ts', [], true), /maintenance is incomplete/);
  unlinkSync(`${filename}.maintenance.json`); // Own isolated fixture, never a real recovery marker.
  const lockFile = `${filename}.operation-lock`;
  writeFileSync(lockFile, '{broken-json', { flag: 'wx' });
  assert.throws(
    () => acquireDatabaseOperation(filename, 'server'),
    /Unreadable database operation lock/,
  );
  assert.equal(readFileSync(lockFile, 'utf8'), '{broken-json');
  unlinkSync(lockFile);
  const deniedLock = JSON.stringify({ pid: process.pid, kind: 'server', token: randomUUID() });
  writeFileSync(lockFile, deniedLock, { flag: 'wx' });
  const kill = process.kill;
  try {
    process.kill = (() => {
      throw Object.assign(new Error('permission denied'), { code: 'EPERM' });
    }) as typeof process.kill;
    assert.throws(() => acquireDatabaseOperation(filename, 'server'), /Cannot establish/);
    assert.equal(readFileSync(lockFile, 'utf8'), deniedLock);
  } finally {
    process.kill = kill;
    unlinkSync(lockFile);
  }
  const deadPid = Number(
    execFileSync(process.execPath, ['-p', 'process.pid'], { encoding: 'utf8' }).trim(),
  );
  writeFileSync(lockFile, JSON.stringify({ pid: deadPid, kind: 'server', token: randomUUID() }), {
    flag: 'wx',
  });
  acquireDatabaseOperation(filename, 'server').release();
  pass('crash markers, malformed locks and EPERM fail closed; only ESRCH clears stale locks');

  const bad = path.join(directory, 'missing-image.db');
  await snapshot(bad);
  const broken = new Database(bad);
  try {
    broken
      .prepare(
        'UPDATE "Task" SET "referenceImage" = ? WHERE "id" = (SELECT "id" FROM "Task" LIMIT 1)',
      )
      .run('/api/uploads/station-demo--user-owner--missing.png');
  } finally {
    broken.close();
  }
  const beforeRefusal = hashFile(filename);
  const imagesBeforeRefusal = uploadFingerprint(uploads);
  assert.match(run('scripts/restore.ts', [bad], true), /Required attachment is missing/);
  assert.equal(hashFile(filename), beforeRefusal);
  assert.deepEqual(uploadFingerprint(uploads), imagesBeforeRefusal);
  assert.equal(existsSync(`${filename}.maintenance.json`), false);
  pass('missing companion/local evidence refuses restore before changing live files');

  const badGuard = path.join(directory, 'missing-guard.db');
  copyFileSync(source, badGuard);
  const missingGuard = new Database(badGuard);
  try {
    missingGuard.exec('DROP TRIGGER "Sale_no_update"');
  } finally {
    missingGuard.close();
  }
  assert.match(run('scripts/restore.ts', [badGuard], true), /missing required integrity guard/);
  assert.equal(hashFile(filename), beforeRefusal);
  pass('restore validates migrated schema and immutable integrity guards before installation');

  const badForeignKey = path.join(directory, 'foreign-key-error.db');
  copyFileSync(source, badForeignKey);
  const invalidRelation = new Database(badForeignKey);
  try {
    invalidRelation.pragma('foreign_keys = OFF');
    invalidRelation
      .prepare(
        'INSERT INTO "Notification" ("id", "userId", "title", "message") VALUES (?, ?, ?, ?)',
      )
      .run(randomUUID(), 'nonexistent-user', 'Broken relation', 'Must not be installed');
  } finally {
    invalidRelation.close();
  }
  assert.match(run('scripts/restore.ts', [badForeignKey], true), /foreign-key violations/);
  assert.equal(hashFile(filename), beforeRefusal);
  pass('structurally valid backups with broken foreign keys cannot replace live data');

  const missingImage = path.join(uploads, names[0]);
  unlinkSync(missingImage);
  try {
    await assert.rejects(
      backupDatabase('incomplete-verification'),
      /Required attachment is missing/,
    );
    assert.equal(
      readdirSync(backups).some(
        (name) => name.startsWith('incomplete-verification-') && name.endsWith('.manifest.json'),
      ),
      false,
    );
  } finally {
    writeFileSync(missingImage, bytes);
  }
  pass('attachment-copy failures never publish a complete backup manifest');

  const rollback = beginMaintenance('restore');
  try {
    const copy = new Database(filename, { readonly: true, fileMustExist: true });
    try {
      await copy.backup(rollback.stagedDatabase);
    } finally {
      copy.close();
    }
    rmSync(rollback.stagedUploads, { recursive: true }); // Force failure after the DB swap.
    assert.throws(() => installStagedPair(rollback), /previous database and uploads were restored/);
    assert.equal(rollback.safeToStart, true);
    assert.equal(hashFile(filename), beforeRefusal);
    assert.deepEqual(uploadFingerprint(uploads), imagesBeforeRefusal);
  } finally {
    finishMaintenance(rollback);
  }
  pass('an attachment-install failure rolls back the database and uploads together');

  const changed = new Database(filename);
  try {
    changed.prepare('UPDATE "Station" SET "name" = ?').run('Changed after backup');
  } finally {
    changed.close();
  }
  const orphan = `station-demo--user-owner--old-private-${randomUUID()}.png`;
  writeFileSync(path.join(uploads, orphan), bytes);
  writeFileSync(path.join(uploads, names[0]), Buffer.from('locally changed fixture'));
  run('scripts/restore.ts', [source]);
  validateDatabase(filename);
  const restored = new Database(filename, { readonly: true, fileMustExist: true });
  try {
    assert.equal(
      (restored.prepare('SELECT COUNT(*) AS count FROM "Session"').get() as { count: number })
        .count,
      0,
    );
    assert.equal(
      (
        restored
          .prepare('SELECT "sessionVersion" AS version FROM "User" WHERE "id" = ?')
          .get('user-owner') as { version: number }
      ).version,
      version + 1,
    );
    assert.equal(
      (restored.prepare('SELECT "name" FROM "Station" LIMIT 1').get() as { name: string }).name,
      'Gasomine Station',
    );
  } finally {
    restored.close();
  }
  for (const name of names) assert.deepEqual(readFileSync(path.join(uploads, name)), bytes);
  assert.equal(existsSync(path.join(uploads, orphan)), false);
  assert.equal(existsSync(`${filename}.operation-lock`), false);
  assert.equal(existsSync(`${filename}.maintenance.json`), false);
  pass(
    'actual restore replaces the pair, restores evidence and invalidates all sessions in staging',
  );

  // A bare database backup may use local images only when all required files exist.
  const localOnly = path.join(directory, 'local-only.db');
  copyFileSync(source, localOnly);
  run('scripts/restore.ts', [localOnly]);
  for (const name of names) assert.deepEqual(readFileSync(path.join(uploads, name)), bytes);
  pass('legacy database-only restore safely reuses a complete local attachment set');

  run('scripts/reset.ts');
  validateDatabase(filename);
  assert.deepEqual(readdirSync(uploads), []);
  const safetyFiles = readdirSync(backups).filter(
    (name) => name.startsWith('before-reset-') && name.endsWith('.manifest.json'),
  );
  assert.ok(safetyFiles.length > 0);
  const safetyManifestFile = path.join(backups, safetyFiles.at(-1)!);
  assert.equal(
    (JSON.parse(readFileSync(safetyManifestFile, 'utf8')) as { complete: boolean }).complete,
    true,
  );
  const archivedUploads = safetyManifestFile.replace(/\.manifest\.json$/, '.uploads');
  for (const name of names) assert.deepEqual(readFileSync(path.join(archivedUploads, name)), bytes);
  pass(
    'actual reset archives old evidence before reusing demo identities; active uploads stay empty',
  );

  assert.deepEqual(
    ['', '-wal', '-shm', '-journal'].map((suffix) => hashFile(realDatabase + suffix)),
    originalDatabase,
  );
  assert.deepEqual(uploadFingerprint(realUploads), originalUploads);
  pass('real development database, sidecars and uploads remain byte-for-byte unchanged');
  success = true;
  console.log(
    `Backup/lifecycle smoke verification passed: ${passed.length} checks. No server was started.`,
  );
} finally {
  try {
    await prisma.$disconnect();
    assert.deepEqual(
      ['', '-wal', '-shm', '-journal'].map((suffix) => hashFile(realDatabase + suffix)),
      originalDatabase,
      'Real development database changed during verification.',
    );
    assert.deepEqual(
      uploadFingerprint(realUploads),
      originalUploads,
      'Real uploads changed during verification.',
    );
    if (success) rmSync(directory, { recursive: true });
    else console.error(`Isolated verification artifacts retained at ${directory}`);
  } finally {
    developmentLease?.release();
  }
}
