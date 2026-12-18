import { execSync } from 'node:child_process';

function run(cmd, env = process.env) {
  console.log(`[build] > ${cmd}`);
  execSync(cmd, { stdio: 'inherit', env });
}

function resolveDirectDbUrl() {
  const candidates = [
    process.env.DATABASE_URL,
    process.env.POSTGRES_URL,
    process.env.POSTGRES_PRISMA_URL,
    process.env.DATABASE_URL_POOLED,
  ];
  for (const c of candidates) {
    if (c && c.trim() && c.trim() !== '[SENSITIVE]') {
      return c.trim();
    }
  }
  return undefined;
}

run('npx prisma generate');

if (process.env.VERCEL === '1') {
  const dbUrl = resolveDirectDbUrl();
  if (dbUrl) {
    const dbEnv = { ...process.env, DATABASE_URL: dbUrl };
    run('npx prisma db push --skip-generate --accept-data-loss', dbEnv);
    run('npx tsx prisma/seed.ts', dbEnv);
  } else {
    console.log('[build] Skipping prisma db push/seed: no DATABASE_URL configured.');
  }
}

run('npx next build');
