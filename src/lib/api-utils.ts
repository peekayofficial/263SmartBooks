import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { AuthError } from './auth';
import { AccountingError } from './accounting/ledger';
import { InventoryError } from './accounting/inventory';

export function handleApiError(err: unknown): NextResponse {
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
  if (err instanceof Error) {
    if (
      err.message.includes('Environment variable not found: DATABASE_URL') ||
      err.message.includes('Error validating datasource')
    ) {
      return NextResponse.json(
        {
          error:
            'No PostgreSQL database is connected to this deployment. In Vercel, open Storage / Marketplace, connect Neon or Prisma Postgres to this project so DATABASE_URL is set, then redeploy.',
        },
        { status: 500 }
      );
    }
    if (err.message.includes('does not exist in the current database')) {
      return NextResponse.json(
        {
          error:
            'Database connected, but tables have not been created yet. Run `npx prisma db push` and `npm run db:seed` against your DATABASE_URL.',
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
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
}
