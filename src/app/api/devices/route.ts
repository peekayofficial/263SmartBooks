import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { DevicePlatform, DeviceStatus, UserRole } from '@prisma/client';
import { cookies } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { getAuthContext, getRequestMetadata, requireModuleAuth } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('COMPANY_MANAGEMENT', 'VIEW', {
      allowReadOnlyLookup: true,
    });

    const devices = await prisma.registeredDevice.findMany({
      where: { companyId: ctx.company.id },
      include: {
        assignedUser: { select: { id: true, name: true, username: true, email: true } },
        _count: { select: { syncRecords: true } },
      },
      orderBy: [{ status: 'asc' }, { lastSyncAt: 'desc' }, { createdAt: 'desc' }],
    });

    return NextResponse.json({
      currentDeviceUid: ctx.deviceUid ?? null,
      devices: devices.map((d) => ({
        id: d.id,
        deviceUid: d.deviceUid,
        deviceName: d.deviceName,
        platform: d.platform,
        userAgent: d.userAgent,
        status: d.status,
        assignedUserId: d.assignedUserId,
        assignedUser: d.assignedUser,
        allowedRoles: Array.isArray(d.allowedRolesJson) ? (d.allowedRolesJson as string[]) : [],
        lastIpAddress: d.lastIpAddress,
        lastSyncAt: d.lastSyncAt,
        lastSyncStatus: d.lastSyncStatus,
        pendingCountReported: d.pendingCountReported,
        revokedAt: d.revokedAt,
        revokedByName: d.revokedByName,
        syncCount: d._count.syncRecords,
        isCurrent: ctx.deviceUid ? ctx.deviceUid === d.deviceUid : false,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const registerDeviceSchema = z.object({
  deviceUid: z.string().min(6).max(80),
  deviceName: z.string().min(2).max(120),
  platform: z.nativeEnum(DevicePlatform).default('WEB'),
  pendingCountReported: z.number().int().min(0).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }
    const body = registerDeviceSchema.parse(await req.json());
    const { ipAddress, userAgent, proto } = await getRequestMetadata();

    const existing = await prisma.registeredDevice.findUnique({
      where: { companyId_deviceUid: { companyId: ctx.company.id, deviceUid: body.deviceUid } },
    });

    if (existing?.status === 'REVOKED') {
      return NextResponse.json(
        { error: 'This device has been revoked by an administrator.' },
        { status: 403 }
      );
    }

    const device = await prisma.registeredDevice.upsert({
      where: { companyId_deviceUid: { companyId: ctx.company.id, deviceUid: body.deviceUid } },
      update: {
        deviceName: body.deviceName.trim(),
        platform: body.platform,
        userAgent,
        lastIpAddress: ipAddress,
        lastSyncAt: new Date(),
        pendingCountReported: body.pendingCountReported ?? existing?.pendingCountReported ?? 0,
      },
      create: {
        companyId: ctx.company.id,
        deviceUid: body.deviceUid,
        deviceName: body.deviceName.trim(),
        platform: body.platform,
        userAgent,
        lastIpAddress: ipAddress,
        lastSyncAt: new Date(),
        lastSyncStatus: 'REGISTERED',
        pendingCountReported: body.pendingCountReported ?? 0,
      },
    });

    const store = await cookies();
    store.set('sb263_device_uid', body.deviceUid, {
      httpOnly: true,
      sameSite: 'lax',
      secure: proto === 'https' || process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
    });

    return NextResponse.json({ device }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

const updateDeviceSchema = z
  .object({
    deviceId: z.string().optional(),
    id: z.string().optional(),
    deviceName: z.string().min(2).max(120).optional(),
    status: z.nativeEnum(DeviceStatus).optional(),
    assignedUserId: z.string().nullable().optional(),
    allowedRoles: z.array(z.nativeEnum(UserRole)).optional(),
  })
  .refine((d) => Boolean(d.deviceId || d.id), {
    message: 'deviceId is required',
  });

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('COMPANY_MANAGEMENT', 'CONFIGURE');
    const body = updateDeviceSchema.parse(await req.json());
    const targetDeviceId = body.deviceId || body.id!;

    const existing = await prisma.registeredDevice.findFirst({
      where: { id: targetDeviceId, companyId: ctx.company.id },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Registered device not found.' }, { status: 404 });
    }

    const updated = await prisma.registeredDevice.update({
      where: { id: existing.id },
      data: {
        deviceName: body.deviceName?.trim() ?? existing.deviceName,
        status: body.status ?? existing.status,
        assignedUserId: body.assignedUserId !== undefined ? body.assignedUserId : existing.assignedUserId,
        allowedRolesJson:
          body.allowedRoles !== undefined
            ? (body.allowedRoles as object)
            : (existing.allowedRolesJson as object | undefined),
        revokedAt:
          body.status === 'REVOKED'
            ? new Date()
            : body.status === 'ACTIVE'
              ? null
              : existing.revokedAt,
        revokedByName:
          body.status === 'REVOKED'
            ? ctx.user.name
            : body.status === 'ACTIVE'
              ? null
              : existing.revokedByName,
      },
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'SECURITY',
      action: body.status === 'REVOKED' ? 'DEVICE_REVOKED' : 'DEVICE_UPDATED',
      entityType: 'RegisteredDevice',
      entityId: updated.id,
      reference: `${updated.deviceName} (${updated.deviceUid})`,
      details: {
        status: updated.status,
        assignedUserId: updated.assignedUserId,
        allowedRoles: body.allowedRoles,
      },
    });

    return NextResponse.json({ device: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
