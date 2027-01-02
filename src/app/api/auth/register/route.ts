import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AccountType, SystemAccountRole, UserRole } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { hashPassword } from '@/lib/auth';
import { validateStrongPassword } from '@/lib/security';
import { getDefaultModuleMatrixForRole, getDefaultPermissionsForRole } from '@/lib/permissions';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';
import { FIRST_TIME_TRIAL_DAYS, getPlanDefinition, SUPPORT_CONTACT } from '@/lib/plans';
import { encryptPayload } from '@/lib/crypto';
import { sendAppEmail } from '@/lib/mailer';
import {
  issueAndSendVerificationEmail,
  lenientEmailSchema,
  resolvePublicOrigin,
} from '@/lib/email-verification';
import { defaultPrefixForCompanyDoc } from '@/lib/sequence';
import { seedStarterSampleProduct } from '@/lib/accounting/seed-company';
import {
  formatCompanyTermsSnapshot,
  seedDefaultTermsForCompany,
  SYSTEM_DEFAULT_COMPANY_TERMS,
} from '@/lib/services/terms-service';

const registerSchema = z
  .object({
    companyName: z.string().max(120).optional().nullable(),
    joinCode: z.string().max(32).optional().nullable(),
    tradingName: z.string().max(120).optional().nullable(),
    companyPhone: z.string().max(40).optional().nullable(),
    companyCity: z.string().max(60).optional().nullable(),
    companyAddress: z.string().max(200).optional().nullable(),
    companyTaxNumber: z.string().max(40).optional().nullable(),
    companyVatNumber: z.string().max(40).optional().nullable(),
    fullName: z.string().max(120).optional().nullable(),
    username: z
      .string()
      .max(40)
      .regex(/^[a-zA-Z0-9._-]*$/, 'Username may contain letters, numbers, dots, underscores, or hyphens.')
      .optional()
      .nullable(),
    email: lenientEmailSchema,
    password: z.string().min(8).max(128),
    baseCurrencyCode: z.enum(['USD', 'ZIG', 'ZAR', 'GBP', 'EUR']).default('USD'),
    startingPlan: z
      .enum(['TRIAL_30D', 'TRIAL_PREMIUM_30D', 'FREE', 'BASIC', 'BUSINESS', 'PREMIUM'])
      .default('TRIAL_30D'),
  })
  .refine(
    (d) => Boolean(d.joinCode?.trim()) || Boolean(d.companyName && d.companyName.trim().length >= 2),
    { message: 'Enter your Business / Shop Name (at least 2 characters) or a Shop Join Code.' }
  );

function deriveUserFields(email: string, fullNameInput?: string | null, usernameInput?: string | null) {
  const local = email.split('@')[0]?.trim() || 'owner';
  const words = local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
  const fullName = fullNameInput?.trim() || words.join(' ') || 'Shop Owner';
  const rawUser = usernameInput?.trim() || local.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 30);
  const username = (rawUser.length >= 3 ? rawUser : `user_${Date.now().toString(36)}`).toLowerCase();
  return { fullName, username };
}

function slugifyCompany(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${base || 'company'}-${Math.random().toString(36).slice(2, 7)}`;
}

export async function POST(req: NextRequest) {
  try {
    const body = registerSchema.parse(await req.json());
    const pwdCheck = validateStrongPassword(body.password);
    if (!pwdCheck.valid) {
      return NextResponse.json(
        { error: `Weak password: ${pwdCheck.errors.join(', ')}` },
        { status: 400 }
      );
    }
    const email = body.email.toLowerCase().trim();
    const derived = deriveUserFields(email, body.fullName, body.username);
    let username = derived.username;
    const explicitUsername = Boolean(body.username && body.username.trim().length >= 3);

    const [existingEmail, existingUsername] = await Promise.all([
      prisma.user.findUnique({ where: { email } }),
      prisma.user.findUnique({ where: { username } }),
    ]);

    if (existingEmail) {
      return NextResponse.json({ error: 'An account with this email already exists. Try Sign in instead.' }, { status: 409 });
    }
    if (existingUsername) {
      if (explicitUsername) {
        return NextResponse.json({ error: 'This username is already taken.' }, { status: 409 });
      }
      username = `${username.slice(0, 24)}_${Math.random().toString(36).slice(2, 6)}`;
    }

    const passwordHash = await hashPassword(body.password);
    const credentialVaultEncrypted = encryptPayload(body.password);

    // Optional path: Joining someone else's shop with a code during sign-up
    const joinCode = body.joinCode?.trim().toUpperCase();
    if (joinCode) {
      const targetShop = await prisma.company.findFirst({ where: { shopJoinCode: joinCode } });
      if (!targetShop) {
        return NextResponse.json(
          { error: `No shop found with code "${joinCode}". Check the code with your shop owner.` },
          { status: 404 }
        );
      }
      const plan = getPlanDefinition(targetShop.planCode);
      const memberCount = await prisma.companyUser.count({ where: { companyId: targetShop.id } });
      if (plan.limits.people !== null && memberCount >= plan.limits.people) {
        return NextResponse.json(
          {
            error: `This shop's ${plan.name} plan allows up to ${plan.limits.people} team member(s). Ask the shop owner to upgrade first.`,
          },
          { status: 403 }
        );
      }

      const joinedUser = await prisma.$transaction(async (tx) => {
        const u = await tx.user.create({
          data: {
            username,
            email,
            name: derived.fullName,
            passwordHash,
            credentialVaultEncrypted,
            salesCode: username.slice(0, 6).toUpperCase(),
          },
        });
        await tx.companyUser.create({
          data: {
            companyId: targetShop.id,
            userId: u.id,
            role: UserRole.SALESPERSON,
            permissions: getDefaultPermissionsForRole(UserRole.SALESPERSON) as object,
            moduleMatrixJson: getDefaultModuleMatrixForRole(UserRole.SALESPERSON) as object,
            branchAccessMode: 'ALL',
            maxDiscountPct: 10,
            isDefault: true,
          },
        });
        return u;
      });

      const origin = resolvePublicOrigin(req);
      const joinVerification = await issueAndSendVerificationEmail({
        userId: joinedUser.id,
        companyId: targetShop.id,
        companyName: targetShop.tradingName || targetShop.name,
        email: joinedUser.email,
        userName: joinedUser.name,
        origin,
        joinCode: targetShop.shopJoinCode,
      });

      return NextResponse.json(
        {
          user: {
            id: joinedUser.id,
            username: joinedUser.username,
            email: joinedUser.email,
            name: joinedUser.name,
          },
          companyId: targetShop.id,
          companyName: targetShop.tradingName || targetShop.name,
          role: UserRole.SALESPERSON,
          requiresEmailVerification: true,
          confirmationEmailSentTo: joinedUser.email,
          emailVerification: {
            dispatched: joinVerification.dispatched,
            provider: joinVerification.provider,
            error: joinVerification.error,
            expiresAt: joinVerification.expiresAt,
          },
        },
        { status: 201 }
      );
    }

    const baseCurr = body.baseCurrencyCode;
    const compName = (body.companyName || '').trim();
    const joinPrefix = compName.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4) || 'SHOP';
    const generatedShopCode = `${joinPrefix}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

    const result = await prisma.$transaction(async (tx) => {
      const currentYr = new Date().getFullYear();
      const dbClean = compName.replace(/[^a-zA-Z0-9]/g, '') || 'Company';
      const groupKey = `${dbClean.toLowerCase()}-${Math.random().toString(36).slice(2, 7)}`;
      const company = await tx.company.create({
        data: {
          name: compName,
          slug: slugifyCompany(compName),
          companyGroupKey: groupKey,
          databaseName: `${dbClean}${currentYr}`,
          fiscalYear: currentYr,
          isCurrentFiscalYear: true,
          shopJoinCode: generatedShopCode,
          tradingName: body.tradingName?.trim() || compName,
          phone: body.companyPhone?.trim() || null,
          city: body.companyCity?.trim() || 'Harare',
          address1: body.companyAddress?.trim() || null,
          taxNumber: body.companyTaxNumber?.trim() || null,
          vatNumber: body.companyVatNumber?.trim() || null,
          email,
          baseCurrencyCode: baseCurr,
          vatEnabled: true,
          defaultTaxRate: 15.0,
          planCode:
            body.startingPlan === 'TRIAL_30D' || body.startingPlan === 'TRIAL_PREMIUM_30D'
              ? 'PREMIUM'
              : body.startingPlan === 'FREE'
                ? 'FREE'
                : 'PREMIUM',
          planBillingCycle: 'MONTHLY',
          planTrialEndsAt:
            body.startingPlan === 'FREE'
              ? null
              : new Date(Date.now() + FIRST_TIME_TRIAL_DAYS * 24 * 60 * 60 * 1000),
          planActivatedByLicense: false,
          invoiceTemplateJson: {
            accentColor: '#1E40AF',
            secondaryColor: '#DBEAFE',
            headerStyle: 'SMARTBOOKS_BLUE_A4',
            documentBrandTitle: compName,
            showBankDetails: false,
            footerNote: formatCompanyTermsSnapshot(SYSTEM_DEFAULT_COMPANY_TERMS),
          },
        },
      });

      await seedDefaultTermsForCompany(tx, company.id);

      const branch = await tx.branch.create({
        data: {
          companyId: company.id,
          code: 'HQ',
          name: 'Head Office',
          isDefault: true,
        },
      });

      const warehouse = await tx.warehouse.create({
        data: {
          companyId: company.id,
          branchId: branch.id,
          code: 'MAIN',
          name: 'Main Warehouse',
          isDefault: true,
        },
      });

      const currencySeeds = [
        { code: 'USD', name: 'US Dollar', symbol: '$', rate: 1 },
        { code: 'ZIG', name: 'Zimbabwe Gold (ZiG)', symbol: 'ZiG ', rate: 28.1 },
        { code: 'ZAR', name: 'South African Rand', symbol: 'R', rate: 18.2 },
        { code: 'GBP', name: 'British Pound', symbol: '£', rate: 0.79 },
        { code: 'EUR', name: 'Euro', symbol: '€', rate: 0.92 },
      ];

      for (const cur of currencySeeds) {
        await tx.currency.create({
          data: {
            companyId: company.id,
            code: cur.code,
            name: cur.name,
            symbol: cur.symbol,
            isBase: cur.code === baseCurr,
          },
        });
        await tx.exchangeRate.create({
          data: {
            companyId: company.id,
            currencyCode: cur.code,
            unitsPerBase: cur.code === baseCurr ? 1 : cur.rate,
            rateToBase: cur.code === baseCurr ? 1 : Number((1 / cur.rate).toFixed(8)),
            effectiveDate: new Date('2026-01-01T00:00:00Z'),
            source: 'SYSTEM',
          },
        });
      }

      await tx.taxCode.createMany({
        data: [
          {
            companyId: company.id,
            code: 'VAT15',
            name: 'Standard VAT (15%)',
            rate: 15.0,
            vatType: 'STANDARD',
            isDefault: true,
          },
          {
            companyId: company.id,
            code: 'ZERO',
            name: 'Zero-Rated (0%)',
            rate: 0.0,
            vatType: 'ZERO_RATED',
          },
        ],
      });

      const coaSeed: { code: string; name: string; type: AccountType; role: SystemAccountRole; isControl?: boolean }[] = [
        { code: '1000', name: 'Cash on Hand', type: 'ASSET', role: 'CASH_ON_HAND' },
        { code: '1010', name: 'Operating Bank Account', type: 'ASSET', role: 'BANK_DEFAULT' },
        { code: '1030', name: 'Mobile Money Clearing (EcoCash/OneMoney/InnBucks)', type: 'ASSET', role: 'MOBILE_MONEY_CLEARING' },
        { code: '1100', name: 'Debtors Control (AR)', type: 'ASSET', role: 'DEBTORS_CONTROL', isControl: true },
        { code: '1200', name: 'Inventory Asset', type: 'ASSET', role: 'INVENTORY_ASSET', isControl: true },
        { code: '1510', name: 'Accumulated Depreciation', type: 'ASSET', role: 'ACCUM_DEPRECIATION', isControl: true },
        { code: '2000', name: 'Creditors Control (AP)', type: 'LIABILITY', role: 'CREDITORS_CONTROL', isControl: true },
        { code: '2050', name: 'GRN Accrual Suspense', type: 'LIABILITY', role: 'GRN_ACCRUAL', isControl: true },
        { code: '2100', name: 'VAT Output Payable', type: 'LIABILITY', role: 'VAT_OUTPUT', isControl: true },
        { code: '2110', name: 'VAT Input Claimable', type: 'ASSET', role: 'VAT_INPUT', isControl: true },
        { code: '2200', name: 'PAYE Payable', type: 'LIABILITY', role: 'PAYE_PAYABLE', isControl: true },
        { code: '2210', name: 'NSSA Payable', type: 'LIABILITY', role: 'NSSA_PAYABLE', isControl: true },
        { code: '2220', name: 'Net Salaries Payable', type: 'LIABILITY', role: 'NET_PAY_PAYABLE', isControl: true },
        { code: '3000', name: 'Owner Capital & Retained Earnings', type: 'EQUITY', role: 'RETAINED_EARNINGS' },
        { code: '4000', name: 'Sales Revenue', type: 'INCOME', role: 'SALES_REVENUE' },
        { code: '5000', name: 'Cost of Goods Sold', type: 'COGS', role: 'COGS' },
        { code: '5100', name: 'Inventory Adjustments & Shrinkage', type: 'COGS', role: 'INVENTORY_ADJUSTMENT' },
        { code: '6000', name: 'Operating Expenses', type: 'EXPENSE', role: 'NONE' },
        { code: '6100', name: 'Salaries & Wages Expense', type: 'EXPENSE', role: 'SALARIES_EXPENSE' },
        { code: '6300', name: 'Depreciation Expense', type: 'EXPENSE', role: 'DEPRECIATION_EXPENSE' },
        { code: '7100', name: 'Foreign Exchange Gain / Loss', type: 'EXPENSE', role: 'FX_GAIN_LOSS' },
      ];

      let bankGlId = '';
      for (const acc of coaSeed) {
        const createdAcc = await tx.account.create({
          data: {
            companyId: company.id,
            code: acc.code,
            name: acc.name,
            type: acc.type,
            systemRole: acc.role,
            currencyCode: baseCurr,
            isControlAccount: acc.isControl ?? false,
          },
        });
        if (acc.code === '1010') bankGlId = createdAcc.id;
      }

      await tx.bankAccount.create({
        data: {
          companyId: company.id,
          accountId: bankGlId,
          bankName: 'Primary Operating Bank',
          accountName: `${compName} Current`,
          accountNumber: '000100001',
          currencyCode: baseCurr,
          isDefault: true,
        },
      });

      await tx.fiscalPeriod.create({
        data: {
          companyId: company.id,
          name: `FY ${currentYr}`,
          fiscalYear: currentYr,
          periodNumber: 1,
          startDate: new Date(`${currentYr}-01-01T00:00:00Z`),
          endDate: new Date(`${currentYr}-12-31T23:59:59Z`),
          status: 'OPEN',
        },
      });

      const docSeqs = [
        ['QUOTATION', defaultPrefixForCompanyDoc(compName, 'QUOTATION')],
        ['SALES_ORDER', 'SO'],
        ['TAX_INVOICE', defaultPrefixForCompanyDoc(compName, 'TAX_INVOICE')],
        ['CREDIT_NOTE', defaultPrefixForCompanyDoc(compName, 'CREDIT_NOTE')],
        ['DELIVERY_NOTE', 'DN'],
        ['CUSTOMER_RECEIPT', 'REC'],
        ['PURCHASE_ORDER', 'PO'],
        ['GOODS_RECEIVED_NOTE', 'GRN'],
        ['SUPPLIER_INVOICE', 'PINV'],
        ['SUPPLIER_PAYMENT', 'PAY'],
        ['POS_RECEIPT', 'POS'],
        ['POS_SHIFT', 'SHF'],
        ['EXPENSE', 'EXP'],
        ['JOURNAL', 'JNL'],
      ];
      await tx.documentSequence.createMany({
        data: docSeqs.map(([docType, prefix]) => ({
          companyId: company.id,
          docType,
          prefix,
          nextNumber: 1,
          padding: 5,
        })),
      });

      await tx.customer.create({
        data: {
          companyId: company.id,
          code: 'CASH',
          name: 'Cash Customer (Walk-In)',
          currencyCode: baseCurr,
          paymentTermsDays: 0,
        },
      });

      await seedStarterSampleProduct(tx, company.id, {
        companyName: compName,
        warehouseId: warehouse.id,
      });

      const user = await tx.user.create({
        data: {
          username,
          email,
          name: derived.fullName,
          passwordHash,
          credentialVaultEncrypted,
          salesCode: username.slice(0, 6).toUpperCase(),
        },
      });

      await tx.companyUser.create({
        data: {
          companyId: company.id,
          userId: user.id,
          role: UserRole.BUSINESS_OWNER,
          permissions: getDefaultPermissionsForRole(UserRole.BUSINESS_OWNER) as object,
          moduleMatrixJson: getDefaultModuleMatrixForRole(UserRole.BUSINESS_OWNER) as object,
          isDefault: true,
        },
      });

      return { company, user };
    });

    await recordAudit({
      companyId: result.company.id,
      userId: result.user.id,
      userName: result.user.name,
      action: 'REGISTER_ACCOUNT',
      entityType: 'User',
      entityId: result.user.id,
      reference: result.user.username ?? result.user.email,
      details: {
        companyName: result.company.name,
        role: 'BUSINESS_OWNER',
        selectedStartingPlan: body.startingPlan,
      },
    });

    // Send verification email with link + 6-digit code to customer & alert Admin
    const selectedPlanNote =
      body.startingPlan === 'FREE'
        ? 'Free Plan'
        : body.startingPlan === 'TRIAL_30D'
          ? '30-Day Free Premium Trial'
          : `30-Day Free Premium Trial (requested ${body.startingPlan} plan after trial / via 18-digit PIN)`;
    const origin = resolvePublicOrigin(req);
    const docPrefixes = `${defaultPrefixForCompanyDoc(compName, 'QUOTATION')} / ${defaultPrefixForCompanyDoc(compName, 'TAX_INVOICE')} / ${defaultPrefixForCompanyDoc(compName, 'CREDIT_NOTE')}`;

    const [verificationDelivery] = await Promise.all([
      issueAndSendVerificationEmail({
        userId: result.user.id,
        companyId: result.company.id,
        companyName: result.company.tradingName || result.company.name,
        email: result.user.email,
        userName: result.user.name,
        origin,
        joinCode: generatedShopCode,
        docPrefixes,
        planNote: selectedPlanNote,
      }),
      sendAppEmail({
        to: SUPPORT_CONTACT.email,
        subject: `New Shop Registered: ${result.company.name} (${result.user.email})`,
        text: `New shop "${result.company.name}" registered by ${result.user.name} (${result.user.email}). Selected option: ${selectedPlanNote}.`,
        companyId: result.company.id,
        action: 'ADMIN_ALERT_NEW_COMPANY',
      }),
    ]);

    return NextResponse.json(
      {
        user: {
          id: result.user.id,
          username: result.user.username,
          email: result.user.email,
          name: result.user.name,
        },
        companyId: result.company.id,
        companyName: result.company.name,
        role: UserRole.BUSINESS_OWNER,
        requiresEmailVerification: true,
        confirmationEmailSentTo: result.user.email,
        emailVerification: {
          dispatched: verificationDelivery.dispatched,
          provider: verificationDelivery.provider,
          error: verificationDelivery.error,
          expiresAt: verificationDelivery.expiresAt,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
