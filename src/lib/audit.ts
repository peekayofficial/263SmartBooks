import { Prisma } from '@prisma/client';
import { prisma } from './prisma';

export interface AuditInput {
  companyId: string;
  userId?: string | null;
  userName: string;
  action: string;
  entityType: string;
  entityId: string;
  reference?: string | null;
  details?: Record<string, unknown>;
}

export async function recordAudit(
  input: AuditInput,
  tx?: Prisma.TransactionClient
): Promise<void> {
  const client = tx ?? prisma;
  await client.auditLog.create({
    data: {
      companyId: input.companyId,
      userId: input.userId ?? null,
      userName: input.userName,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      reference: input.reference ?? null,
      details: (input.details ?? {}) as Prisma.InputJsonValue,
    },
  });
}
