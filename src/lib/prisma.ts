import { PrismaClient } from '@prisma/client';

function withSafePoolParams(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (!u.searchParams.has('connect_timeout')) {
      u.searchParams.set('connect_timeout', '10');
    }
    if (!u.searchParams.has('pool_timeout')) {
      u.searchParams.set('pool_timeout', '15');
    }
    if (process.env.VERCEL === '1' && !u.searchParams.has('connection_limit')) {
      u.searchParams.set('connection_limit', '5');
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}

function resolveDatabaseUrl(): string | undefined {
  const directCandidates = [
    process.env.DATABASE_URL_POOLED,
    process.env.DATABASE_URL,
    process.env.POSTGRES_PRISMA_URL,
    process.env.POSTGRES_URL,
    process.env.STORAGE_PRISMA_URL,
    process.env.STORAGE_URL,
  ];
  for (const candidate of directCandidates) {
    if (candidate && candidate.trim().length > 0) {
      return withSafePoolParams(candidate.trim());
    }
  }

  // Fallback for custom-prefixed Vercel Marketplace integrations (e.g. MYDB_DATABASE_URL)
  for (const [key, value] of Object.entries(process.env)) {
    if (
      value &&
      value.trim().length > 0 &&
      (key.endsWith('_DATABASE_URL_POOLED') ||
        key.endsWith('_DATABASE_URL') ||
        key.endsWith('_POSTGRES_PRISMA_URL') ||
        key.endsWith('_POSTGRES_URL'))
    ) {
      return withSafePoolParams(value.trim());
    }
  }

  return undefined;
}

const resolvedUrl = resolveDatabaseUrl();

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    ...(resolvedUrl ? { datasources: { db: { url: resolvedUrl } } } : {}),
    transactionOptions: {
      maxWait: 10_000,
      timeout: 30_000,
    },
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });

// Cache PrismaClient across warm serverless / Fluid Compute invocations too
globalForPrisma.prisma = prisma;
