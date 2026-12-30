import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { AuthError } from './auth';
import { AccountingError } from './accounting/ledger';
import { InventoryError } from './accounting/inventory';
import { prisma } from './prisma';

function sanitizeErrorMessage(msg: string): string {
  return msg
    .replace(/(postgresql:\/\/[^:]+:)[^@]+(@)/gi, '$1***$2')
    .replace(/(bearer\s+|token[=:\s]+|password[=:\s]+)[^\s,;]+/gi, '$1[REDACTED]')
    .slice(0, 500);
}

export async function recordSystemError(params: {
  route: string;
  message: string;
  severity?: 'INFO' | 'WARN' | 'ERROR' | 'SECURITY';
  companyId?: string | null;
  userId?: string | null;
  ipAddress?: string | null;
  details?: Record<string, unknown>;
}) {
  try {
    await prisma.systemErrorLog.create({
      data: {
        route: params.route.slice(0, 160),
        severity: params.severity ?? 'ERROR',
        message: sanitizeErrorMessage(params.message),
        companyId: params.companyId ?? null,
        userId: params.userId ?? null,
        ipAddress: params.ipAddress ?? null,
        details: params.details ? (params.details as object) : undefined,
      },
    });
  } catch {
    // Never mask the HTTP response if error logging fails
  }
}

export function isDatabaseUnavailableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string' && ['P1000', 'P1001', 'P1002', 'P1008', 'P1017', 'P2024'].includes(code)) {
    return true;
  }
  const name = err instanceof Error ? err.name : '';
  if (name === 'PrismaClientInitializationError') return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes("can't reach database server") ||
    msg.includes('error querying the database') ||
    msg.includes('connection terminated') ||
    msg.includes('server has closed the connection') ||
    msg.includes('timed out fetching a new connection') ||
    msg.includes('econnrefused') ||
    msg.includes('etimedout') ||
    msg.includes('enotfound') ||
    msg.includes('too many connections')
  );
}

export function handleApiError(err: unknown, route = '/api'): NextResponse {
  if (err instanceof AuthError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      { error: 'Validation failed', details: err.flatten() },
      { status: 400 }
    );
  }
  if (err instanceof AccountingError || err instanceof InventoryError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  if (isDatabaseUnavailableError(err)) {
    return NextResponse.json(
      {
        error:
          'Cloud database is temporarily paused or unreachable. Offline mode remains active for saved accounts, or resume the database in Vercel Storage.',
        code: 'DB_UNAVAILABLE',
      },
      { status: 503 }
    );
  }
  if (err instanceof Error) {
    if (
      err.message.includes('Environment variable not found: DATABASE_URL') ||
      err.message.includes('Error validating datasource')
    ) {
      return NextResponse.json(
        {
          error:
            'No PostgreSQL database is connected to this deployment. Connect PostgreSQL so DATABASE_URL is configured.',
        },
        { status: 503 }
      );
    }
    if (err.message.includes('does not exist in the current database')) {
      return NextResponse.json(
        {
          error:
            'Database tables are missing. Run `npx prisma db push` and `npm run db:seed` against DATABASE_URL.',
        },
        { status: 500 }
      );
    }
    if (err.message.includes('Unique constraint')) {
      return NextResponse.json(
        { error: 'A record with that unique code or number already exists.' },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: sanitizeErrorMessage(err.message) }, { status: 400 });
  }
  if (route) {
    void recordSystemError({ route, message: 'Unhandled internal server error', severity: 'ERROR' });
  }
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
}
