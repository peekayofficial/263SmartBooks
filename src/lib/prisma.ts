import { PrismaClient } from '@prisma/client';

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
      return candidate.trim();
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
      return value.trim();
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
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}
