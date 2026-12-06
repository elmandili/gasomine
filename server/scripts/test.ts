import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { unlinkSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { serverRoot, prisma } from '../src/db.js';
const require = createRequire(import.meta.url);
const file = path.join(serverRoot, 'prisma', `test-${randomUUID()}.db`);
const env = {
  ...process.env,
  DATABASE_URL: `file:${file.replaceAll('\\', '/')}`,
  NODE_ENV: 'test',
  SESSION_SECRET: 'test-only-not-a-production-secret-1234567890',
};
try {
  const prismaCli = path.join(
    path.dirname(require.resolve('prisma/package.json')),
    'build/index.js',
  );
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: serverRoot,
    env,
    stdio: 'inherit',
  });
  execFileSync(process.execPath, ['--import', 'tsx', 'prisma/seed.ts'], {
    cwd: serverRoot,
    env,
    stdio: 'inherit',
  });
  const cli = path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs');
  execFileSync(process.execPath, [cli, 'run', '--config', 'vitest.config.ts'], {
    cwd: serverRoot,
    env,
    stdio: 'inherit',
  });
  execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--test',
      'tests/operations.node-test.ts',
      'src/modules/sales/sales.node-test.ts',
    ],
    { cwd: serverRoot, env, stdio: 'inherit' },
  );
} catch (err) {
  process.exitCode = 1;
  if (!(err && typeof err === 'object' && 'status' in err)) console.error(err);
} finally {
  await prisma.$disconnect();
  for (const suffix of ['', '-wal', '-shm', '-journal'])
    if (existsSync(file + suffix)) unlinkSync(file + suffix);
}
