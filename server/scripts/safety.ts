import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import Database from 'better-sqlite3';
import { databasePath, serverRoot } from '../src/db.js';
import { backupDatabase, uploadsDirectory } from '../src/modules/admin/backup.js';
import { acquireDatabaseOperation, hasPath } from '../src/utils/lifecycle.js';

const require = createRequire(import.meta.url);
const sidecars = ['', '-wal', '-shm', '-journal'];
const requiredTables = [
  'Station',
  'User',
  'Employee',
  'FuelType',
  'FuelPriceHistory',
  'FuelTank',
  'FuelDelivery',
  'InventoryMeasurement',
  'InventoryAdjustment',
  'Shift',
  'ShiftAssignment',
  'CashMovement',
  'Attendance',
  'Break',
  'AttendanceRequest',
  'Sale',
  'SaleReversal',
  'Task',
  'TaskAssignment',
  'TaskTemplate',
  'TaskCompletion',
  'Handover',
  'HandoverConfirmation',
  'Incident',
  'IncidentComment',
  'Expense',
  'ExpenseApproval',
  'Announcement',
  'AnnouncementAcknowledgement',
  'Notification',
  'AuditLog',
  'AppSetting',
  'Session',
  '_prisma_migrations',
];
const requiredGuards = [
  'Attendance_one_active_per_employee',
  'Break_one_active_per_attendance',
  'Handover_one_pending_per_shift',
  'Sale_no_update',
  'Sale_no_delete',
  'SaleReversal_no_update',
  'SaleReversal_no_delete',
  'AuditLog_no_update',
  'AuditLog_no_delete',
  'FuelPriceHistory_no_update',
  'FuelPriceHistory_no_delete',
  'ExpenseApproval_no_update',
  'ExpenseApproval_no_delete',
  'Shift_completed_financial_guard',
];

export function databaseEnvironment(filename: string): NodeJS.ProcessEnv {
  return { ...process.env, DATABASE_URL: `file:${filename.replaceAll('\\', '/')}` };
}
export function migrateDatabase(filename: string): void {
  const cli = path.join(path.dirname(require.resolve('prisma/package.json')), 'build/index.js');
  execFileSync(process.execPath, [cli, 'migrate', 'deploy'], {
    cwd: serverRoot,
    env: databaseEnvironment(filename),
    stdio: 'inherit',
  });
}
export function validateDatabase(filename: string): void {
  const db = new Database(filename, { readonly: true, fileMustExist: true });
  try {
    if (db.pragma('quick_check', { simple: true }) !== 'ok')
      throw new Error('Database integrity check failed.');
    if ((db.pragma('foreign_key_check') as unknown[]).length)
      throw new Error('Database contains foreign-key violations.');
    const objects = db.prepare('SELECT name, type FROM sqlite_master').all() as {
      name: string;
      type: string;
    }[];
    for (const name of requiredTables) {
      if (!objects.some((row) => row.name === name && row.type === 'table'))
        throw new Error(`Not a compatible GSMS database: missing table ${name}.`);
    }
    for (const name of requiredGuards) {
      if (
        !objects.some(
          (row) => row.name === name && (row.type === 'trigger' || row.type === 'index'),
        )
      )
        throw new Error(`Database is missing required integrity guard ${name}.`);
    }
    const failed = db
      .prepare(
        'SELECT COUNT(*) AS count FROM "_prisma_migrations" WHERE "finished_at" IS NULL AND "rolled_back_at" IS NULL',
      )
      .get() as { count: number };
    if (failed.count) throw new Error('Database has unfinished migrations.');
  } finally {
    db.close();
  }
}

export function beginMaintenance(kind: 'reset' | 'restore') {
  mkdirSync(path.dirname(databasePath), { recursive: true });
  const operation = acquireDatabaseOperation(databasePath, kind);
  let directory: string | undefined;
  let stagedUploads: string | undefined;
  try {
    directory = mkdtempSync(path.join(path.dirname(databasePath), '.gsms-maintenance-'));
    mkdirSync(path.dirname(uploadsDirectory), { recursive: true });
    const token = randomUUID();
    stagedUploads = path.join(path.dirname(uploadsDirectory), `.uploads-gsms-staged-${token}`);
    mkdirSync(stagedUploads);
    const context = {
      operation,
      directory,
      stagedDatabase: path.join(directory, 'staged.db'),
      stagedUploads,
      previousDatabase: path.join(directory, 'previous.db'),
      previousUploads: path.join(path.dirname(uploadsDirectory), `.uploads-gsms-previous-${token}`),
      safeToStart: true,
    };
    operation.updateMaintenance({
      phase: 'preparing',
      stagedDatabase: context.stagedDatabase,
      stagedUploads,
      previousDatabase: context.previousDatabase,
      previousUploads: context.previousUploads,
    });
    return context;
  } catch (error) {
    try {
      if (directory) rmSync(directory, { recursive: true });
      if (stagedUploads) rmSync(stagedUploads, { recursive: true });
      operation.clearMaintenance();
    } finally {
      operation.release();
    }
    throw error;
  }
}
export type Maintenance = ReturnType<typeof beginMaintenance>;

export async function backupCurrentDatabase(context: Maintenance, prefix: string): Promise<void> {
  if (!hasPath(databasePath)) return;
  const backup = await backupDatabase(prefix);
  context.operation.updateMaintenance({
    phase: 'prepared',
    stagedDatabase: context.stagedDatabase,
    stagedUploads: context.stagedUploads,
    previousDatabase: context.previousDatabase,
    previousUploads: context.previousUploads,
    safetyBackup: backup,
  });
  console.log(`Safety backup: ${backup}`);
}

/** The server cannot acquire its lease until both components are installed or rolled back. */
export function installStagedPair(context: Maintenance): void {
  const movedSidecars: string[] = [];
  let movedUploads = false;
  let installedDatabase = false;
  let installedUploads = false;
  context.safeToStart = false;
  try {
    context.operation.updateMaintenance({
      phase: 'installing',
      stagedDatabase: context.stagedDatabase,
      stagedUploads: context.stagedUploads,
      previousDatabase: context.previousDatabase,
      previousUploads: context.previousUploads,
    });
    for (const suffix of sidecars)
      if (hasPath(databasePath + suffix)) {
        renameSync(databasePath + suffix, context.previousDatabase + suffix);
        movedSidecars.push(suffix);
      }
    if (hasPath(uploadsDirectory)) {
      renameSync(uploadsDirectory, context.previousUploads);
      movedUploads = true;
    }
    renameSync(context.stagedDatabase, databasePath);
    installedDatabase = true;
    renameSync(context.stagedUploads, uploadsDirectory);
    installedUploads = true;
    context.operation.updateMaintenance({
      phase: 'installed',
      previousDatabase: context.previousDatabase,
      previousUploads: context.previousUploads,
    });
    context.safeToStart = true;
  } catch (error) {
    const errors: unknown[] = [];
    const attempt = (action: () => void) => {
      try {
        action();
      } catch (failure) {
        errors.push(failure);
      }
    };
    if (installedUploads) attempt(() => renameSync(uploadsDirectory, context.stagedUploads));
    if (installedDatabase) attempt(() => renameSync(databasePath, context.stagedDatabase));
    for (const suffix of movedSidecars)
      attempt(() => renameSync(context.previousDatabase + suffix, databasePath + suffix));
    if (movedUploads) attempt(() => renameSync(context.previousUploads, uploadsDirectory));
    context.safeToStart = errors.length === 0;
    if (errors.length)
      throw new AggregateError(
        [error, ...errors],
        `Installation and rollback failed. Leave ${context.operation.markerFile} in place and recover the previous database/uploads paths recorded there.`,
      );
    throw new Error('Installation failed; the previous database and uploads were restored.', {
      cause: error,
    });
  }
}

export function finishMaintenance(context: Maintenance): void {
  try {
    if (!context.safeToStart) {
      console.error(`Maintenance marker retained: ${context.operation.markerFile}`);
      return;
    }
    context.operation.clearMaintenance();
    // Retain original files as an additional recovery copy; never merge them into new uploads.
    if (sidecars.some((suffix) => hasPath(context.previousDatabase + suffix)))
      console.log(`Previous database files retained at ${context.directory}`);
    else rmSync(context.directory, { recursive: true });
    if (hasPath(context.previousUploads))
      console.log(`Previous uploads archived at ${context.previousUploads}`);
    if (hasPath(context.stagedUploads)) rmSync(context.stagedUploads, { recursive: true });
  } finally {
    context.operation.release();
  }
}
