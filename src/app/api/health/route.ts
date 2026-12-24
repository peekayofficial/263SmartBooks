import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

/**
 * Lightweight production health & database connectivity check.
 * Does not expose sensitive credentials or tenant financial data.
 */
export async function GET() {
  const startedAt = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    const [companiesCount, activeUsersCount] = await Promise.all([
      prisma.company.count(),
      prisma.user.count({ where: { isActive: true } }),
    ]);
    const latencyMs = Date.now() - startedAt;
    return NextResponse.json({
      ok: true,
      status: 'healthy',
      database: 'connected',
      latencyMs,
      companiesCount,
      activeUsersCount,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const message = err instanceof Error ? err.message : 'Database connection error';
    return NextResponse.json(
      {
        ok: false,
        status: 'degraded',
        database: 'disconnected',
        latencyMs,
        error: message.includes('DATABASE_URL')
          ? 'DATABASE_URL is not configured'
          : 'Database unavailable',
        timestamp: new Date().toISOString(),
      },
      { status: 503 }
    );
  }
}
