import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import {
  getAuthContext,
  requireModuleAuth,
  setSessionCookie,
} from '@/lib/auth';
import { provisionCompanyDefaults } from '@/lib/accounting/seed-company';
import { recordAudit } from '@/lib/audit';
import { createNotification } from '@/lib/security';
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

export async function GET() {
  try {
    const ctx = await getAuthContext();
    if (!ctx) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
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

    const [licenseKeys, popRequests, platformShops] = await Promise.all([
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
                      username: true,
                      lastLoginAt: true,
                    },
                  },
                },
                orderBy: { createdAt: 'asc' },
                take: 3,
              },
            },
            orderBy: { createdAt: 'desc' },
            take: 100,
          })
        : Promise.resolve([]),
    ]);

    return NextResponse.json({
      company: {
        ...company,
        planCode: currentCompanyPlanCode,
        shopJoinCode,
      },
      isPlatformAdmin: ctx.isPlatformAdmin,
      plan: effective.plan,
      billingCycle: effective.billingCycle,
      isOnTrial: effective.isOnTrial,
      trialDaysLeft: effective.trialDaysLeft,
      trialEndsAt: effective.trialEndsAt,
      activatedByLicense: effective.activatedByLicense,
      licenseExpiresAt: effective.licenseExpiresAt,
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
        return {
          id: sh.id,
          name: sh.name,
          tradingName: sh.tradingName,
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
          ownerName: ownerMembership?.user.name ?? sh.name,
          ownerEmail: ownerMembership?.user.email ?? sh.email,
          lastLoginAt: ownerMembership?.user.lastLoginAt?.toISOString() ?? null,
          productsCount: sh._count.products,
          usersCount: sh._count.companyUsers,
          salesCount: sh._count.salesDocuments + sh._count.posSales,
          createdAt: sh.createdAt.toISOString(),
        };
      }),
    });
  } catch (err) {
    return handleApiError(err);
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
    action: z.literal('REDEEM_LICENSE_KEY'),
    licenseCode: z.string().min(20).max(40),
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
          }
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
        message: `Ref: ${body.reference.trim()} ($${amountUsd.toFixed(2)} via ${body.paymentMethod}). Contact Admin on ${SUPPORT_CONTACT.helplineDisplay} to receive your 24-digit licence code.`,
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
          { error: 'Only the Platform Administrator (Percival Kufamusarira) can generate or revoke 24-digit licence keys.' },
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

      // GENERATE_LICENSE_KEY (24 numeric digits guaranteed unique)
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
                title: `24-Digit Licence Ready (${body.planCode} ${body.billingCycle})`,
                message: `Your POP (${popReq.reference}) was approved. Enter 24-digit code ${format24DigitCode(code)} under Plans to activate.`,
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
        action: 'GENERATE_24_DIGIT_LICENSE',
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
            error: `A valid 24-digit licence code is required for paid plans. Contact Admin on ${SUPPORT_CONTACT.helplineDisplay} with your Proof of Payment (POP) to receive your code.`,
          },
          { status: 403 }
        );
      }

      const key = await prisma.planLicenseKey.findUnique({ where: { code: normalized } });
      if (!key) {
        return NextResponse.json(
          { error: 'Invalid 24-digit licence code. Please check the digits or contact Admin (0717761048).' },
          { status: 404 }
        );
      }
      if (key.status !== 'AVAILABLE') {
        return NextResponse.json(
          { error: `This 24-digit licence code is already ${key.status.toLowerCase()}.` },
          { status: 409 }
        );
      }

      const expectedCode =
        body.action === 'REDEEM_LICENSE_KEY' ? body.expectedPlanCode : body.planCode;
      if (expectedCode && key.planCode !== expectedCode) {
        return NextResponse.json(
          {
            error: `This 24-digit licence code is issued for the ${key.planCode} plan (${key.billingCycle}), not ${expectedCode}.`,
          },
          { status: 400 }
        );
      }

      const targetPlan = PLAN_CATALOG[key.planCode as PlanCode] ?? PLAN_CATALOG.PREMIUM;
      const now = new Date();
      const expiresAt = new Date(now.getTime() + key.durationDays * 24 * 60 * 60 * 1000);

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
            planTrialEndsAt: null,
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
        action: 'ACTIVATE_24_DIGIT_LICENSE',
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
