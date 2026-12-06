import { randomUUID } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';

export type OperationKind = 'server' | 'reset' | 'restore';
interface LockRecord {
  pid: number;
  kind: OperationKind;
  token: string;
  startedAt: string;
}

export function hasPath(filename: string): boolean {
  try {
    lstatSync(filename);
    return true;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false;
    throw error;
  }
}
function errorCode(error: unknown): unknown {
  return error && typeof error === 'object' && 'code' in error ? error.code : undefined;
}
function readLock(filename: string): { record: LockRecord; contents: string } {
  const contents = readFileSync(filename, 'utf8');
  let value: Partial<LockRecord>;
  try {
    value = JSON.parse(contents) as Partial<LockRecord>;
  } catch {
    throw new Error(
      `Unreadable database operation lock: ${filename}. Inspect it before removing it.`,
    );
  }
  if (
    !value ||
    !Number.isSafeInteger(value.pid) ||
    Number(value.pid) <= 0 ||
    !['server', 'reset', 'restore'].includes(String(value.kind)) ||
    typeof value.token !== 'string' ||
    !value.token
  ) {
    throw new Error(`Invalid database operation lock: ${filename}. Inspect it before removing it.`);
  }
  return { record: value as LockRecord, contents };
}
function exclusiveJson(filename: string, contents: unknown): void {
  const descriptor = openSync(filename, 'wx', 0o600);
  try {
    writeFileSync(descriptor, JSON.stringify(contents, null, 2));
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

/** All servers and destructive utilities must hold this same per-database lease. */
export function acquireDatabaseOperation(databaseFile: string, kind: OperationKind) {
  const lockFile = `${databaseFile}.operation-lock`;
  const reclaimFile = `${lockFile}.reclaim`;
  const markerFile = `${databaseFile}.maintenance.json`;
  const interrupted = () => {
    if (hasPath(markerFile))
      throw new Error(
        `Database maintenance is incomplete: ${markerFile}. Inspect its recovery paths and restore the database/uploads pair before removing the marker.`,
      );
  };
  interrupted();
  const record: LockRecord = {
    pid: process.pid,
    kind,
    token: randomUUID(),
    startedAt: new Date().toISOString(),
  };
  let acquired = false;
  for (let attempt = 0; attempt < 5 && !acquired; attempt++) {
    if (hasPath(reclaimFile))
      throw new Error(
        `Database lock recovery is in progress or was interrupted: ${reclaimFile}. Inspect its owner before retrying.`,
      );
    try {
      exclusiveJson(lockFile, record);
      acquired = true;
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw error;
      // Serialize stale-lock removers. A read/compare/unlink alone can remove a new
      // owner's lease when two processes recover the same dead PID concurrently.
      try {
        exclusiveJson(reclaimFile, record);
      } catch (reclaimError) {
        if (errorCode(reclaimError) === 'EEXIST')
          throw new Error(
            `Another process is checking the database operation lock: ${reclaimFile}`,
          );
        throw reclaimError;
      }
      try {
        let previous: ReturnType<typeof readLock>;
        try {
          previous = readLock(lockFile);
        } catch (readError) {
          if (errorCode(readError) === 'ENOENT') continue;
          throw readError;
        }
        try {
          process.kill(previous.record.pid, 0);
        } catch (processError) {
          // EPERM and all unexpected errors are not evidence that a process stopped.
          if (errorCode(processError) !== 'ESRCH')
            throw new Error(
              `Cannot establish whether database lock owner ${previous.record.pid} is stopped; refusing ${kind}.`,
              { cause: processError },
            );
          unlinkSync(lockFile);
          try {
            exclusiveJson(lockFile, record);
            acquired = true;
          } catch (createError) {
            if (errorCode(createError) !== 'EEXIST') throw createError;
          }
          continue;
        }
        throw new Error(
          `Database is in use by ${previous.record.kind} (PID ${previous.record.pid}). Stop it before ${kind}.`,
        );
      } finally {
        // A crash here leaves a fail-closed recovery marker, never an unguarded DB.
        if (readLock(reclaimFile).record.token !== record.token)
          throw new Error(`Database recovery lock ownership changed: ${reclaimFile}`);
        unlinkSync(reclaimFile);
      }
    }
  }
  if (!acquired) throw new Error(`Could not acquire database operation lock: ${lockFile}`);
  let released = false;
  const ownLock = () => {
    if (released || readLock(lockFile).record.token !== record.token)
      throw new Error(`Database operation lock ownership changed: ${lockFile}`);
  };
  const release = () => {
    if (released) return;
    ownLock();
    unlinkSync(lockFile);
    released = true;
  };
  try {
    // Recheck after acquiring, closing the race with another maintenance process.
    interrupted();
    if (kind !== 'server') exclusiveJson(markerFile, { ...record, phase: 'preparing' });
  } catch (error) {
    release();
    throw error;
  }
  return {
    lockFile,
    markerFile,
    updateMaintenance(details: Record<string, string>) {
      ownLock();
      if (kind === 'server') throw new Error('A running server cannot begin maintenance.');
      const previous = JSON.parse(readFileSync(markerFile, 'utf8')) as Partial<LockRecord>;
      if (previous.token !== record.token)
        throw new Error(`Maintenance marker ownership changed: ${markerFile}`);
      writeFileSync(markerFile, JSON.stringify({ ...previous, ...details, ...record }, null, 2), {
        mode: 0o600,
        flush: true,
      });
    },
    clearMaintenance() {
      ownLock();
      if (kind !== 'server') {
        const marker = JSON.parse(readFileSync(markerFile, 'utf8')) as Partial<LockRecord>;
        if (marker.token !== record.token)
          throw new Error(`Maintenance marker ownership changed: ${markerFile}`);
        unlinkSync(markerFile);
      }
    },
    // Deliberately never clear maintenance on exit/crash: only a verified outcome may do so.
    release,
  };
}
