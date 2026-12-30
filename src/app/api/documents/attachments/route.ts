import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { hasModulePermission, requireModuleAuth } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';
import { getExternalObject } from '@/lib/external-storage';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'text/csv',
  'text/plain',
]);

const MAX_ATTACHMENT_BYTES = 512 * 1024;

const createAttachmentSchema = z.object({
  entityType: z.enum(['SALES_DOCUMENT', 'PURCHASE_DOCUMENT', 'EXPENSE', 'CUSTOMER', 'SUPPLIER', 'BANK_TX']),
  entityId: z.string().min(2).max(120),
  fileName: z.string().min(1).max(180),
  mimeType: z.string().min(3).max(80),
  fileSize: z.number().int().positive().max(MAX_ATTACHMENT_BYTES),
  dataUrl: z.string().min(10).max(750_000),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('SYSTEM_SETTINGS', 'VIEW', { allowReadOnlyLookup: true });
    if (
      !hasModulePermission(ctx, 'TAX_INVOICES', 'VIEW') &&
      !hasModulePermission(ctx, 'QUOTATIONS', 'VIEW') &&
      !hasModulePermission(ctx, 'PURCHASES', 'VIEW') &&
      !hasModulePermission(ctx, 'BANKING', 'VIEW') &&
      ctx.role !== 'SYSTEM_ADMIN' &&
      ctx.role !== 'BUSINESS_OWNER'
    ) {
      return NextResponse.json({ error: 'Access denied to document attachments.' }, { status: 403 });
    }

    const id = req.nextUrl.searchParams.get('id')?.trim();
    if (id) {
      const att = await prisma.documentAttachment.findFirst({
        where: { id, companyId: ctx.company.id },
      });
      if (!att) {
        return NextResponse.json({ error: 'Attachment not found.' }, { status: 404 });
      }
      let resolvedDataUrl = att.dataUrl;
      if ((!resolvedDataUrl || resolvedDataUrl === '') && att.externalStorageKey) {
        const ext = await getExternalObject({
          key: att.externalStorageKey,
          bucket: att.externalBucket,
        });
        resolvedDataUrl = ext.body.toString('utf8');
      }
      return NextResponse.json({
        attachment: {
          id: att.id,
          entityType: att.entityType,
          entityId: att.entityId,
          fileName: att.fileName,
          mimeType: att.mimeType,
          fileSize: att.fileSize,
          dataUrl: resolvedDataUrl,
          offloaded: Boolean(att.offloadedAt),
          externalStorageKey: att.externalStorageKey,
          checksumSha256: att.checksumSha256,
          createdAt: att.createdAt,
        },
      });
    }

    const entityType = req.nextUrl.searchParams.get('entityType')?.trim();
    const entityId = req.nextUrl.searchParams.get('entityId')?.trim();

    const attachments = await prisma.documentAttachment.findMany({
      where: {
        companyId: ctx.company.id,
        ...(entityType ? { entityType } : {}),
        ...(entityId ? { entityId } : {}),
      },
      select: {
        id: true,
        entityType: true,
        entityId: true,
        fileName: true,
        mimeType: true,
        fileSize: true,
        uploadedById: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return NextResponse.json({ attachments });
  } catch (err) {
    return handleApiError(err, '/api/documents/attachments');
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('SYSTEM_SETTINGS', 'VIEW', { allowReadOnlyLookup: true });
    if (
      !hasModulePermission(ctx, 'TAX_INVOICES', 'CREATE') &&
      !hasModulePermission(ctx, 'QUOTATIONS', 'CREATE') &&
      !hasModulePermission(ctx, 'PURCHASES', 'CREATE') &&
      !hasModulePermission(ctx, 'BANKING', 'CREATE') &&
      ctx.role !== 'SYSTEM_ADMIN' &&
      ctx.role !== 'BUSINESS_OWNER'
    ) {
      return NextResponse.json({ error: 'Permission denied: cannot upload attachments.' }, { status: 403 });
    }

    const body = createAttachmentSchema.parse(await req.json());
    if (!ALLOWED_MIME_TYPES.has(body.mimeType.toLowerCase())) {
      return NextResponse.json(
        { error: 'Unsupported file type. Allowed: PDF, JPG, PNG, WebP, CSV, TXT.' },
        { status: 400 }
      );
    }
    if (!body.dataUrl.startsWith('data:')) {
      return NextResponse.json({ error: 'Invalid encoded attachment payload.' }, { status: 400 });
    }

    const attachment = await prisma.documentAttachment.create({
      data: {
        companyId: ctx.company.id,
        entityType: body.entityType,
        entityId: body.entityId,
        fileName: body.fileName.replace(/[\\/:*?"<>|]/g, '_'),
        mimeType: body.mimeType.toLowerCase(),
        fileSize: body.fileSize,
        dataUrl: body.dataUrl,
        uploadedById: ctx.user.id,
      },
      select: {
        id: true,
        entityType: true,
        entityId: true,
        fileName: true,
        mimeType: true,
        fileSize: true,
        createdAt: true,
      },
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'DOCUMENTS',
      action: 'UPLOAD_ATTACHMENT',
      entityType: body.entityType,
      entityId: body.entityId,
      reference: attachment.fileName,
      details: { fileSize: attachment.fileSize, mimeType: attachment.mimeType },
    });

    return NextResponse.json({ attachment }, { status: 201 });
  } catch (err) {
    return handleApiError(err, '/api/documents/attachments');
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('SYSTEM_SETTINGS', 'CONFIGURE');
    const id = req.nextUrl.searchParams.get('id')?.trim();
    if (!id) {
      return NextResponse.json({ error: 'Attachment ID is required.' }, { status: 400 });
    }

    const existing = await prisma.documentAttachment.findFirst({
      where: { id, companyId: ctx.company.id },
      select: { id: true, entityType: true, entityId: true, fileName: true },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Attachment not found.' }, { status: 404 });
    }

    await prisma.documentAttachment.delete({ where: { id: existing.id } });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'DOCUMENTS',
      action: 'DELETE_ATTACHMENT',
      entityType: existing.entityType,
      entityId: existing.entityId,
      reference: existing.fileName,
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    return handleApiError(err, '/api/documents/attachments');
  }
}
