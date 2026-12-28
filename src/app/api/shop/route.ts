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
import { getPlanDefinition, PLAN_CATALOG, SUPPORT_CONTACT, type BillingCycle, type PlanCode } from '@/lib/plans';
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

    const plan = getPlanDefinition(company.planCode);
    const trialEndsAt = company.planTrialEndsAt;
    const trialDaysLeft =
      trialEndsAt && trialEndsAt > new Date()
        ? Math.ceil((trialEndsAt.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
        : 0;

    return NextResponse.json({
      company: {
        ...company,
        shopJoinCode,
      },
      plan,
      billingCycle: (company.planBillingCycle || 'MONTHLY') as BillingCycle,
      trialDaysLeft,
      trialEndsAt: trialEndsAt?.toISOString() ?? null,
      usage: {
        productsCount,
        usersCount,
        shopsCount,
        salesThisMonth: openSalesMonth,
        quotesThisMonth: openQuotesMonth,
      },
      catalog: Object.values(PLAN_CATALOG),
      support: SUPPORT_CONTACT,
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

    // CHANGE_PLAN or UPDATE_SHOP_OPTIONS
    const ctx = await requireModuleAuth('SYSTEM_SETTINGS', 'CONFIGURE');

    if (body.action === 'CHANGE_PLAN') {
      const targetPlan = PLAN_CATALOG[body.planCode as PlanCode];
      const updated = await prisma.company.update({
        where: { id: ctx.company.id },
        data: {
          planCode: targetPlan.code,
          planBillingCycle: body.billingCycle,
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
        details: {
          planCode: targetPlan.code,
          billingCycle: body.billingCycle,
          priceUsd:
            body.billingCycle === 'YEARLY' ? targetPlan.yearlyPriceUsd : targetPlan.monthlyPriceUsd,
        },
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
