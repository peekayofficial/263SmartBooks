import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth, getAuthContext } from '@/lib/auth';
import {
  createNotification,
  evaluateOperationalAlerts,
  getNotificationSetting,
} from '@/lib/security';
import { recordAudit } from '@/lib/audit';
import { round2, toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const evaluate = req.nextUrl.searchParams.get('evaluate') !== 'false';
    if (evaluate) {
      await evaluateOperationalAlerts(ctx.company.id);
    }

    const shiftMs = 120 * 60_000;
    const localNow = new Date(Date.now() + shiftMs);
    const today = localNow.toISOString().slice(0, 10);
    const startOfToday = new Date(
      Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate(), 0, 0, 0) - shiftMs
    );
    const endOfToday = new Date(
      Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate(), 23, 59, 59, 999) - shiftMs
    );

    const [notifications, setting, unreadCount, posSalesToday, salesDocsToday] = await Promise.all([
      prisma.notification.findMany({
        where: { companyId: ctx.company.id },
        orderBy: [{ isRead: 'asc' }, { createdAt: 'desc' }],
        take: 60,
      }),
      getNotificationSetting(ctx.company.id),
      prisma.notification.count({
        where: { companyId: ctx.company.id, isRead: false },
      }),
      prisma.posSale.findMany({
        where: {
          companyId: ctx.company.id,
          saleDate: { gte: startOfToday, lte: endOfToday },
          status: { not: 'VOIDED' },
        },
        select: { saleType: true, totalBase: true },
      }),
      prisma.salesDocument.findMany({
        where: {
          companyId: ctx.company.id,
          docType: { in: ['TAX_INVOICE', 'CREDIT_NOTE'] },
          status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
          docDate: { gte: startOfToday, lte: endOfToday },
        },
        select: { docType: true, totalBase: true },
      }),
    ]);

    const posNetToday = posSalesToday.reduce(
      (s, p) => s + (p.saleType === 'REFUND' ? -toNum(p.totalBase) : toNum(p.totalBase)),
      0
    );
    const accNetToday = salesDocsToday.reduce(
      (s, d) => s + (d.docType === 'CREDIT_NOTE' ? -toNum(d.totalBase) : toNum(d.totalBase)),
      0
    );
    const dailyTotal = round2(posNetToday + accNetToday);
    const txCount = posSalesToday.length + salesDocsToday.length;
    const baseCurrencyCode = ctx.company.baseCurrencyCode || 'USD';
    const summaryText =
      txCount === 0
        ? `No sales today (${baseCurrencyCode} 0.00).`
        : `${txCount} sale(s) today • Combined Net: ${baseCurrencyCode} ${dailyTotal.toFixed(2)}.`;

    return NextResponse.json({
      unreadCount,
      notifications,
      todaySales: {
        today,
        txCount,
        dailyTotal,
        baseCurrencyCode,
        summaryText,
      },
      setting: {
        ...setting,
        unusualSaleThresholdBase: Number(setting.unusualSaleThresholdBase),
      },
      emailServiceConfigured: Boolean(process.env.RESEND_API_KEY || process.env.WEBHOOK_ALERT_URL),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const markSchema = z.object({
  id: z.string().optional(),
  markAllRead: z.boolean().optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }
    const body = markSchema.parse(await req.json());

    if (body.markAllRead) {
      await prisma.notification.updateMany({
        where: { companyId: ctx.company.id, isRead: false },
        data: { isRead: true },
      });
    } else if (body.id) {
      await prisma.notification.updateMany({
        where: { id: body.id, companyId: ctx.company.id },
        data: { isRead: true },
      });
    }

    const unreadCount = await prisma.notification.count({
      where: { companyId: ctx.company.id, isRead: false },
    });
    return NextResponse.json({ ok: true, unreadCount });
  } catch (err) {
    return handleApiError(err);
  }
}

const settingsSchema = z.object({
  action: z.enum(['UPDATE_SETTINGS', 'SEND_DAILY_SUMMARY']).default('UPDATE_SETTINGS'),
  enableLowStock: z.boolean().optional(),
  enableOutOfStock: z.boolean().optional(),
  enableShiftVariance: z.boolean().optional(),
  enableUnclosedShift: z.boolean().optional(),
  enableApprovals: z.boolean().optional(),
  enableRefundsVoids: z.boolean().optional(),
  enableStockAdjustments: z.boolean().optional(),
  enableSystemErrors: z.boolean().optional(),
  enableDailySummaryEmail: z.boolean().optional(),
  unusualSaleThresholdBase: z.number().min(0).optional(),
  dailyEmailRecipients: z.string().optional().nullable(),
});

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('SYSTEM_SETTINGS', 'CONFIGURE');
    const body = settingsSchema.parse(await req.json());

    if (body.action === 'SEND_DAILY_SUMMARY') {
      const shiftMs = 120 * 60_000;
      const localNow = new Date(Date.now() + shiftMs);
      const today = localNow.toISOString().slice(0, 10);
      const start = new Date(Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate(), 0, 0, 0) - shiftMs);
      const end = new Date(Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate(), 23, 59, 59, 999) - shiftMs);

      const [posSales, salesDocs, setting] = await Promise.all([
        prisma.posSale.findMany({
          where: { companyId: ctx.company.id, saleDate: { gte: start, lte: end }, status: { not: 'VOIDED' } },
        }),
        prisma.salesDocument.findMany({
          where: {
            companyId: ctx.company.id,
            docType: { in: ['TAX_INVOICE', 'CREDIT_NOTE'] },
            status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
            docDate: { gte: start, lte: end },
          },
        }),
        getNotificationSetting(ctx.company.id),
      ]);

      const posNet = posSales.reduce(
        (s, p) => s + (p.saleType === 'REFUND' ? -toNum(p.totalBase) : toNum(p.totalBase)),
        0
      );
      const accNet = salesDocs.reduce(
        (s, d) => s + (d.docType === 'CREDIT_NOTE' ? -toNum(d.totalBase) : toNum(d.totalBase)),
        0
      );
      const dailyTotal = round2(posNet + accNet);
      const txCount = posSales.length + salesDocs.length;

      let emailSent = false;
      let emailStatus = 'In-app daily summary recorded (configure RESEND_API_KEY to dispatch external emails).';

      const recipients = (setting.dailyEmailRecipients ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);

      if (process.env.RESEND_API_KEY && recipients.length > 0) {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: process.env.EMAIL_FROM || 'reports@263smartbooks.co.zw',
            to: recipients,
            subject: `${ctx.company.name} — Daily Sales Summary (${today})`,
            text: `Daily Sales Summary for ${today}\nTransactions: ${txCount}\nPOS Net (${ctx.company.baseCurrencyCode}): ${posNet.toFixed(2)}\n263 Accounts Net (${ctx.company.baseCurrencyCode}): ${accNet.toFixed(2)}\nCombined Total: ${dailyTotal.toFixed(2)}`,
          }),
        });
        emailSent = res.ok;
        emailStatus = res.ok
          ? `Daily summary emailed to ${recipients.join(', ')}`
          : `Email provider returned HTTP ${res.status}`;
      }

      await prisma.notificationSetting.update({
        where: { companyId: ctx.company.id },
        data: { lastDailySummarySentAt: new Date() },
      });

      await createNotification({
        companyId: ctx.company.id,
        category: 'DAILY_SUMMARY',
        severity: 'INFO',
        title: `Daily Sales Summary (${today}) — ${ctx.company.baseCurrencyCode} ${dailyTotal.toFixed(2)}`,
        message: `${txCount} transaction(s) • Combined Net: ${ctx.company.baseCurrencyCode} ${dailyTotal.toFixed(2)}. ${emailStatus}`,
        dedupeKey: `DAILY_SUMMARY:${today}`,
        reopenUnreadOnChange: true,
      });

      return NextResponse.json({ ok: true, dailyTotal, txCount, emailSent, emailStatus });
    }

    const updated = await prisma.notificationSetting.upsert({
      where: { companyId: ctx.company.id },
      update: {
        enableLowStock: body.enableLowStock,
        enableOutOfStock: body.enableOutOfStock,
        enableShiftVariance: body.enableShiftVariance,
        enableUnclosedShift: body.enableUnclosedShift,
        enableApprovals: body.enableApprovals,
        enableRefundsVoids: body.enableRefundsVoids,
        enableStockAdjustments: body.enableStockAdjustments,
        enableSystemErrors: body.enableSystemErrors,
        enableDailySummaryEmail: body.enableDailySummaryEmail,
        unusualSaleThresholdBase: body.unusualSaleThresholdBase,
        dailyEmailRecipients: body.dailyEmailRecipients,
      },
      create: {
        companyId: ctx.company.id,
        enableLowStock: body.enableLowStock ?? true,
        enableOutOfStock: body.enableOutOfStock ?? true,
        enableShiftVariance: body.enableShiftVariance ?? true,
        enableUnclosedShift: body.enableUnclosedShift ?? true,
        enableApprovals: body.enableApprovals ?? true,
        enableRefundsVoids: body.enableRefundsVoids ?? true,
        enableStockAdjustments: body.enableStockAdjustments ?? true,
        enableSystemErrors: body.enableSystemErrors ?? true,
        enableDailySummaryEmail: body.enableDailySummaryEmail ?? false,
        unusualSaleThresholdBase: body.unusualSaleThresholdBase ?? 2500,
        dailyEmailRecipients: body.dailyEmailRecipients ?? null,
      },
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'SYSTEM_SETTINGS',
      action: 'UPDATE_NOTIFICATION_SETTINGS',
      entityType: 'NotificationSetting',
      entityId: updated.id,
    });

    return NextResponse.json({
      setting: { ...updated, unusualSaleThresholdBase: Number(updated.unusualSaleThresholdBase) },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
