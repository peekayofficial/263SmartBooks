import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { hasModulePermission, requireModuleAuth, setSessionCookie } from '@/lib/auth';
import { getAccountBalances, postJournalEntry } from '@/lib/accounting/ledger';
import { receiveStock } from '@/lib/accounting/inventory';
import { seedDefaultTermsForCompany } from '@/lib/services/terms-service';
import { recordAudit } from '@/lib/audit';
import { round2, toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('COMPANY_MANAGEMENT', 'VIEW', {
      allowReadOnlyLookup: true,
    });

    let groupKey = ctx.company.companyGroupKey;
    if (!groupKey) {
      const cleanName = ctx.company.name.replace(/[^a-zA-Z0-9]/g, '') || 'Company';
      groupKey = `${cleanName.toLowerCase()}-${ctx.company.id.slice(-6)}`;
      await prisma.company.update({
        where: { id: ctx.company.id },
        data: {
          companyGroupKey: groupKey,
          databaseName: ctx.company.databaseName || `${cleanName}${ctx.company.fiscalYear}`,
        },
      });
    }

    const years = await prisma.company.findMany({
      where: {
        OR: [
          { companyGroupKey: groupKey },
          { id: ctx.company.id },
          {
            companyUsers: { some: { userId: ctx.user.id } },
            name: ctx.company.name,
          },
        ],
      },
      include: {
        _count: {
          select: {
            salesDocuments: true,
            posSales: true,
            journalEntries: true,
            customers: true,
            products: true,
          },
        },
      },
      orderBy: [{ isCurrentFiscalYear: 'desc' }, { fiscalYear: 'desc' }],
    });

    return NextResponse.json({
      activeCompanyId: ctx.company.id,
      companyGroupKey: groupKey,
      years: years.map((c) => ({
        id: c.id,
        name: c.name,
        databaseName:
          c.databaseName || `${c.name.replace(/[^a-zA-Z0-9]/g, '')}${c.fiscalYear}`,
        fiscalYear: c.fiscalYear,
        isCurrentFiscalYear: c.isCurrentFiscalYear,
        previousYearCompanyId: c.previousYearCompanyId,
        baseCurrencyCode: c.baseCurrencyCode,
        createdAt: c.createdAt,
        counts: c._count,
        isActive: c.id === ctx.company.id,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const fyActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('CREATE_YEAR'),
    fiscalYear: z.number().int().min(2020).max(2099),
    databaseName: z.string().min(3).max(60).optional(),
    setAsCurrent: z.boolean().default(true),
    transferOpeningBalances: z.boolean().default(true),
    transferStockOnHand: z.boolean().default(true),
    transferCustomerSupplierBalances: z.boolean().default(true),
    resetDocumentNumbers: z.boolean().default(true),
  }),
  z.object({
    action: z.literal('SWITCH_YEAR'),
    targetCompanyId: z.string(),
  }),
  z.object({
    action: z.literal('SET_CURRENT_YEAR'),
    targetCompanyId: z.string(),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('COMPANY_MANAGEMENT', 'VIEW', {
      allowReadOnlyLookup: true,
    });
    const body = fyActionSchema.parse(await req.json());

    if (body.action === 'SWITCH_YEAR') {
      const membership = await prisma.companyUser.findUnique({
        where: { companyId_userId: { companyId: body.targetCompanyId, userId: ctx.user.id } },
        include: { company: true },
      });
      if (!membership) {
        return NextResponse.json(
          { error: 'You do not have access to the selected financial-year database.' },
          { status: 403 }
        );
      }
      await setSessionCookie(
        {
          userId: ctx.user.id,
          companyId: membership.companyId,
          email: ctx.user.email,
          name: ctx.user.name,
          username: ctx.user.username,
        },
        { createSessionRecord: true }
      );
      await recordAudit({
        companyId: membership.companyId,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'COMPANY_MANAGEMENT',
        action: 'SWITCH_FISCAL_YEAR',
        entityType: 'Company',
        entityId: membership.companyId,
        reference: membership.company.databaseName ?? membership.company.name,
      });
      return NextResponse.json({
        ok: true,
        companyId: membership.companyId,
        databaseName: membership.company.databaseName,
        fiscalYear: membership.company.fiscalYear,
      });
    }

    const canConfigure =
      ctx.role === 'SYSTEM_ADMIN' ||
      ctx.role === 'BUSINESS_OWNER' ||
      ctx.permissions.canManageSettings ||
      hasModulePermission(ctx, 'COMPANY_MANAGEMENT', 'CONFIGURE');
    if (!canConfigure) {
      return NextResponse.json(
        { error: 'Only Administrators / Company Owners can create or set active financial years.' },
        { status: 403 }
      );
    }

    if (body.action === 'SET_CURRENT_YEAR') {
      const target = await prisma.company.findUnique({ where: { id: body.targetCompanyId } });
      if (!target) {
        return NextResponse.json({ error: 'Financial year database not found.' }, { status: 404 });
      }
      const groupKey = target.companyGroupKey ?? ctx.company.companyGroupKey ?? ctx.company.id;
      await prisma.$transaction([
        prisma.company.updateMany({
          where: { OR: [{ companyGroupKey: groupKey }, { id: ctx.company.id }] },
          data: { isCurrentFiscalYear: false },
        }),
        prisma.company.update({
          where: { id: target.id },
          data: { isCurrentFiscalYear: true },
        }),
      ]);
      await recordAudit({
        companyId: target.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'COMPANY_MANAGEMENT',
        action: 'SET_CURRENT_FISCAL_YEAR',
        entityType: 'Company',
        entityId: target.id,
        reference: target.databaseName ?? `FY${target.fiscalYear}`,
      });
      return NextResponse.json({ ok: true, currentCompanyId: target.id });
    }

    // CREATE_YEAR — Create new annual accounting database preserving previous year 100%
    const sourceCompany = await prisma.company.findUniqueOrThrow({ where: { id: ctx.company.id } });
    const baseClean = sourceCompany.name.replace(/[^a-zA-Z0-9]/g, '') || 'Company';
    const groupKey = sourceCompany.companyGroupKey || `${baseClean.toLowerCase()}-${sourceCompany.id.slice(-6)}`;
    const dbName = (body.databaseName?.trim() || `${baseClean}${body.fiscalYear}`).replace(/[^a-zA-Z0-9_-]/g, '');

    if (!sourceCompany.companyGroupKey) {
      await prisma.company.update({
        where: { id: sourceCompany.id },
        data: {
          companyGroupKey: groupKey,
          databaseName: sourceCompany.databaseName || `${baseClean}${sourceCompany.fiscalYear}`,
        },
      });
    }

    const existingSameYear = await prisma.company.findFirst({
      where: { companyGroupKey: groupKey, fiscalYear: body.fiscalYear },
    });
    if (existingSameYear) {
      return NextResponse.json(
        { error: `A database for Financial Year ${body.fiscalYear} (${existingSameYear.databaseName}) already exists.` },
        { status: 409 }
      );
    }

    // Read master records & closing balances from source financial year (read-only; never modifies old year)
    const [
      branches,
      warehouses,
      currencies,
      exchangeRates,
      taxCodes,
      accounts,
      categories,
      products,
      stockLevels,
      customers,
      suppliers,
      employees,
      bankAccounts,
      companyUsers,
      approvalRules,
      sequences,
      notifSetting,
      registeredDevices,
      sourceBalances,
    ] = await Promise.all([
      prisma.branch.findMany({ where: { companyId: sourceCompany.id } }),
      prisma.warehouse.findMany({ where: { companyId: sourceCompany.id } }),
      prisma.currency.findMany({ where: { companyId: sourceCompany.id } }),
      prisma.exchangeRate.findMany({ where: { companyId: sourceCompany.id }, orderBy: { effectiveDate: 'desc' } }),
      prisma.taxCode.findMany({ where: { companyId: sourceCompany.id } }),
      prisma.account.findMany({ where: { companyId: sourceCompany.id } }),
      prisma.category.findMany({ where: { companyId: sourceCompany.id } }),
      prisma.product.findMany({ where: { companyId: sourceCompany.id } }),
      prisma.stockLevel.findMany({ where: { companyId: sourceCompany.id } }),
      prisma.customer.findMany({ where: { companyId: sourceCompany.id } }),
      prisma.supplier.findMany({ where: { companyId: sourceCompany.id } }),
      prisma.employee.findMany({ where: { companyId: sourceCompany.id } }),
      prisma.bankAccount.findMany({ where: { companyId: sourceCompany.id } }),
      prisma.companyUser.findMany({ where: { companyId: sourceCompany.id } }),
      prisma.approvalRule.findMany({ where: { companyId: sourceCompany.id } }),
      prisma.documentSequence.findMany({ where: { companyId: sourceCompany.id } }),
      prisma.notificationSetting.findUnique({ where: { companyId: sourceCompany.id } }),
      prisma.registeredDevice.findMany({ where: { companyId: sourceCompany.id, status: 'ACTIVE' } }),
      body.transferOpeningBalances ? getAccountBalances(sourceCompany.id) : Promise.resolve([]),
    ]);

    const slug = `${dbName.toLowerCase()}-${Math.random().toString(36).slice(2, 6)}`;
    const fyStart = new Date(Date.UTC(body.fiscalYear, 0, 1, 0, 0, 0));
    const fyEnd = new Date(Date.UTC(body.fiscalYear, 11, 31, 23, 59, 59));

    const newCompany = await prisma.$transaction(async (tx) => {
      if (body.setAsCurrent) {
        await tx.company.updateMany({
          where: { companyGroupKey: groupKey },
          data: { isCurrentFiscalYear: false },
        });
      }

      const created = await tx.company.create({
        data: {
          name: sourceCompany.name,
          slug,
          companyGroupKey: groupKey,
          databaseName: dbName,
          fiscalYear: body.fiscalYear,
          isCurrentFiscalYear: body.setAsCurrent,
          previousYearCompanyId: sourceCompany.id,
          tradingName: sourceCompany.tradingName,
          logoUrl: sourceCompany.logoUrl,
          address1: sourceCompany.address1,
          address2: sourceCompany.address2,
          city: sourceCompany.city,
          country: sourceCompany.country,
          phone: sourceCompany.phone,
          email: sourceCompany.email,
          website: sourceCompany.website,
          taxNumber: sourceCompany.taxNumber,
          vatNumber: sourceCompany.vatNumber,
          baseCurrencyCode: sourceCompany.baseCurrencyCode,
          fiscalYearStartMonth: sourceCompany.fiscalYearStartMonth,
          allowNegativeStock: sourceCompany.allowNegativeStock,
          vatEnabled: sourceCompany.vatEnabled,
          defaultTaxRate: sourceCompany.defaultTaxRate,
          invoiceTemplateJson: (sourceCompany.invoiceTemplateJson as object) ?? undefined,
          zimraIntegrationMode: sourceCompany.zimraIntegrationMode,
          salesmanSettingsJson: (sourceCompany.salesmanSettingsJson as object) ?? undefined,
          securitySettingsJson: (sourceCompany.securitySettingsJson as object) ?? undefined,
          backupScheduleJson: (sourceCompany.backupScheduleJson as object) ?? undefined,
        },
      });

      const sourceTerms = await tx.companyTerm.findMany({
        where: { companyId: sourceCompany.id },
        orderBy: { sortOrder: 'asc' },
      });
      if (sourceTerms.length > 0) {
        await tx.companyTerm.createMany({
          data: sourceTerms.map((t) => ({
            companyId: created.id,
            sortOrder: t.sortOrder,
            title: t.title,
            body: t.body,
            isSystemDefault: t.isSystemDefault,
            updatedByUserId: ctx.user.id,
          })),
        });
      } else {
        await seedDefaultTermsForCompany(tx, created.id, ctx.user.id);
      }

      const branchMap = new Map<string, string>();
      for (const b of branches) {
        const nb = await tx.branch.create({
          data: {
            companyId: created.id,
            code: b.code,
            name: b.name,
            address: b.address,
            phone: b.phone,
            isDefault: b.isDefault,
            isActive: b.isActive,
          },
        });
        branchMap.set(b.id, nb.id);
      }

      const whMap = new Map<string, string>();
      for (const w of warehouses) {
        const nw = await tx.warehouse.create({
          data: {
            companyId: created.id,
            branchId: w.branchId ? branchMap.get(w.branchId) ?? null : null,
            code: w.code,
            name: w.name,
            address: w.address,
            isDefault: w.isDefault,
            isActive: w.isActive,
          },
        });
        whMap.set(w.id, nw.id);
      }

      for (const c of currencies) {
        await tx.currency.create({
          data: {
            companyId: created.id,
            code: c.code,
            name: c.name,
            symbol: c.symbol,
            isBase: c.isBase,
            isActive: c.isActive,
          },
        });
      }

      const seenCurr = new Set<string>();
      for (const er of exchangeRates) {
        if (seenCurr.has(er.currencyCode)) continue;
        seenCurr.add(er.currencyCode);
        await tx.exchangeRate.create({
          data: {
            companyId: created.id,
            currencyCode: er.currencyCode,
            unitsPerBase: er.unitsPerBase,
            rateToBase: er.rateToBase,
            effectiveDate: fyStart,
            source: 'YEAR_ROLLOVER',
          },
        });
      }

      const taxMap = new Map<string, string>();
      for (const t of taxCodes) {
        const nt = await tx.taxCode.create({
          data: {
            companyId: created.id,
            code: t.code,
            name: t.name,
            rate: t.rate,
            vatType: t.vatType,
            isDefault: t.isDefault,
            isActive: t.isActive,
          },
        });
        taxMap.set(t.id, nt.id);
      }

      const accMap = new Map<string, string>();
      for (const a of accounts) {
        const na = await tx.account.create({
          data: {
            companyId: created.id,
            code: a.code,
            name: a.name,
            type: a.type,
            subType: a.subType,
            systemRole: a.systemRole,
            currencyCode: a.currencyCode,
            isControlAccount: a.isControlAccount,
            isActive: a.isActive,
            description: a.description,
          },
        });
        accMap.set(a.id, na.id);
      }

      for (const ba of bankAccounts) {
        const mappedGl = accMap.get(ba.accountId);
        if (!mappedGl) continue;
        const bal = body.transferOpeningBalances ? ba.currentBalance : 0;
        await tx.bankAccount.create({
          data: {
            companyId: created.id,
            accountId: mappedGl,
            bankName: ba.bankName,
            accountName: ba.accountName,
            accountNumber: ba.accountNumber,
            branchCode: ba.branchCode,
            currencyCode: ba.currencyCode,
            openingBalance: bal,
            currentBalance: bal,
            isDefault: ba.isDefault,
            isActive: ba.isActive,
          },
        });
      }

      await tx.fiscalPeriod.create({
        data: {
          companyId: created.id,
          name: `FY ${body.fiscalYear}`,
          fiscalYear: body.fiscalYear,
          periodNumber: 1,
          startDate: fyStart,
          endDate: fyEnd,
          status: 'OPEN',
        },
      });

      for (const seq of sequences) {
        await tx.documentSequence.create({
          data: {
            companyId: created.id,
            docType: seq.docType,
            prefix: seq.prefix,
            nextNumber: body.resetDocumentNumbers ? 1 : seq.nextNumber,
            padding: seq.padding,
          },
        });
      }

      const catMap = new Map<string, string>();
      for (const cat of categories) {
        const nc = await tx.category.create({
          data: {
            companyId: created.id,
            code: cat.code,
            name: cat.name,
            type: cat.type,
          },
        });
        catMap.set(cat.id, nc.id);
      }

      const prodMap = new Map<string, string>();
      for (const p of products) {
        const np = await tx.product.create({
          data: {
            companyId: created.id,
            code: p.code,
            barcode: p.barcode,
            name: p.name,
            description: p.description,
            categoryId: p.categoryId ? catMap.get(p.categoryId) ?? null : null,
            unit: p.unit,
            costingMethod: p.costingMethod,
            buyingPrice: p.buyingPrice,
            sellingPrice: p.sellingPrice,
            wholesalePrice: p.wholesalePrice,
            retailPrice: p.retailPrice,
            taxCodeId: p.taxCodeId ? taxMap.get(p.taxCodeId) ?? null : null,
            minStockLevel: p.minStockLevel,
            maxStockLevel: p.maxStockLevel,
            imageUrl: p.imageUrl,
            isService: p.isService,
            isActive: p.isActive,
          },
        });
        prodMap.set(p.id, np.id);
      }

      for (const cust of customers) {
        await tx.customer.create({
          data: {
            companyId: created.id,
            code: cust.code,
            name: cust.name,
            contactName: cust.contactName,
            email: cust.email,
            phone: cust.phone,
            mobile: cust.mobile,
            billingAddress: cust.billingAddress,
            physicalAddress: cust.physicalAddress,
            taxNumber: cust.taxNumber,
            vatNumber: cust.vatNumber,
            categoryName: cust.categoryName,
            priceLevel: cust.priceLevel,
            currencyCode: cust.currencyCode,
            creditLimit: cust.creditLimit,
            paymentTermsDays: cust.paymentTermsDays,
            salespersonCode: cust.salespersonCode,
            currentBalanceBase: body.transferCustomerSupplierBalances ? cust.currentBalanceBase : 0,
            isActive: cust.isActive,
          },
        });
      }

      for (const sup of suppliers) {
        await tx.supplier.create({
          data: {
            companyId: created.id,
            code: sup.code,
            name: sup.name,
            contactName: sup.contactName,
            email: sup.email,
            phone: sup.phone,
            address: sup.address,
            taxNumber: sup.taxNumber,
            vatNumber: sup.vatNumber,
            currencyCode: sup.currencyCode,
            paymentTermsDays: sup.paymentTermsDays,
            currentBalanceBase: body.transferCustomerSupplierBalances ? sup.currentBalanceBase : 0,
            isActive: sup.isActive,
          },
        });
      }

      for (const emp of employees) {
        await tx.employee.create({
          data: {
            companyId: created.id,
            branchId: emp.branchId ? branchMap.get(emp.branchId) ?? null : null,
            employeeNumber: emp.employeeNumber,
            firstName: emp.firstName,
            lastName: emp.lastName,
            nationalId: emp.nationalId,
            email: emp.email,
            phone: emp.phone,
            department: emp.department,
            jobTitle: emp.jobTitle,
            payFrequency: emp.payFrequency,
            employmentDate: emp.employmentDate,
            currencyCode: emp.currencyCode,
            basicSalaryBase: emp.basicSalaryBase,
            housingAllowanceBase: emp.housingAllowanceBase,
            transportAllowanceBase: emp.transportAllowanceBase,
            otherAllowanceBase: emp.otherAllowanceBase,
            isActive: emp.isActive,
          },
        });
      }

      // Preserve user accounts, roles, and active devices across financial years
      for (const cu of companyUsers) {
        await tx.companyUser.create({
          data: {
            companyId: created.id,
            userId: cu.userId,
            role: cu.role,
            permissions: (cu.permissions as object) ?? {},
            moduleMatrixJson: (cu.moduleMatrixJson as object) ?? undefined,
            branchAccessMode: cu.branchAccessMode,
            allowedBranchIdsJson: (cu.allowedBranchIdsJson as object) ?? undefined,
            maxDiscountPct: cu.maxDiscountPct,
            isDefault: body.setAsCurrent,
          },
        });
      }

      for (const dev of registeredDevices) {
        await tx.registeredDevice.create({
          data: {
            companyId: created.id,
            deviceUid: dev.deviceUid,
            deviceName: dev.deviceName,
            platform: dev.platform,
            userAgent: dev.userAgent,
            status: 'ACTIVE',
            assignedUserId: dev.assignedUserId,
            allowedRolesJson: (dev.allowedRolesJson as object) ?? undefined,
          },
        });
      }

      for (const rule of approvalRules) {
        await tx.approvalRule.create({
          data: {
            companyId: created.id,
            actionType: rule.actionType,
            module: rule.module,
            label: rule.label,
            enabled: rule.enabled,
            thresholdBase: rule.thresholdBase,
            maxDiscountPct: rule.maxDiscountPct,
            requiredLevel: rule.requiredLevel,
            preventSelfApproval: rule.preventSelfApproval,
            approverRolesJson: (rule.approverRolesJson as object) ?? [],
          },
        });
      }

      if (notifSetting) {
        await tx.notificationSetting.create({
          data: {
            companyId: created.id,
            enableLowStock: notifSetting.enableLowStock,
            enableOutOfStock: notifSetting.enableOutOfStock,
            enableShiftVariance: notifSetting.enableShiftVariance,
            enableUnclosedShift: notifSetting.enableUnclosedShift,
            enableApprovals: notifSetting.enableApprovals,
            enableRefundsVoids: notifSetting.enableRefundsVoids,
            enableStockAdjustments: notifSetting.enableStockAdjustments,
            enableSystemErrors: notifSetting.enableSystemErrors,
            enableDailySummaryEmail: notifSetting.enableDailySummaryEmail,
            unusualSaleThresholdBase: notifSetting.unusualSaleThresholdBase,
            dailyEmailRecipients: notifSetting.dailyEmailRecipients,
          },
        });
      }

      // Controlled Opening Stock transfer (creates OPENING StockMovement + FIFO layers without touching old year)
      if (body.transferStockOnHand) {
        for (const sl of stockLevels) {
          const newProdId = prodMap.get(sl.productId);
          const newWhId = whMap.get(sl.warehouseId);
          const qty = round2(toNum(sl.onHand));
          if (newProdId && newWhId && qty > 0) {
            await receiveStock(tx, {
              companyId: created.id,
              productId: newProdId,
              warehouseId: newWhId,
              qty,
              unitCostBase: Math.max(0.01, round2(toNum(sl.weightedAvgCost))),
              movementType: 'OPENING_BALANCE',
              referenceNumber: `OB-${body.fiscalYear}`,
              sourceType: 'FISCAL_YEAR_ROLLOVER',
              sourceId: newProdId,
              notes: `Opening stock carried forward from FY ${sourceCompany.fiscalYear}`,
              userId: ctx.user.id,
            });
          }
        }
      }

      // Controlled GL Opening Balance Transfer (Assets, Liabilities, Equity + Net Profit -> Retained Earnings)
      if (body.transferOpeningBalances && sourceBalances.length > 0) {
        const openingLines: {
          accountId: string;
          description: string;
          debitBase: number;
          creditBase: number;
        }[] = [];

        let netPnL = 0;
        let retainedAccNewId: string | null = null;

        for (const acc of sourceBalances) {
          const newAccId = accMap.get(acc.id);
          if (!newAccId) continue;
          if (acc.systemRole === 'RETAINED_EARNINGS') {
            retainedAccNewId = newAccId;
          }
          if (acc.type === 'INCOME') {
            netPnL = round2(netPnL + acc.netBalance);
          } else if (acc.type === 'COGS' || acc.type === 'EXPENSE') {
            netPnL = round2(netPnL - acc.netBalance);
          } else {
            // Balance sheet account (ASSET / LIABILITY / EQUITY)
            const signedDebitMinusCredit = round2(acc.totalDebit - acc.totalCredit);
            if (Math.abs(signedDebitMinusCredit) >= 0.01) {
              openingLines.push({
                accountId: newAccId,
                description: `Opening Balance b/f FY ${sourceCompany.fiscalYear} — ${acc.name}`,
                debitBase: signedDebitMinusCredit > 0 ? signedDebitMinusCredit : 0,
                creditBase: signedDebitMinusCredit < 0 ? Math.abs(signedDebitMinusCredit) : 0,
              });
            }
          }
        }

        if (retainedAccNewId && Math.abs(netPnL) >= 0.01) {
          const existingIdx = openingLines.findIndex((l) => l.accountId === retainedAccNewId);
          if (existingIdx >= 0) {
            const curNet = round2(
              openingLines[existingIdx].creditBase - openingLines[existingIdx].debitBase + netPnL
            );
            openingLines[existingIdx].debitBase = curNet < 0 ? Math.abs(curNet) : 0;
            openingLines[existingIdx].creditBase = curNet > 0 ? curNet : 0;
          } else {
            openingLines.push({
              accountId: retainedAccNewId,
              description: `Prior Year Profit/Loss Rollover (FY ${sourceCompany.fiscalYear})`,
              debitBase: netPnL < 0 ? Math.abs(netPnL) : 0,
              creditBase: netPnL > 0 ? netPnL : 0,
            });
          }
        }

        const nonZeroLines = openingLines.filter((l) => l.debitBase > 0 || l.creditBase > 0);
        if (nonZeroLines.length >= 2) {
          await postJournalEntry(tx, {
            companyId: created.id,
            entryDate: fyStart,
            reference: `OB-FY${body.fiscalYear}`,
            description: `Opening Balances transferred from ${sourceCompany.databaseName ?? sourceCompany.name}`,
            sourceType: 'MANUAL',
            currencyCode: created.baseCurrencyCode,
            exchangeRate: 1,
            createdById: ctx.user.id,
            lines: nonZeroLines,
          });
        }
      }

      return created;
    }, { timeout: 30_000 });

    await recordAudit({
      companyId: newCompany.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'COMPANY_MANAGEMENT',
      action: 'CREATE_FISCAL_YEAR_DB',
      entityType: 'Company',
      entityId: newCompany.id,
      reference: newCompany.databaseName ?? `FY${newCompany.fiscalYear}`,
      details: {
        sourceCompanyId: sourceCompany.id,
        fiscalYear: newCompany.fiscalYear,
        transferOpeningBalances: body.transferOpeningBalances,
        transferStockOnHand: body.transferStockOnHand,
      },
    });

    return NextResponse.json(
      {
        ok: true,
        company: {
          id: newCompany.id,
          name: newCompany.name,
          databaseName: newCompany.databaseName,
          fiscalYear: newCompany.fiscalYear,
          isCurrentFiscalYear: newCompany.isCurrentFiscalYear,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
