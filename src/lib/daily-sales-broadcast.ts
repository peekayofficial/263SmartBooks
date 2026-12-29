import { prisma } from '@/lib/prisma';
import { createNotification, getNotificationSetting } from '@/lib/security';
import { sendAppEmail } from '@/lib/mailer';
import { round2, toNum } from '@/lib/money';
import { recordAudit } from '@/lib/audit';

export interface DailySalesCompanyDispatchResult {
  companyId: string;
  companyName: string;
  txCount: number;
  dailyTotal: number;
  currencyCode: string;
  summaryText: string;
  recipients: string[];
  emailDispatched: boolean;
  emailProvider: string;
}

/**
 * Computes today's (Africa/Harare UTC+2) sales across 263 POS & 263 Accounts for every
 * active company that has signed in, creates/refreshes their 5:00 PM Daily Sales
 * notification (shown on phone & desktop app), and sends a summary email.
 */
export async function dispatchDaily5PmSalesMessages(options?: {
  targetCompanyId?: string;
  triggeredByUserId?: string;
  triggeredByName?: string;
  forceEmailResend?: boolean;
}): Promise<{
  date: string;
  processedCompanies: number;
  emailsDispatched: number;
  results: DailySalesCompanyDispatchResult[];
}> {
  const shiftMs = 120 * 60_000; // Africa/Harare (CAT = UTC+2)
  const localNow = new Date(Date.now() + shiftMs);
  const todayKey = localNow.toISOString().slice(0, 10);
  const startOfToday = new Date(
    Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate(), 0, 0, 0) - shiftMs
  );
  const endOfToday = new Date(
    Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate(), 23, 59, 59, 999) - shiftMs
  );

  const companies = await prisma.company.findMany({
    where: {
      isSuspended: false,
      ...(options?.targetCompanyId
        ? { id: options.targetCompanyId }
        : {
            OR: [
              { userSessions: { some: {} } },
              { companyUsers: { some: { user: { lastLoginAt: { not: null } } } } },
            ],
          }),
    },
    include: {
      companyUsers: {
        where: { user: { isActive: true } },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              lastLoginAt: true,
            },
          },
        },
      },
    },
  });

  const results: DailySalesCompanyDispatchResult[] = [];
  let emailsDispatched = 0;

  for (const comp of companies) {
    const [posSales, salesDocs, setting] = await Promise.all([
      prisma.posSale.findMany({
        where: {
          companyId: comp.id,
          saleDate: { gte: startOfToday, lte: endOfToday },
          status: { not: 'VOIDED' },
        },
        select: { saleType: true, totalBase: true },
      }),
      prisma.salesDocument.findMany({
        where: {
          companyId: comp.id,
          docType: { in: ['TAX_INVOICE', 'CREDIT_NOTE'] },
          status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
          docDate: { gte: startOfToday, lte: endOfToday },
        },
        select: { docType: true, totalBase: true },
      }),
      getNotificationSetting(comp.id),
    ]);

    const curr = comp.baseCurrencyCode || 'USD';
    const posNet = round2(
      posSales.reduce(
        (s, p) => s + (p.saleType === 'REFUND' ? -toNum(p.totalBase) : toNum(p.totalBase)),
        0
      )
    );
    const accNet = round2(
      salesDocs.reduce(
        (s, d) => s + (d.docType === 'CREDIT_NOTE' ? -toNum(d.totalBase) : toNum(d.totalBase)),
        0
      )
    );
    const dailyTotal = round2(posNet + accNet);
    const posCount = posSales.filter((p) => p.saleType === 'SALE').length;
    const invCount = salesDocs.filter((d) => d.docType === 'TAX_INVOICE').length;
    const txCount = posCount + invCount;

    const compLabel = comp.tradingName || comp.name;
    const summaryText =
      txCount === 0
        ? `No sales made today (${curr} 0.00 across 263 POS & 263 Accounts).`
        : `${txCount} sale(s) made today • Combined Net: ${curr} ${dailyTotal.toFixed(2)} (263 POS: ${posCount} sale(s) = ${curr} ${posNet.toFixed(2)}; 263 Accounts: ${invCount} invoice(s) = ${curr} ${accNet.toFixed(2)}).`;

    // 1. In-app notification for all phones & desktop terminals signed into this company
    await createNotification({
      companyId: comp.id,
      category: 'DAILY_SUMMARY',
      severity: 'INFO',
      title: `5:00 PM Daily Sales Update (${todayKey}) — ${curr} ${dailyTotal.toFixed(2)}`,
      message: `${compLabel}: ${summaryText}`,
      entityType: 'DailySales5PM',
      entityId: comp.id,
      dedupeKey: `DAILY_5PM_SALES:${comp.id}:${todayKey}`,
      reopenUnreadOnChange: true,
    });

    // 2. Collect real email recipients for this signed-in company (configured recipients + company email + signed-in owners/managers)
    const recipientSet = new Set<string>();
    const pushEmail = (val?: string | null) => {
      const cleaned = val?.trim().toLowerCase();
      if (cleaned && cleaned.includes('@') && !cleaned.endsWith('.local')) {
        recipientSet.add(cleaned);
      }
    };
    pushEmail(comp.email);
    if (setting.dailyEmailRecipients) {
      for (const part of setting.dailyEmailRecipients.split(',')) {
        pushEmail(part);
      }
    }
    for (const cu of comp.companyUsers) {
      if (
        cu.role === 'BUSINESS_OWNER' ||
        cu.role === 'SYSTEM_ADMIN' ||
        cu.role === 'FINANCE_MANAGER' ||
        cu.user.lastLoginAt
      ) {
        pushEmail(cu.user.email);
      }
    }

    const recipients = Array.from(recipientSet);
    const alreadySentToday =
      !options?.forceEmailResend &&
      setting.lastDailySummarySentAt &&
      new Date(setting.lastDailySummarySentAt.getTime() + shiftMs).toISOString().slice(0, 10) ===
        todayKey;

    let emailDispatched = false;
    let emailProvider = alreadySentToday ? 'ALREADY_SENT_TODAY' : 'NONE';

    if (!alreadySentToday && recipients.length > 0) {
      const emailRes = await sendAppEmail({
        to: recipients.join(', '),
        subject: `5:00 PM Sales Update (${todayKey}) — ${compLabel}: ${curr} ${dailyTotal.toFixed(2)}`,
        text: [
          `Daily 5:00 PM Sales Report — ${compLabel}`,
          `Date: ${todayKey} (17:00 CAT)`,
          '',
          summaryText,
          '',
          `263 POS Net: ${curr} ${posNet.toFixed(2)} (${posCount} sale(s))`,
          `263 Accounts Net: ${curr} ${accNet.toFixed(2)} (${invCount} tax invoice(s))`,
          `Combined Sales Today: ${curr} ${dailyTotal.toFixed(2)}`,
          '',
          '263 Smart Books — 263 Accounts & POS Suite',
        ].join('\n'),
        companyId: comp.id,
        userId: options?.triggeredByUserId,
        userName: options?.triggeredByName || 'Daily 5PM Sales Scheduler',
        action: 'DAILY_5PM_SALES_BROADCAST',
      });
      emailDispatched = emailRes.dispatched;
      emailProvider = emailRes.provider;
      if (emailDispatched) emailsDispatched += 1;
    }

    await prisma.notificationSetting.update({
      where: { companyId: comp.id },
      data: { lastDailySummarySentAt: new Date() },
    });

    results.push({
      companyId: comp.id,
      companyName: compLabel,
      txCount,
      dailyTotal,
      currencyCode: curr,
      summaryText,
      recipients,
      emailDispatched,
      emailProvider,
    });
  }

  if (options?.triggeredByUserId && companies[0]) {
    await recordAudit({
      companyId: companies[0].id,
      userId: options.triggeredByUserId,
      userName: options.triggeredByName || 'Platform Admin',
      module: 'SYSTEM_SETTINGS',
      action: 'DISPATCH_DAILY_5PM_SALES',
      entityType: 'DailySales5PM',
      entityId: todayKey,
      reference: `${results.length} signed-in company(ies) on ${todayKey}`,
      details: { emailsDispatched },
    });
  }

  return {
    date: todayKey,
    processedCompanies: results.length,
    emailsDispatched,
    results,
  };
}
