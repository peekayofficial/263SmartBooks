import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import {
  getAuthContext,
  hashPassword,
  requireModuleAuth,
  setSessionCookie,
  verifyPassword,
} from '@/lib/auth';
import { provisionCompanyDefaults, seedStarterSampleProduct } from '@/lib/accounting/seed-company';
import { recordAudit } from '@/lib/audit';
import { createNotification } from '@/lib/security';
import { decryptPayload, encryptPayload, sha256Hex } from '@/lib/crypto';
import {
  getMailTransportStatus,
  savePlatformMailConfig,
  sendAppEmail,
} from '@/lib/mailer';
import {
  issueAndSendVerificationEmail,
  lenientEmailSchema,
  resolvePublicOrigin,
} from '@/lib/email-verification';
import {
  getDefaultPermissionsForRole,
  getDefaultModuleMatrixForRole,
} from '@/lib/permissions';
import {
  BILLING_CYCLE_VALUES_SAFE,
  planQuotaError,
} from '@/lib/plan-enforcement';
import {
  format24DigitCode,
  generate24DigitLicenseCode,
  getPlanDefinition,
  isValid24DigitCode,
  normalize24DigitCode,
  PLAN_CATALOG,
  resolveEffectivePlanState,
  SUPPORT_CONTACT,
  type PlanCode,
} from '@/lib/plans';
import { handleApiError } from '@/lib/api-utils';

export { BILLING_CYCLE_VALUES_SAFE };

function makeJoinCode(name: string): string {
  const prefix = (name || 'SB').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4) || 'SHOP';
  const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `${prefix}-${rand}`;
}

export async function GET(req?: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const activityCompanyId = req?.nextUrl?.searchParams?.get('activityCompanyId')?.trim();
    if (activityCompanyId) {
      if (!ctx.isPlatformAdmin) {
        return NextResponse.json(
          { error: 'Platform Administrator access required.' },
          { status: 403 }
        );
      }
      const [targetComp, logs, sessions, salesDocs, posSales] = await Promise.all([
        prisma.company.findUnique({
          where: { id: activityCompanyId },
          select: {
            id: true,
            name: true,
            tradingName: true,
            email: true,
            phone: true,
            city: true,
            address1: true,
            planCode: true,
            planBillingCycle: true,
            isSuspended: true,
          },
        }),
        prisma.auditLog.findMany({
          where: { companyId: activityCompanyId },
          orderBy: { createdAt: 'desc' },
          take: 60,
          select: {
            id: true,
            createdAt: true,
            userName: true,
            username: true,
            module: true,
            action: true,
            entityType: true,
            reference: true,
            ipAddress: true,
          },
        }),
        prisma.userSession.findMany({
          where: { companyId: activityCompanyId },
          orderBy: { lastActivityAt: 'desc' },
          take: 25,
          include: {
            user: { select: { name: true, email: true, username: true } },
          },
        }),
        prisma.salesDocument.findMany({
          where: { companyId: activityCompanyId },
          orderBy: { createdAt: 'desc' },
          take: 15,
          select: {
            id: true,
            docNumber: true,
            docType: true,
            status: true,
            currencyCode: true,
            totalForeign: true,
            createdAt: true,
          },
        }),
        prisma.posSale.findMany({
          where: { companyId: activityCompanyId },
          orderBy: { saleDate: 'desc' },
          take: 15,
          select: {
            id: true,
            receiptNumber: true,
            saleType: true,
            status: true,
            currencyCode: true,
            totalForeign: true,
            saleDate: true,
          },
        }),
      ]);
      if (!targetComp) {
        return NextResponse.json({ error: 'Company not found.' }, { status: 404 });
      }
      return NextResponse.json({
        activity: {
          company: targetComp,
          logs: logs.map((l) => ({ ...l, createdAt: l.createdAt.toISOString() })),
          sessions: sessions.map((s) => ({
            id: s.id,
            userName: s.user.name,
            userEmail: s.user.email,
            username: s.user.username,
            ipAddress: s.ipAddress,
            createdAt: s.createdAt.toISOString(),
            lastActivityAt: s.lastActivityAt.toISOString(),
            revokedAt: s.revokedAt?.toISOString() ?? null,
          })),
          recentDocs: salesDocs.map((d) => ({
            ...d,
            totalForeign: Number(d.totalForeign),
            createdAt: d.createdAt.toISOString(),
          })),
          recentPos: posSales.map((p) => ({
            ...p,
            totalForeign: Number(p.totalForeign),
            saleDate: p.saleDate.toISOString(),
          })),
        },
      });
    }

    const [company, productsCount, usersCount, shopsCount, openSalesMonth, openQuotesMonth] =
      await Promise.all([
        prisma.company.findUnique({
          where: { id: ctx.company.id },
          select: {
            id: true,
            name: true,
            tradingName: true,
            databaseName: true,
            fiscalYear: true,
            logoUrl: true,
            phone: true,
            email: true,
            address1: true,
            city: true,
            country: true,
            taxNumber: true,
            vatNumber: true,
            baseCurrencyCode: true,
            zimraIntegrationMode: true,
            invoiceTemplateJson: true,
            planCode: true,
            planBillingCycle: true,
            planTrialEndsAt: true,
            planActivatedByLicense: true,
            planLicenseExpiresAt: true,
            planLicenseCodeUsed: true,
            defaultReorderLevel: true,
            shopJoinCode: true,
            moneyPlanJson: true,
            taxClearanceJson: true,
            zimraConfigJson: true,
          },
        }),
        prisma.product.count({ where: { companyId: ctx.company.id, isActive: true } }),
        prisma.companyUser.count({ where: { companyId: ctx.company.id } }),
        prisma.companyUser.count({ where: { userId: ctx.user.id } }),
        prisma.salesDocument.count({
          where: {
            companyId: ctx.company.id,
            docDate: { gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1) },
          },
        }),
        prisma.salesDocument.count({
          where: {
            companyId: ctx.company.id,
            docType: 'QUOTATION',
            docDate: { gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1) },
          },
        }),
      ]);

    if (!company) {
      return NextResponse.json({ error: 'Company not found' }, { status: 404 });
    }

    // Auto-issue a shopJoinCode if missing
    let shopJoinCode = company.shopJoinCode;
    if (!shopJoinCode) {
      shopJoinCode = makeJoinCode(company.tradingName || company.name);
      await prisma.company.update({
        where: { id: company.id },
        data: { shopJoinCode },
      });
    }

    const effective = resolveEffectivePlanState(company);
    let currentCompanyPlanCode = company.planCode;
    if (effective.trialOrLicenseExpired && company.planCode !== 'FREE') {
      await prisma.company.update({
        where: { id: company.id },
        data: {
          planCode: 'FREE',
          planActivatedByLicense: false,
          planTrialEndsAt: null,
          planLicenseExpiresAt: null,
        },
      });
      currentCompanyPlanCode = 'FREE';
    }

    const [licenseKeys, popRequests, platformShops, platformUsersRaw, activeSessionsRaw, platformErrors] = await Promise.all([
      ctx.isPlatformAdmin
        ? prisma.planLicenseKey.findMany({
            orderBy: { createdAt: 'desc' },
            take: 60,
          })
        : Promise.resolve([]),
      prisma.planPaymentRequest.findMany({
        where: ctx.isPlatformAdmin ? {} : { companyId: company.id },
        orderBy: { createdAt: 'desc' },
        take: 40,
      }),
      ctx.isPlatformAdmin
        ? prisma.company.findMany({
            include: {
              _count: {
                select: {
                  products: { where: { isActive: true } },
                  companyUsers: true,
                  salesDocuments: true,
                  posSales: true,
                },
              },
              companyUsers: {
                include: {
                  user: {
                    select: {
                      id: true,
                      name: true,
                      email: true,
                      emailVerifiedAt: true,
                      username: true,
                      salesCode: true,
                      isActive: true,
                      lastLoginAt: true,
                      credentialVaultEncrypted: true,
                    },
                  },
                },
                orderBy: { createdAt: 'asc' },
                take: 25,
              },
              auditLogs: {
                orderBy: { createdAt: 'desc' },
                take: 5,
                select: {
                  id: true,
                  createdAt: true,
                  userName: true,
                  username: true,
                  module: true,
                  action: true,
                  reference: true,
                },
              },
            },
            orderBy: { createdAt: 'desc' },
            take: 100,
          })
        : Promise.resolve([]),
      ctx.isPlatformAdmin
        ? prisma.user.findMany({
            include: {
              companyUsers: {
                include: {
                  company: { select: { id: true, name: true, tradingName: true } },
                },
              },
            },
            orderBy: { createdAt: 'desc' },
            take: 150,
          })
        : Promise.resolve([]),
      ctx.isPlatformAdmin
        ? prisma.userSession.findMany({
            where: {
              revokedAt: null,
              expiresAt: { gt: new Date() },
            },
            include: {
              user: { select: { id: true, name: true, email: true, username: true } },
            },
            orderBy: { lastActivityAt: 'desc' },
            take: 100,
          })
        : Promise.resolve([]),
      ctx.isPlatformAdmin
        ? prisma.systemErrorLog.findMany({
            orderBy: { createdAt: 'desc' },
            take: 25,
          })
        : Promise.resolve([]),
    ]);

    const activeCompanyIds = new Set(activeSessionsRaw.map((s) => s.companyId));
    const fifteenMinsAgo = Date.now() - 15 * 60_000;
    const companySessionMap = new Map<
      string,
      { lastOnlineAt: string; loggedInAt: string; isOnlineNow: boolean }
    >();
    const userSessionMap = new Map<
      string,
      { lastOnlineAt: string; loggedInAt: string; isOnlineNow: boolean }
    >();

    for (const s of activeSessionsRaw) {
      const online = s.lastActivityAt.getTime() >= fifteenMinsAgo;
      if (!companySessionMap.has(s.companyId)) {
        companySessionMap.set(s.companyId, {
          lastOnlineAt: s.lastActivityAt.toISOString(),
          loggedInAt: s.createdAt.toISOString(),
          isOnlineNow: online,
        });
      }
      if (!userSessionMap.has(s.userId)) {
        userSessionMap.set(s.userId, {
          lastOnlineAt: s.lastActivityAt.toISOString(),
          loggedInAt: s.createdAt.toISOString(),
          isOnlineNow: online,
        });
      }
    }

    const safeDecrypt = (enc?: string | null): string | null => {
      if (!enc) return null;
      try {
        return decryptPayload(enc);
      } catch {
        return null;
      }
    };

    const mailStatus = ctx.isPlatformAdmin ? await getMailTransportStatus() : undefined;

    return NextResponse.json({
      company: {
        ...company,
        planCode: currentCompanyPlanCode,
        shopJoinCode,
      },
      isPlatformAdmin: ctx.isPlatformAdmin,
      mailStatus,
      plan: effective.plan,
      billingCycle: effective.billingCycle,
      isOnTrial: effective.isOnTrial,
      trialDaysLeft: effective.trialDaysLeft,
      trialEndsAt: effective.trialEndsAt,
      activatedByLicense: effective.activatedByLicense,
      licenseExpiresAt: effective.licenseExpiresAt,
      licenseDaysLeft: effective.licenseDaysLeft,
      expiringWithinFiveDays: effective.expiringWithinFiveDays,
      usage: {
        productsCount,
        usersCount,
        shopsCount,
        salesThisMonth: openSalesMonth,
        quotesThisMonth: openQuotesMonth,
      },
      catalog: Object.values(PLAN_CATALOG),
      support: SUPPORT_CONTACT,
      licenseKeys: licenseKeys.map((k) => ({
        ...k,
        formattedCode: format24DigitCode(k.code),
      })),
      popRequests: popRequests.map((r) => ({
        ...r,
        amountUsd: Number(r.amountUsd),
      })),
      allShops: platformShops.map((sh) => {
        const eff = resolveEffectivePlanState(sh);
        const ownerMembership =
          sh.companyUsers.find((cu) => cu.role === 'BUSINESS_OWNER') ?? sh.companyUsers[0];
        const sessMeta = companySessionMap.get(sh.id);
        const latestUserLoginMs = sh.companyUsers.reduce((maxMs, cu) => {
          const t = cu.user.lastLoginAt?.getTime() ?? 0;
          return t > maxMs ? t : maxMs;
        }, 0);
        const resolvedLastLoginAt =
          latestUserLoginMs > 0
            ? new Date(latestUserLoginMs).toISOString()
            : ownerMembership?.user.lastLoginAt?.toISOString() ?? null;
        return {
          id: sh.id,
          name: sh.name,
          tradingName: sh.tradingName,
          companyEmail: sh.email,
          phone: sh.phone,
          city: sh.city,
          address1: sh.address1,
          baseCurrencyCode: sh.baseCurrencyCode,
          planCode: eff.plan.code,
          planName: eff.plan.name,
          billingCycle: eff.billingCycle,
          isOnTrial: eff.isOnTrial,
          trialDaysLeft: eff.trialDaysLeft,
          activatedByLicense: eff.activatedByLicense,
          licenseExpiresAt: eff.licenseExpiresAt,
          isSuspended: sh.isSuspended,
          suspendedReason: sh.suspendedReason,
          shopJoinCode: sh.shopJoinCode,
          ownerUserId: ownerMembership?.user.id ?? null,
          ownerUsername: ownerMembership?.user.username ?? null,
          ownerName: ownerMembership?.user.name ?? sh.name,
          ownerEmail: ownerMembership?.user.email ?? sh.email,
          ownerEmailVerified: Boolean(ownerMembership?.user.emailVerifiedAt),
          ownerPassword: safeDecrypt(ownerMembership?.user.credentialVaultEncrypted),
          lastLoginAt: resolvedLastLoginAt,
          loggedInAt: sessMeta?.loggedInAt ?? resolvedLastLoginAt,
          lastOnlineAt: sessMeta?.lastOnlineAt ?? resolvedLastLoginAt,
          isOnlineNow: Boolean(sessMeta?.isOnlineNow),
          isLoggedInNow: activeCompanyIds.has(sh.id),
          productsCount: sh._count.products,
          usersCount: sh._count.companyUsers,
          salesCount: sh._count.salesDocuments + sh._count.posSales,
          createdAt: sh.createdAt.toISOString(),
          recentActivity: sh.auditLogs.map((a) => ({
            id: a.id,
            createdAt: a.createdAt.toISOString(),
            actor: a.userName || a.username || 'System',
            module: a.module,
            action: a.action,
            reference: a.reference,
          })),
          users: sh.companyUsers.map((cu) => {
            const uSess = userSessionMap.get(cu.user.id);
            return {
              id: cu.user.id,
              userId: cu.user.id,
              name: cu.user.name,
              username: cu.user.username,
              email: cu.user.email,
              emailVerified: Boolean(cu.user.emailVerifiedAt),
              salesCode: cu.user.salesCode,
              role: cu.role,
              isActive: cu.user.isActive,
              lastLoginAt: cu.user.lastLoginAt?.toISOString() ?? null,
              lastOnlineAt: uSess?.lastOnlineAt ?? cu.user.lastLoginAt?.toISOString() ?? null,
              isOnlineNow: Boolean(uSess?.isOnlineNow),
              issuedPassword: safeDecrypt(cu.user.credentialVaultEncrypted),
            };
          }),
        };
      }),
      platformUsers: ctx.isPlatformAdmin
        ? platformUsersRaw.map((u) => {
            const uSess = userSessionMap.get(u.id);
            return {
              id: u.id,
              name: u.name,
              username: u.username,
              email: u.email,
              salesCode: u.salesCode,
              role: u.companyUsers[0]?.role ?? 'USER',
              isPlatformAdmin: (u.username ?? '').toLowerCase() === 'admin',
              companyId: u.companyUsers[0]?.company.id ?? '',
              companyName:
                u.companyUsers.map((cu) => cu.company.tradingName || cu.company.name).join(', ') ||
                'Unassigned',
              isActive: u.isActive,
              lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
              lastOnlineAt: uSess?.lastOnlineAt ?? u.lastLoginAt?.toISOString() ?? null,
              isOnlineNow: Boolean(uSess?.isOnlineNow),
              issuedPassword: safeDecrypt(u.credentialVaultEncrypted),
              companies: u.companyUsers.map((cu) => ({
                companyId: cu.company.id,
                companyName: cu.company.tradingName || cu.company.name,
                role: cu.role,
              })),
            };
          })
        : [],
      systemErrors: ctx.isPlatformAdmin ? platformErrors : [],
      platformMetrics: ctx.isPlatformAdmin
        ? {
            totalTenants: platformShops.length,
            activeTenants: platformShops.filter((s) => !s.isSuspended).length,
            totalUsers: platformUsersRaw.length,
            activeSessions: activeSessionsRaw.length,
            pendingPops: popRequests.filter((r) => r.status === 'PENDING').length,
            errors24h: platformErrors.filter(
              (e) => e.createdAt.getTime() >= Date.now() - 24 * 60 * 60 * 1000
            ).length,
          }
        : undefined,
    });
  } catch (err) {
    return handleApiError(err, '/api/shop');
  }
}

const shopActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('CHANGE_PLAN'),
    planCode: z.enum(['FREE', 'BASIC', 'BUSINESS', 'PREMIUM']),
    billingCycle: z.enum(['MONTHLY', 'YEARLY']).default('MONTHLY'),
    licenseCode: z.string().optional(),
  }),
  z.object({
    action: z.literal('GENERATE_LICENSE_KEY'),
    planCode: z.enum(['BASIC', 'BUSINESS', 'PREMIUM']),
    billingCycle: z.enum(['MONTHLY', 'YEARLY']).default('MONTHLY'),
    issuedForLabel: z.string().max(120).optional().nullable(),
    popRequestId: z.string().optional().nullable(),
  }),
  z.object({
    action: z.literal('REVOKE_LICENSE_KEY'),
    licenseKeyId: z.string().min(4),
  }),
  z.object({
    action: z.literal('ADMIN_CONTROL_SHOP'),
    targetCompanyId: z.string().min(4),
    operation: z.enum(['SUSPEND', 'ACTIVATE', 'SET_PLAN', 'EXTEND_TRIAL_30D', 'SWITCH_INTO_SHOP']),
    planCode: z.enum(['FREE', 'BASIC', 'BUSINESS', 'PREMIUM']).optional(),
    billingCycle: z.enum(['MONTHLY', 'YEARLY']).optional(),
    reason: z.string().max(200).optional().nullable(),
  }),
  z.object({
    action: z.literal('REQUEST_COMPANY_SECURITY_CODE'),
    targetCompanyId: z.string().min(4),
    operation: z.enum(['EDIT_COMPANY', 'DELETE_COMPANY']),
    adminPassword: z.string().min(1),
  }),
  z.object({
    action: z.literal('ADMIN_UPDATE_COMPANY_SECURED'),
    targetCompanyId: z.string().min(4),
    adminPassword: z.string().min(1),
    approvalCode: z.string().min(4).max(12),
    name: z.string().min(2).max(120).optional(),
    tradingName: z.string().max(120).optional().nullable(),
    email: lenientEmailSchema.optional().nullable(),
    phone: z.string().max(40).optional().nullable(),
    city: z.string().max(60).optional().nullable(),
    address1: z.string().max(200).optional().nullable(),
    planCode: z.enum(['FREE', 'BASIC', 'BUSINESS', 'PREMIUM']).optional(),
    billingCycle: z.enum(['MONTHLY', 'YEARLY']).optional(),
  }),
  z.object({
    action: z.literal('ADMIN_CONTROL_EDIT_COMPANY'),
    targetCompanyId: z.string().min(4),
    name: z.string().min(2).max(120).optional(),
    tradingName: z.string().max(120).optional().nullable(),
    companyEmail: lenientEmailSchema.optional().nullable(),
    phone: z.string().max(40).optional().nullable(),
    city: z.string().max(60).optional().nullable(),
    address1: z.string().max(200).optional().nullable(),
    planCode: z.enum(['FREE', 'BASIC', 'BUSINESS', 'PREMIUM']).optional(),
    billingCycle: z.enum(['MONTHLY', 'YEARLY']).optional(),
    ownerUserId: z.string().optional().nullable(),
    ownerName: z.string().min(2).max(120).optional(),
    ownerEmail: lenientEmailSchema.optional(),
    ownerUsername: z.string().min(3).max(40).optional(),
    ownerNewPassword: z.string().min(6).max(128).optional().nullable(),
    markEmailVerified: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('ADMIN_DELETE_COMPANY_SECURED'),
    targetCompanyId: z.string().min(4),
    adminPassword: z.string().min(1),
    approvalCode: z.string().min(4).max(12),
  }),
  z.object({
    action: z.literal('ADMIN_MANAGE_USER'),
    targetUserId: z.string().min(4),
    operation: z.enum(['UPDATE', 'DELETE', 'RESEND_VERIFICATION']).default('UPDATE'),
    name: z.string().min(2).max(120).optional(),
    email: lenientEmailSchema.optional(),
    username: z.string().min(3).max(40).optional(),
    salesCode: z.string().max(30).optional().nullable(),
    newPassword: z.string().min(6).max(128).optional(),
    isActive: z.boolean().optional(),
    markEmailVerified: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('REDEEM_LICENSE_KEY'),
    licenseCode: z.string().min(18).max(40),
    expectedPlanCode: z.enum(['BASIC', 'BUSINESS', 'PREMIUM']).optional(),
  }),
  z.object({
    action: z.literal('SUBMIT_POP_REQUEST'),
    planCode: z.enum(['BASIC', 'BUSINESS', 'PREMIUM']),
    billingCycle: z.enum(['MONTHLY', 'YEARLY']).default('MONTHLY'),
    paymentMethod: z.string().min(2).max(40).default('ECOCASH'),
    reference: z.string().min(2).max(120),
    popNotes: z.string().max(1000).optional().nullable(),
    popAttachmentUrl: z.string().max(250000).optional().nullable(),
  }),
  z.object({
    action: z.literal('UPDATE_SHOP_OPTIONS'),
    defaultReorderLevel: z.number().int().min(0).max(10000).optional(),
    moneyPlanJson: z.record(z.string(), z.unknown()).optional(),
    taxClearanceJson: z.record(z.string(), z.unknown()).optional(),
    zimraConfigJson: z.record(z.string(), z.unknown()).optional(),
    zimraIntegrationMode: z.string().optional(),
    regenerateJoinCode: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('CREATE_ANOTHER_SHOP'),
    shopName: z.string().min(2).max(100),
    city: z.string().optional().nullable(),
    phone: z.string().optional().nullable(),
    baseCurrencyCode: z.enum(['USD', 'ZIG', 'ZAR', 'GBP', 'EUR']).default('USD'),
    copyProducts: z.boolean().default(true),
  }),
  z.object({
    action: z.literal('JOIN_SHOP_CODE'),
    joinCode: z.string().min(4).max(32),
  }),
  z.object({
    action: z.literal('ADMIN_MAIL_CONFIG'),
    mode: z.enum(['GMAIL_SMTP', 'CUSTOM_SMTP', 'RESEND']),
    smtpHost: z.string().max(120).optional(),
    smtpPort: z.number().int().min(1).max(65535).optional(),
    smtpSecure: z.boolean().optional(),
    smtpUser: z.string().max(160).optional(),
    smtpPass: z.string().max(200).optional(),
    fromEmail: z.string().max(160).optional(),
    resendApiKey: z.string().max(200).optional(),
  }),
  z.object({
    action: z.literal('ADMIN_TEST_MAIL'),
    testTo: lenientEmailSchema,
  }),
  z.object({
    action: z.literal('SUBMIT_FEEDBACK'),
    kind: z.enum(['PROBLEM_REPORT', 'RATING', 'BUSINESS_CHECKUP']),
    subject: z.string().min(2).max(160),
    message: z.string().min(2).max(2000),
    rating: z.number().int().min(1).max(5).optional(),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const body = shopActionSchema.parse(await req.json());

    if (body.action === 'JOIN_SHOP_CODE') {
      const ctx = await getAuthContext();
      if (!ctx) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
      const code = body.joinCode.trim().toUpperCase();
      const target = await prisma.company.findFirst({
        where: { shopJoinCode: code },
      });
      if (!target) {
        return NextResponse.json(
          { error: `No shop found with Join Code "${code}". Check the code with your shop administrator.` },
          { status: 404 }
        );
      }

      const existingMembership = await prisma.companyUser.findUnique({
        where: { companyId_userId: { companyId: target.id, userId: ctx.user.id } },
      });

      if (!existingMembership) {
        const plan = getPlanDefinition(target.planCode);
        const currentMembers = await prisma.companyUser.count({ where: { companyId: target.id } });
        if (plan.limits.people !== null && currentMembers >= plan.limits.people) {
          return NextResponse.json(
            {
              error: planQuotaError(
                `${plan.name} plan allows up to ${plan.limits.people} team member(s). Upgrade to Business ($4.50/mo) or Premium ($9.50/mo) to join more staff.`
              ),
            },
            { status: 403 }
          );
        }

        const role = 'SALESPERSON';
        await prisma.companyUser.create({
          data: {
            companyId: target.id,
            userId: ctx.user.id,
            role,
            permissions: getDefaultPermissionsForRole(role) as object,
            moduleMatrixJson: getDefaultModuleMatrixForRole(role) as object,
            branchAccessMode: 'ALL',
            maxDiscountPct: 10,
          },
        });
      }

      await setSessionCookie(
        {
          userId: ctx.user.id,
          companyId: target.id,
          email: ctx.user.email,
          name: ctx.user.name,
          username: ctx.user.username,
        },
        { createSessionRecord: true }
      );

      await recordAudit({
        companyId: target.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'COMPANY_MANAGEMENT',
        action: 'JOIN_SHOP_BY_CODE',
        entityType: 'Company',
        entityId: target.id,
        reference: code,
      });

      return NextResponse.json({
        ok: true,
        companyId: target.id,
        shopName: target.tradingName || target.name,
      });
    }

    if (body.action === 'ADMIN_MAIL_CONFIG') {
      const ctx = await getAuthContext();
      if (!ctx) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
      if (!ctx.isPlatformAdmin) {
        return NextResponse.json(
          { error: 'Only 263 Smartbooks Admin can configure server email delivery.' },
          { status: 403 }
        );
      }

      if (body.mode === 'RESEND') {
        if (!body.resendApiKey?.trim()) {
          return NextResponse.json({ error: 'Enter your Resend API Key.' }, { status: 400 });
        }
        await savePlatformMailConfig({
          mode: 'RESEND',
          resendApiKey: body.resendApiKey.trim(),
          fromEmail: body.fromEmail?.trim() || '263 Smart Books <no-reply@263smartbooks.co.zw>',
        });
      } else {
        if (!body.smtpUser?.trim() || !body.smtpPass?.trim()) {
          return NextResponse.json(
            { error: 'Enter both Email Address / Username and App Password.' },
            { status: 400 }
          );
        }
        await savePlatformMailConfig({
          mode: body.mode,
          smtpHost: body.mode === 'GMAIL_SMTP' ? 'smtp.gmail.com' : body.smtpHost?.trim() || 'smtp.gmail.com',
          smtpPort: body.mode === 'GMAIL_SMTP' ? 465 : body.smtpPort ?? 465,
          smtpSecure: body.mode === 'GMAIL_SMTP' ? true : body.smtpSecure ?? true,
          smtpUser: body.smtpUser.trim(),
          smtpPass: body.smtpPass.replace(/\s+/g, '').trim(),
          fromEmail: body.fromEmail?.trim() || `263 Smart Books <${body.smtpUser.trim()}>`,
        });
      }

      const status = await getMailTransportStatus();
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        module: 'SECURITY',
        action: 'UPDATE_PLATFORM_MAIL_CONFIG',
        entityType: 'MailConfig',
        entityId: ctx.company.id,
        reference: `${body.mode} (${status.senderEmail ?? 'configured'})`,
      });
      return NextResponse.json({ ok: true, mailStatus: status });
    }

    if (body.action === 'ADMIN_TEST_MAIL') {
      const ctx = await getAuthContext();
      if (!ctx) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
      if (!ctx.isPlatformAdmin) {
        return NextResponse.json({ error: 'Admin access required.' }, { status: 403 });
      }
      const res = await sendAppEmail({
        to: body.testTo.trim(),
        subject: '263 Smart Books — Email Verification Delivery Test',
        text: 'Your 263 Smart Books email server is configured and delivering verification emails cleanly.',
        companyId: ctx.company.id,
        userId: ctx.user.id,
        userName: ctx.user.name,
        action: 'TEST_PLATFORM_MAIL',
      });
      if (!res.dispatched) {
        return NextResponse.json(
          { error: res.error || 'Email transport failed to dispatch test message.', provider: res.provider },
          { status: 400 }
        );
      }
      return NextResponse.json({
        ok: true,
        dispatched: true,
        provider: res.provider,
        message: `Test verification email sent to ${body.testTo.trim()} via ${res.provider}!`,
      });
    }

    if (body.action === 'SUBMIT_FEEDBACK') {
      const ctx = await getAuthContext();
      if (!ctx) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'SYSTEM_SETTINGS',
        action: `USER_${body.kind}`,
        entityType: 'SupportFeedback',
        entityId: ctx.company.id,
        reference: body.subject,
        details: {
          message: body.message,
          rating: body.rating ?? null,
          supportEmail: SUPPORT_CONTACT.email,
          helpline: SUPPORT_CONTACT.helplineDisplay,
        },
      });

      await createNotification({
        companyId: ctx.company.id,
        category: 'SYSTEM_ERROR',
        severity: 'INFO',
        title:
          body.kind === 'RATING'
            ? `Thank you for rating 263 Smart Books (${body.rating ?? 5}/5 stars)`
            : `Support Ticket Logged: ${body.subject}`,
        message: `${body.message} — Need urgent help? Call/WhatsApp ${SUPPORT_CONTACT.helplineDisplay} or email ${SUPPORT_CONTACT.email}.`,
      });

      return NextResponse.json({
        ok: true,
        support: SUPPORT_CONTACT,
      });
    }

    if (body.action === 'CREATE_ANOTHER_SHOP') {
      const ctx = await requireModuleAuth('COMPANY_MANAGEMENT', 'CONFIGURE');
      const currentPlan = getPlanDefinition(ctx.company.planCode);
      const userShopsCount = await prisma.companyUser.count({ where: { userId: ctx.user.id } });
      if (currentPlan.limits.shops !== null && userShopsCount >= currentPlan.limits.shops) {
        return NextResponse.json(
          {
            error: `Your current ${currentPlan.name} plan allows ${currentPlan.limits.shops} shop. Upgrade to the Premium plan ($9.50/mo or $95/yr) for unlimited shops.`,
          },
          { status: 403 }
        );
      }

      const fy = new Date().getFullYear();
      const cleanPrefix = body.shopName.replace(/[^A-Za-z0-9]/g, '') || 'Shop';
      const slug = `${cleanPrefix.toLowerCase().slice(0, 24)}-${Date.now().toString(36)}`;
      const joinCode = makeJoinCode(body.shopName);

      const newShop = await prisma.$transaction(async (tx) => {
        const comp = await tx.company.create({
          data: {
            name: body.shopName.trim(),
            tradingName: body.shopName.trim(),
            slug,
            companyGroupKey: `shop-${slug}`,
            databaseName: `${cleanPrefix.slice(0, 20)}${fy}`,
            fiscalYear: fy,
            isCurrentFiscalYear: true,
            city: body.city ?? ctx.company.city ?? null,
            phone: body.phone ?? ctx.company.phone ?? null,
            email: ctx.user.email,
            baseCurrencyCode: body.baseCurrencyCode,
            vatEnabled: true,
            defaultTaxRate: 15,
            planCode: ctx.company.planCode,
            planBillingCycle: ctx.company.planBillingCycle,
            shopJoinCode: joinCode,
          },
        });

        await provisionCompanyDefaults(tx, comp.id, {
          companyName: body.shopName.trim(),
          branchName: 'Main Shop',
          branchCode: 'MAIN',
          baseCurrencyCode: body.baseCurrencyCode,
          fiscalYearStartMonth: 1,
          skipSampleProduct: Boolean(body.copyProducts),
        });

        await tx.companyUser.create({
          data: {
            companyId: comp.id,
            userId: ctx.user.id,
            role: 'BUSINESS_OWNER',
            permissions: getDefaultPermissionsForRole('BUSINESS_OWNER') as object,
            moduleMatrixJson: getDefaultModuleMatrixForRole('BUSINESS_OWNER') as object,
            branchAccessMode: 'ALL',
            maxDiscountPct: 100,
          },
        });

        let copiedAny = false;
        if (body.copyProducts) {
          const sourceProds = await tx.product.findMany({
            where: { companyId: ctx.company.id, isActive: true },
            take: 1000,
          });
          for (const p of sourceProds) {
            await tx.product.create({
              data: {
                companyId: comp.id,
                code: p.code,
                barcode: p.barcode,
                name: p.name,
                description: p.description,
                subcategory: p.subcategory,
                unit: p.unit,
                buyingPrice: p.buyingPrice,
                sellingPrice: p.sellingPrice,
                wholesalePrice: p.wholesalePrice,
                retailPrice: p.retailPrice,
                minStockLevel: p.minStockLevel,
                maxStockLevel: p.maxStockLevel,
                costingMethod: p.costingMethod,
                imageUrl: p.imageUrl,
                isService: p.isService,
                isActive: true,
              },
            });
            copiedAny = true;
          }
        }
        if (!copiedAny) {
          await seedStarterSampleProduct(tx, comp.id, {
            companyName: body.shopName.trim(),
          });
        }

        return comp;
      });

      await setSessionCookie(
        {
          userId: ctx.user.id,
          companyId: newShop.id,
          email: ctx.user.email,
          name: ctx.user.name,
          username: ctx.user.username,
        },
        { createSessionRecord: true }
      );

      await recordAudit({
        companyId: newShop.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'COMPANY_MANAGEMENT',
        action: 'CREATE_SHOP',
        entityType: 'Company',
        entityId: newShop.id,
        reference: newShop.name,
        details: { copiedProducts: body.copyProducts, joinCode },
      });

      return NextResponse.json({ shop: newShop, joinCode }, { status: 201 });
    }

    // Plan Licensing, POP & Settings Actions
    if (body.action === 'SUBMIT_POP_REQUEST') {
      const ctx = await getAuthContext();
      if (!ctx) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
      const targetPlan = PLAN_CATALOG[body.planCode as PlanCode];
      const amountUsd =
        body.billingCycle === 'YEARLY' ? targetPlan.yearlyPriceUsd : targetPlan.monthlyPriceUsd;

      const reqRec = await prisma.planPaymentRequest.create({
        data: {
          companyId: ctx.company.id,
          companyName: ctx.company.tradingName || ctx.company.name,
          requestedByUserId: ctx.user.id,
          requestedByName: ctx.user.name,
          requestedByEmail: ctx.user.email,
          planCode: body.planCode,
          billingCycle: body.billingCycle,
          amountUsd,
          paymentMethod: body.paymentMethod.trim().toUpperCase(),
          reference: body.reference.trim(),
          popNotes: body.popNotes?.trim() || null,
          popAttachmentUrl: body.popAttachmentUrl || null,
          status: 'PENDING',
        },
      });

      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'COMPANY_MANAGEMENT',
        action: 'SUBMIT_PLAN_POP',
        entityType: 'PlanPaymentRequest',
        entityId: reqRec.id,
        reference: `${targetPlan.name} (${body.billingCycle}) — ${body.reference.trim()}`,
      });

      await createNotification({
        companyId: ctx.company.id,
        category: 'SYSTEM_ERROR',
        severity: 'INFO',
        title: `POP Submitted for ${targetPlan.name} (${body.billingCycle})`,
        message: `Ref: ${body.reference.trim()} ($${amountUsd.toFixed(2)} via ${body.paymentMethod}). Contact Admin on ${SUPPORT_CONTACT.helplineDisplay} to receive your 18-digit licence PIN.`,
      });

      await sendAppEmail({
        to: SUPPORT_CONTACT.email,
        subject: `New POP Submitted: ${ctx.company.tradingName || ctx.company.name} — ${targetPlan.name}`,
        text: [
          `Shop: ${ctx.company.tradingName || ctx.company.name}`,
          `User: ${ctx.user.name} (${ctx.user.email})`,
          `Plan: ${targetPlan.name} (${body.billingCycle}) — US$${amountUsd.toFixed(2)}`,
          `Method: ${body.paymentMethod} | Ref: ${body.reference.trim()}`,
          body.popNotes ? `Notes: ${body.popNotes}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        companyId: ctx.company.id,
        userId: ctx.user.id,
        action: 'POP_EMAIL_ADMIN_ALERT',
        attachmentBase64: body.popAttachmentUrl ?? undefined,
        attachmentFilename: body.popAttachmentUrl ? `POP-${body.reference.trim()}.png` : undefined,
      });

      return NextResponse.json(
        {
          ok: true,
          request: { ...reqRec, amountUsd: Number(reqRec.amountUsd) },
          support: SUPPORT_CONTACT,
        },
        { status: 201 }
      );
    }

    if (
      body.action === 'REQUEST_COMPANY_SECURITY_CODE' ||
      body.action === 'ADMIN_UPDATE_COMPANY_SECURED' ||
      body.action === 'ADMIN_DELETE_COMPANY_SECURED' ||
      body.action === 'ADMIN_CONTROL_EDIT_COMPANY' ||
      body.action === 'ADMIN_MANAGE_USER'
    ) {
      const ctx = await getAuthContext();
      if (!ctx) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
      if (!ctx.isPlatformAdmin) {
        return NextResponse.json(
          { error: 'Platform Administrator authorization required.' },
          { status: 403 }
        );
      }

      if (body.action === 'ADMIN_CONTROL_EDIT_COMPANY') {
        const target = await prisma.company.findUnique({
          where: { id: body.targetCompanyId },
          include: {
            companyUsers: {
              include: { user: true },
              orderBy: { createdAt: 'asc' },
            },
          },
        });
        if (!target) {
          return NextResponse.json({ error: 'Target company not found.' }, { status: 404 });
        }

        const ownerMember =
          (body.ownerUserId
            ? target.companyUsers.find((cu) => cu.userId === body.ownerUserId)
            : undefined) ??
          target.companyUsers.find((cu) => cu.role === 'BUSINESS_OWNER') ??
          target.companyUsers[0];

        if (body.ownerEmail && ownerMember && body.ownerEmail !== ownerMember.user.email) {
          const emailTaken = await prisma.user.findUnique({ where: { email: body.ownerEmail } });
          if (emailTaken && emailTaken.id !== ownerMember.userId) {
            return NextResponse.json(
              { error: `Email "${body.ownerEmail}" is already in use by another account.` },
              { status: 409 }
            );
          }
        }
        if (body.ownerUsername && ownerMember) {
          const normalizedUser = body.ownerUsername.toLowerCase().trim();
          const usernameTaken = await prisma.user.findUnique({ where: { username: normalizedUser } });
          if (usernameTaken && usernameTaken.id !== ownerMember.userId) {
            return NextResponse.json(
              { error: `Username "${normalizedUser}" is already taken.` },
              { status: 409 }
            );
          }
        }

        const updatedShop = await prisma.company.update({
          where: { id: target.id },
          data: {
            name: body.name?.trim() || undefined,
            tradingName: body.tradingName !== undefined ? body.tradingName?.trim() || null : undefined,
            email: body.companyEmail !== undefined ? body.companyEmail : undefined,
            phone: body.phone !== undefined ? body.phone?.trim() || null : undefined,
            city: body.city !== undefined ? body.city?.trim() || null : undefined,
            address1: body.address1 !== undefined ? body.address1?.trim() || null : undefined,
            planCode: body.planCode ?? undefined,
            planBillingCycle: body.billingCycle ?? undefined,
          },
        });

        if (ownerMember) {
          const ownerUpdate: Record<string, unknown> = {};
          if (body.ownerName) ownerUpdate.name = body.ownerName.trim();
          if (body.ownerEmail) ownerUpdate.email = body.ownerEmail;
          if (body.ownerUsername) ownerUpdate.username = body.ownerUsername.toLowerCase().trim();
          if (typeof body.markEmailVerified === 'boolean') {
            ownerUpdate.emailVerifiedAt = body.markEmailVerified ? new Date() : null;
          }
          if (body.ownerNewPassword && body.ownerNewPassword.trim()) {
            const np = body.ownerNewPassword.trim();
            ownerUpdate.passwordHash = await hashPassword(np);
            ownerUpdate.credentialVaultEncrypted = encryptPayload(np);
            ownerUpdate.passwordChangedAt = new Date();
            ownerUpdate.failedLoginAttempts = 0;
            ownerUpdate.lockedUntil = null;
          }
          if (Object.keys(ownerUpdate).length > 0) {
            await prisma.user.update({
              where: { id: ownerMember.userId },
              data: ownerUpdate,
            });
          }
        }

        await recordAudit({
          companyId: target.id,
          userId: ctx.user.id,
          username: ctx.user.username,
          userName: ctx.user.name,
          module: 'COMPANY_MANAGEMENT',
          action: 'PLATFORM_ADMIN_CONTROL_EDIT_COMPANY',
          entityType: 'Company',
          entityId: target.id,
          reference: updatedShop.tradingName || updatedShop.name,
          details: {
            companyEmail: updatedShop.email,
            ownerEmail: body.ownerEmail ?? ownerMember?.user.email ?? null,
            passwordChanged: Boolean(body.ownerNewPassword?.trim()),
            verifiedToggle: body.markEmailVerified ?? null,
          },
        });

        return NextResponse.json({ ok: true, shop: updatedShop });
      }

      if (body.action === 'ADMIN_MANAGE_USER') {
        const targetUser = await prisma.user.findUnique({
          where: { id: body.targetUserId },
          include: { companyUsers: { include: { company: true }, take: 1 } },
        });
        if (!targetUser) {
          return NextResponse.json({ error: 'User not found.' }, { status: 404 });
        }
        const isTargetSuper =
          targetUser.username?.toLowerCase() === 'admin' ||
          targetUser.email.toLowerCase() === SUPPORT_CONTACT.email.toLowerCase();

        if (body.operation === 'RESEND_VERIFICATION') {
          const targetComp = targetUser.companyUsers[0]?.company;
          const delivery = await issueAndSendVerificationEmail({
            userId: targetUser.id,
            companyId: targetComp?.id ?? ctx.company.id,
            companyName: targetComp?.tradingName || targetComp?.name || '263 Smart Books',
            email: targetUser.email,
            userName: targetUser.name,
            origin: resolvePublicOrigin(req),
            joinCode: targetComp?.shopJoinCode,
          });
          return NextResponse.json({
            ok: true,
            dispatched: delivery.dispatched,
            provider: delivery.provider,
            error: delivery.error,
          });
        }

        if (body.operation === 'DELETE') {
          if (isTargetSuper) {
            return NextResponse.json(
              { error: 'Primary Platform Administrator account cannot be deleted.' },
              { status: 403 }
            );
          }
          await prisma.$transaction(async (tx) => {
            await tx.userSession.deleteMany({ where: { userId: targetUser.id } });
            await tx.companyUser.deleteMany({ where: { userId: targetUser.id } });
            await tx.user.delete({ where: { id: targetUser.id } });
          });
          await recordAudit({
            companyId: ctx.company.id,
            userId: ctx.user.id,
            username: ctx.user.username,
            userName: ctx.user.name,
            module: 'USER_MANAGEMENT',
            action: 'PLATFORM_ADMIN_DELETE_USER',
            entityType: 'User',
            entityId: targetUser.id,
            reference: targetUser.username ?? targetUser.email,
          });
          return NextResponse.json({ ok: true, deleted: true });
        }

        if (body.email && body.email !== targetUser.email) {
          const clash = await prisma.user.findUnique({ where: { email: body.email } });
          if (clash && clash.id !== targetUser.id) {
            return NextResponse.json(
              { error: `Email "${body.email}" is already used by another account.` },
              { status: 409 }
            );
          }
        }
        if (body.username) {
          const cleanU = body.username.toLowerCase().trim();
          const uClash = await prisma.user.findUnique({ where: { username: cleanU } });
          if (uClash && uClash.id !== targetUser.id) {
            return NextResponse.json(
              { error: `Username "${cleanU}" is already taken.` },
              { status: 409 }
            );
          }
        }

        const updateData: Record<string, unknown> = {};
        if (body.name) updateData.name = body.name.trim();
        if (body.email) updateData.email = body.email;
        if (body.username) updateData.username = body.username.toLowerCase().trim();
        if (body.salesCode !== undefined) updateData.salesCode = body.salesCode || null;
        if (typeof body.isActive === 'boolean') updateData.isActive = body.isActive;
        if (typeof body.markEmailVerified === 'boolean') {
          updateData.emailVerifiedAt = body.markEmailVerified ? new Date() : null;
        }
        if (body.newPassword) {
          updateData.passwordHash = await hashPassword(body.newPassword);
          updateData.credentialVaultEncrypted = encryptPayload(body.newPassword);
          updateData.passwordChangedAt = new Date();
          updateData.failedLoginAttempts = 0;
          updateData.lockedUntil = null;
        }
        const updatedUser = await prisma.user.update({
          where: { id: targetUser.id },
          data: updateData,
        });
        await recordAudit({
          companyId: targetUser.companyUsers[0]?.companyId ?? ctx.company.id,
          userId: ctx.user.id,
          username: ctx.user.username,
          userName: ctx.user.name,
          module: 'USER_MANAGEMENT',
          action: 'PLATFORM_ADMIN_UPDATE_USER',
          entityType: 'User',
          entityId: updatedUser.id,
          reference: updatedUser.username ?? updatedUser.email,
        });
        return NextResponse.json({ ok: true, user: updatedUser });
      }

      // Company edit/delete 2-step security: Verify Admin Password first
      const adminUser = await prisma.user.findUnique({ where: { id: ctx.user.id } });
      if (!adminUser || !(await verifyPassword(body.adminPassword, adminUser.passwordHash))) {
        return NextResponse.json(
          { error: 'Invalid Administrator password.' },
          { status: 403 }
        );
      }

      const target = await prisma.company.findUnique({ where: { id: body.targetCompanyId } });
      if (!target) {
        return NextResponse.json({ error: 'Target company not found.' }, { status: 404 });
      }

      if (body.action === 'REQUEST_COMPANY_SECURITY_CODE') {
        const rawSix = String(Math.floor(100000 + Math.random() * 900000));
        await prisma.companySecurityApproval.create({
          data: {
            targetCompanyId: target.id,
            requestedByUserId: ctx.user.id,
            operation: body.operation,
            codeHash: sha256Hex(rawSix),
            expiresAt: new Date(Date.now() + 15 * 60_000),
          },
        });
        const secMsg = `Security Verification Code for ${body.operation} on "${target.tradingName || target.name}": ${rawSix} (valid for 15 minutes). Only enter this code if you authorized this change.`;
        await Promise.all([
          sendAppEmail({
            to: SUPPORT_CONTACT.email,
            subject: `Security Approval Code (${body.operation}) — ${target.name}`,
            text: secMsg,
            companyId: target.id,
            userId: ctx.user.id,
            action: `COMPANY_SECURITY_CODE_${body.operation}`,
          }),
          createNotification({
            companyId: ctx.company.id,
            category: 'SYSTEM_ERROR',
            severity: 'CRITICAL',
            title: `Security Code for ${body.operation} (${target.name})`,
            message: secMsg,
            entityType: 'CompanySecurityApproval',
            entityId: target.id,
          }),
        ]);
        return NextResponse.json({
          ok: true,
          sentTo: SUPPORT_CONTACT.email,
          devNotice: `Security approval code sent to ${SUPPORT_CONTACT.email} and logged in your Admin Security Notifications.`,
        });
      }

      // Verify 6-digit email approval code
      const expectedOp =
        body.action === 'ADMIN_DELETE_COMPANY_SECURED' ? 'DELETE_COMPANY' : 'EDIT_COMPANY';
      const approval = await prisma.companySecurityApproval.findFirst({
        where: {
          targetCompanyId: target.id,
          requestedByUserId: ctx.user.id,
          operation: expectedOp,
          codeHash: sha256Hex(body.approvalCode.trim()),
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (!approval) {
        return NextResponse.json(
          { error: 'Invalid or expired Admin email security approval code.' },
          { status: 403 }
        );
      }
      await prisma.companySecurityApproval.update({
        where: { id: approval.id },
        data: { usedAt: new Date() },
      });

      if (body.action === 'ADMIN_UPDATE_COMPANY_SECURED') {
        const updatedShop = await prisma.company.update({
          where: { id: target.id },
          data: {
            name: body.name?.trim() || undefined,
            tradingName: body.tradingName !== undefined ? body.tradingName : undefined,
            email: body.email !== undefined ? body.email : undefined,
            phone: body.phone !== undefined ? body.phone : undefined,
            city: body.city !== undefined ? body.city : undefined,
            address1: body.address1 !== undefined ? body.address1 : undefined,
            planCode: body.planCode ?? undefined,
            planBillingCycle: body.billingCycle ?? undefined,
          },
        });
        await recordAudit({
          companyId: target.id,
          userId: ctx.user.id,
          username: ctx.user.username,
          userName: ctx.user.name,
          module: 'COMPANY_MANAGEMENT',
          action: 'SECURED_ADMIN_UPDATE_COMPANY',
          entityType: 'Company',
          entityId: target.id,
          reference: updatedShop.name,
        });
        return NextResponse.json({ ok: true, shop: updatedShop });
      }

      // ADMIN_DELETE_COMPANY_SECURED
      if (target.id === ctx.company.id) {
        return NextResponse.json(
          { error: 'Switch into another company first before deleting this workspace.' },
          { status: 400 }
        );
      }
      await prisma.$transaction(async (tx) => {
        await tx.companySecurityApproval.deleteMany({ where: { targetCompanyId: target.id } });
        await tx.registeredDevice.deleteMany({ where: { companyId: target.id } });
        await tx.planPaymentRequest.deleteMany({ where: { companyId: target.id } });
        await tx.planLicenseKey.deleteMany({ where: { redeemedCompanyId: target.id } });
        await tx.company.delete({ where: { id: target.id } });
      });
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        module: 'COMPANY_MANAGEMENT',
        action: 'SECURED_ADMIN_DELETE_COMPANY',
        entityType: 'Company',
        entityId: target.id,
        reference: target.name,
      });
      return NextResponse.json({ ok: true, deletedCompanyId: target.id });
    }

    if (body.action === 'ADMIN_CONTROL_SHOP') {
      const ctx = await getAuthContext();
      if (!ctx) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
      if (!ctx.isPlatformAdmin) {
        return NextResponse.json(
          { error: 'Only the Platform Administrator can control other shops.' },
          { status: 403 }
        );
      }

      const target = await prisma.company.findUnique({ where: { id: body.targetCompanyId } });
      if (!target) {
        return NextResponse.json({ error: 'Target shop not found.' }, { status: 404 });
      }

      if (body.operation === 'SWITCH_INTO_SHOP') {
        await setSessionCookie(
          {
            userId: ctx.user.id,
            companyId: target.id,
            email: ctx.user.email,
            name: ctx.user.name,
            username: ctx.user.username,
          },
          { createSessionRecord: true }
        );
        return NextResponse.json({
          ok: true,
          switchedToCompanyId: target.id,
          shopName: target.tradingName || target.name,
        });
      }

      if (body.operation === 'SUSPEND' && target.id === ctx.company.id) {
        return NextResponse.json(
          { error: 'Switch to another shop before suspending the active workspace.' },
          { status: 400 }
        );
      }

      let updatedShop;
      if (body.operation === 'SUSPEND') {
        updatedShop = await prisma.company.update({
          where: { id: target.id },
          data: {
            isSuspended: true,
            suspendedReason: body.reason?.trim() || 'Suspended by Platform Administrator',
          },
        });
      } else if (body.operation === 'ACTIVATE') {
        updatedShop = await prisma.company.update({
          where: { id: target.id },
          data: { isSuspended: false, suspendedReason: null },
        });
      } else if (body.operation === 'EXTEND_TRIAL_30D') {
        updatedShop = await prisma.company.update({
          where: { id: target.id },
          data: {
            planCode: 'PREMIUM',
            planBillingCycle: 'MONTHLY',
            planActivatedByLicense: false,
            planTrialEndsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
          },
        });
      } else {
        // SET_PLAN
        const nextCode = body.planCode ?? 'PREMIUM';
        const nextCycle = body.billingCycle ?? 'MONTHLY';
        const durationDays = nextCycle === 'YEARLY' ? 365 : 30;
        updatedShop = await prisma.company.update({
          where: { id: target.id },
          data: {
            planCode: nextCode,
            planBillingCycle: nextCycle,
            planActivatedByLicense: nextCode !== 'FREE',
            planTrialEndsAt: null,
            planLicenseExpiresAt:
              nextCode === 'FREE' ? null : new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000),
          },
        });
      }

      await recordAudit({
        companyId: target.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'COMPANY_MANAGEMENT',
        action: `PLATFORM_ADMIN_${body.operation}`,
        entityType: 'Company',
        entityId: target.id,
        reference: target.tradingName || target.name,
        details: {
          planCode: updatedShop.planCode,
          isSuspended: updatedShop.isSuspended,
        },
      });

      return NextResponse.json({ ok: true, shop: updatedShop });
    }

    if (body.action === 'GENERATE_LICENSE_KEY' || body.action === 'REVOKE_LICENSE_KEY') {
      const ctx = await getAuthContext();
      if (!ctx) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
      if (!ctx.isPlatformAdmin) {
        return NextResponse.json(
          { error: 'Only the Platform Administrator (263 Smartbooks Admin · 263smartbooks@gmail.com) can generate or revoke 18-digit licence PINs.' },
          { status: 403 }
        );
      }

      if (body.action === 'REVOKE_LICENSE_KEY') {
        const key = await prisma.planLicenseKey.findUnique({ where: { id: body.licenseKeyId } });
        if (!key) {
          return NextResponse.json({ error: 'Licence key not found.' }, { status: 404 });
        }
        if (key.status !== 'AVAILABLE') {
          return NextResponse.json(
            { error: `Cannot revoke key because its status is ${key.status}.` },
            { status: 400 }
          );
        }
        const revoked = await prisma.planLicenseKey.update({
          where: { id: key.id },
          data: { status: 'REVOKED' },
        });
        return NextResponse.json({ ok: true, licenseKey: revoked });
      }

      // GENERATE_LICENSE_KEY (18 numeric digits guaranteed unique)
      let code = generate24DigitLicenseCode();
      for (let i = 0; i < 5; i += 1) {
        const clash = await prisma.planLicenseKey.findUnique({ where: { code } });
        if (!clash) break;
        code = generate24DigitLicenseCode();
      }

      const durationDays = body.billingCycle === 'YEARLY' ? 365 : 30;
      const createdKey = await prisma.$transaction(async (tx) => {
        const lic = await tx.planLicenseKey.create({
          data: {
            code,
            planCode: body.planCode,
            billingCycle: body.billingCycle,
            durationDays,
            issuedForLabel: body.issuedForLabel?.trim() || null,
            issuedByUserId: ctx.user.id,
            issuedByUsername: ctx.user.username || 'admin',
            status: 'AVAILABLE',
          },
        });

        if (body.popRequestId) {
          const popReq = await tx.planPaymentRequest.findUnique({
            where: { id: body.popRequestId },
          });
          if (popReq) {
            await tx.planPaymentRequest.update({
              where: { id: popReq.id },
              data: {
                status: 'APPROVED',
                generatedLicenseId: lic.id,
                reviewedByUsername: ctx.user.username || 'admin',
                reviewedAt: new Date(),
              },
            });
            await tx.notification.create({
              data: {
                companyId: popReq.companyId,
                category: 'SYSTEM_ERROR',
                severity: 'INFO',
                title: `18-Digit Licence PIN Ready (${body.planCode} ${body.billingCycle})`,
                message: `Your POP (${popReq.reference}) was approved. Enter 18-digit PIN ${format24DigitCode(code)} under Plans to activate.`,
              },
            });
          }
        }
        return lic;
      });

      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'COMPANY_MANAGEMENT',
        action: 'GENERATE_18_DIGIT_LICENSE',
        entityType: 'PlanLicenseKey',
        entityId: createdKey.id,
        reference: `${body.planCode} (${body.billingCycle}) -> ${createdKey.issuedForLabel || 'Open Issue'}`,
      });

      return NextResponse.json(
        {
          ok: true,
          licenseKey: {
            ...createdKey,
            formattedCode: format24DigitCode(createdKey.code),
          },
        },
        { status: 201 }
      );
    }

    const ctx = await requireModuleAuth('SYSTEM_SETTINGS', 'CONFIGURE');

    if (body.action === 'REDEEM_LICENSE_KEY' || (body.action === 'CHANGE_PLAN' && body.planCode !== 'FREE')) {
      const rawCode =
        body.action === 'REDEEM_LICENSE_KEY' ? body.licenseCode : (body.licenseCode ?? '');
      const normalized = normalize24DigitCode(rawCode);
      if (!isValid24DigitCode(normalized)) {
        return NextResponse.json(
          {
            error: `A valid 18-digit licence PIN is required for paid plans. Contact Admin on ${SUPPORT_CONTACT.helplineDisplay} with your Proof of Payment (POP) to receive your PIN.`,
          },
          { status: 403 }
        );
      }

      const key = await prisma.planLicenseKey.findUnique({ where: { code: normalized } });
      if (!key) {
        return NextResponse.json(
          { error: 'Invalid 18-digit licence PIN. Please check the digits or contact Admin (0717761048).' },
          { status: 404 }
        );
      }
      if (key.status !== 'AVAILABLE') {
        return NextResponse.json(
          { error: `This licence PIN is already ${key.status.toLowerCase()}.` },
          { status: 409 }
        );
      }

      const expectedCode =
        body.action === 'REDEEM_LICENSE_KEY' ? body.expectedPlanCode : body.planCode;
      if (expectedCode && key.planCode !== expectedCode) {
        return NextResponse.json(
          {
            error: `This licence PIN is issued for the ${key.planCode} plan (${key.billingCycle}), not ${expectedCode}.`,
          },
          { status: 400 }
        );
      }

      const targetPlan = PLAN_CATALOG[key.planCode as PlanCode] ?? PLAN_CATALOG.PREMIUM;
      const now = new Date();
      const currentCompany = await prisma.company.findUnique({
        where: { id: ctx.company.id },
        select: {
          planTrialEndsAt: true,
          planActivatedByLicense: true,
          planLicenseExpiresAt: true,
        },
      });
      // Complete remaining 30-day free trial days FIRST, then start paid days cleanly after trial ends
      const existingTrialEnd =
        !currentCompany?.planActivatedByLicense &&
        currentCompany?.planTrialEndsAt &&
        currentCompany.planTrialEndsAt > now
          ? currentCompany.planTrialEndsAt
          : null;
      const baseAnchor =
        existingTrialEnd && existingTrialEnd > now
          ? existingTrialEnd
          : currentCompany?.planLicenseExpiresAt && currentCompany.planLicenseExpiresAt > now
            ? currentCompany.planLicenseExpiresAt
            : now;
      const expiresAt = new Date(baseAnchor.getTime() + key.durationDays * 24 * 60 * 60 * 1000);

      const updated = await prisma.$transaction(async (tx) => {
        const claimed = await tx.planLicenseKey.updateMany({
          where: { id: key.id, status: 'AVAILABLE' },
          data: {
            status: 'REDEEMED',
            redeemedCompanyId: ctx.company.id,
            redeemedCompanyName: ctx.company.tradingName || ctx.company.name,
            redeemedByUserId: ctx.user.id,
            redeemedAt: now,
          },
        });
        if (claimed.count === 0) {
          throw new Error('LICENSE_ALREADY_REDEEMED');
        }
        return tx.company.update({
          where: { id: ctx.company.id },
          data: {
            planCode: targetPlan.code,
            planBillingCycle: key.billingCycle,
            planActivatedByLicense: true,
            planTrialEndsAt: existingTrialEnd,
            planLicenseExpiresAt: expiresAt,
            planLicenseCodeUsed: normalized,
          },
        });
      });

      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'COMPANY_MANAGEMENT',
        action: 'ACTIVATE_18_DIGIT_LICENSE',
        entityType: 'Company',
        entityId: ctx.company.id,
        reference: `${targetPlan.name} (${key.billingCycle})`,
        details: {
          planCode: targetPlan.code,
          billingCycle: key.billingCycle,
          licenseKeyId: key.id,
          expiresAt: expiresAt.toISOString(),
        },
      });

      return NextResponse.json({
        ok: true,
        plan: targetPlan,
        billingCycle: updated.planBillingCycle,
        activatedByLicense: true,
        licenseExpiresAt: expiresAt.toISOString(),
      });
    }

    if (body.action === 'CHANGE_PLAN') {
      // Only FREE reaches here without a 24-digit license code
      const targetPlan = PLAN_CATALOG.FREE;
      const updated = await prisma.company.update({
        where: { id: ctx.company.id },
        data: {
          planCode: targetPlan.code,
          planBillingCycle: body.billingCycle,
          planActivatedByLicense: false,
          planTrialEndsAt: null,
          planLicenseExpiresAt: null,
        },
      });

      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'COMPANY_MANAGEMENT',
        action: 'CHANGE_SUBSCRIPTION_PLAN',
        entityType: 'Company',
        entityId: ctx.company.id,
        reference: `${targetPlan.name} (${body.billingCycle})`,
      });

      return NextResponse.json({
        ok: true,
        plan: targetPlan,
        billingCycle: updated.planBillingCycle,
      });
    }

    // UPDATE_SHOP_OPTIONS
    const nextJoinCode = body.regenerateJoinCode
      ? makeJoinCode(ctx.company.tradingName || ctx.company.name)
      : undefined;

    const updated = await prisma.company.update({
      where: { id: ctx.company.id },
      data: {
        defaultReorderLevel: body.defaultReorderLevel ?? undefined,
        moneyPlanJson: body.moneyPlanJson ? (body.moneyPlanJson as object) : undefined,
        taxClearanceJson: body.taxClearanceJson ? (body.taxClearanceJson as object) : undefined,
        zimraConfigJson: body.zimraConfigJson ? (body.zimraConfigJson as object) : undefined,
        zimraIntegrationMode: body.zimraIntegrationMode ?? undefined,
        shopJoinCode: nextJoinCode,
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
      action: 'UPDATE_SHOP_SETTINGS',
      entityType: 'Company',
      entityId: ctx.company.id,
      reference: updated.name,
    });

    return NextResponse.json({ company: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
