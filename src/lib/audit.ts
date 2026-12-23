import { Prisma } from '@prisma/client';
import { headers } from 'next/headers';
import { prisma } from './prisma';

export interface AuditInput {
  companyId: string;
  userId?: string | null;
  username?: string | null;
  userName: string;
  sessionId?: string | null;
  ipAddress?: string | null;
  module?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  reference?: string | null;
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  details?: Record<string, unknown>;
}

async function resolveClientIp(): Promise<string | null> {
  try {
    const hdrs = await headers();
    const fwd = hdrs.get('x-forwarded-for');
    if (fwd) return fwd.split(',')[0]?.trim() || null;
    return hdrs.get('x-real-ip') || null;
  } catch {
    // Outside request scope (e.g., CLI seed script or Vitest)
    return null;
  }
}

export async function recordAudit(
  input: AuditInput,
  tx?: Prisma.TransactionClient
): Promise<void> {
  const client = tx ?? prisma;
  const ipAddress = input.ipAddress ?? (await resolveClientIp());

  await client.auditLog.create({
    data: {
      companyId: input.companyId,
      userId: input.userId ?? null,
      username: input.username ?? null,
      userName: input.userName,
      sessionId: input.sessionId ?? null,
      ipAddress,
      module: input.module ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      reference: input.reference ?? null,
      oldValues: input.oldValues ? (input.oldValues as Prisma.InputJsonValue) : Prisma.JsonNull,
      newValues: input.newValues ? (input.newValues as Prisma.InputJsonValue) : Prisma.JsonNull,
      details: (input.details ?? {}) as Prisma.InputJsonValue,
    },
  });
}
