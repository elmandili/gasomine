import { prisma, databasePath, serverRoot } from './db.js';
import { processReminders } from './jobs.js';
import { writeFileSync, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { acquireDatabaseOperation } from './utils/lifecycle.js';

// Acquire before importing the application or starting any database jobs/listeners.
const operation = acquireDatabaseOperation(databasePath, 'server');
const pidFile = path.join(serverRoot, '.server.pid');
const cleanup = () => {
  try {
    if (readFileSync(pidFile, 'utf8') === String(process.pid)) unlinkSync(pidFile);
  } catch {
    /* The PID file is advisory; the database lease is authoritative. */
  }
  operation.release();
};
process.once('exit', cleanup);
try {
  const { app } = await import('./app.js');
  const port = Number(process.env.PORT || 3001);
  const host = process.env.HOST || '127.0.0.1';
  let timer: ReturnType<typeof setInterval> | undefined;
  let job: Promise<void> | undefined;
  let stopping = false;
  const runJobs = () => {
    if (job || stopping) return;
    job = processReminders()
      .catch((error) => {
        console.error(
          'Local reminder processing failed:',
          error instanceof Error ? error.message : error,
        );
      })
      .finally(() => {
        job = undefined;
      });
  };
  const server = app.listen(port, host, () => {
    try {
      writeFileSync(pidFile, String(process.pid));
    } catch (error) {
      console.warn('Could not write advisory server PID file:', error);
    }
    console.log(`GSMS API ready at http://${host}:${port}. Data stays on this computer.`);
    runJobs();
    timer = setInterval(runJobs, 60_000);
    timer.unref();
  });
  server.once('error', (error) => {
    console.error('GSMS server could not start:', error.message);
    void prisma.$disconnect().finally(() => {
      cleanup();
      process.exitCode = 1;
    });
  });
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    if (timer) clearInterval(timer);
    server.close(() => {
      void (async () => {
        try {
          await job;
          await prisma.$disconnect();
        } finally {
          cleanup();
          process.exit(0);
        }
      })();
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  await prisma.$disconnect();
  cleanup();
  throw error;
}
