import 'dotenv/config';
import { describe, it, expect, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { calculateDocumentLine, round2 } from '../lib/money';
import { calculateZimbabwePayroll, DEFAULT_ZIMBABWE_USD_TAX_BANDS } from '../lib/accounting/payroll';
import { postJournalEntry, AccountingError } from '../lib/accounting/ledger';
import { issueStock, receiveStock, InventoryError } from '../lib/accounting/inventory';
import { createOrPostSalesDocument } from '../lib/accounting/sales-posting';
import { nextDocumentNumber, peekNextDocumentNumbers } from '../lib/sequence';

const prisma = new PrismaClient();

describe('263smartbooks Core Accounting, Inventory, Sales & Payroll Engines', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('calculates VAT-exclusive and VAT-inclusive lines accurately with discounts', () => {
    const excl = calculateDocumentLine({
      qty: 2,
      unitPrice: 100,
      discountPct: 10,
      taxRate: 15,
      pricingMode: 'EXCLUSIVE',
    });
    expect(excl.lineSubtotalExcl).toBe(180);
    expect(excl.lineTax).toBe(27);
    expect(excl.lineTotalIncl).toBe(207);

    const incl = calculateDocumentLine({
      qty: 1,
      unitPrice: 115,
      discountPct: 0,
      taxRate: 15,
      pricingMode: 'INCLUSIVE',
    });
    expect(incl.lineTotalIncl).toBe(115);
    expect(incl.lineSubtotalExcl).toBe(100);
    expect(incl.lineTax).toBe(15);
  });

  it('calculates Zimbabwe PAYE, 3% AIDS Levy, and capped NSSA accurately', () => {
    const result = calculateZimbabwePayroll({
      payFrequency: 'MONTHLY',
      basicSalary: 1600,
      allowances: 400,
      bonus: 0,
      overtime: 0,
      commission: 0,
      loanDeduction: 0,
      otherDeduction: 0,
      statutory: {
        nssaEmployeeRate: 0.045,
        nssaEmployerRate: 0.045,
        nssaMonthlyCeilingBase: 700,
        aidsLevyRate: 0.03,
        necRate: 0,
        taxBands: DEFAULT_ZIMBABWE_USD_TAX_BANDS,
      },
    });

    expect(result.nssaEmployee).toBe(31.5);
    expect(result.nssaEmployer).toBe(31.5);
    expect(result.grossPay).toBe(2000);
    expect(result.taxableIncome).toBe(1968.5);
    expect(result.paye).toBe(505.55);
    expect(result.aidsLevy).toBe(round2(505.55 * 0.03));
    expect(result.netPay).toBe(round2(2000 - result.totalDeductions));
  });

  it('maintains a strictly balanced General Ledger Trial Balance in PostgreSQL', async () => {
    const company = await prisma.company.findUnique({
      where: { slug: 'zambezi-hardware' },
    });
    expect(company).not.toBeNull();

    const sums = await prisma.journalLine.aggregate({
      where: {
        journalEntry: {
          companyId: company!.id,
          status: 'POSTED',
        },
      },
      _sum: {
        debitBase: true,
        creditBase: true,
      },
    });

    const totalDebits = round2(Number(sums._sum.debitBase ?? 0));
    const totalCredits = round2(Number(sums._sum.creditBase ?? 0));
    expect(totalDebits).toBeGreaterThan(0);
    expect(totalDebits).toBe(totalCredits);
  });

  it('rejects unbalanced journal entries', async () => {
    const company = await prisma.company.findUnique({ where: { slug: 'zambezi-hardware' } });
    const accounts = await prisma.account.findMany({ where: { companyId: company!.id }, take: 2 });

    await expect(
      prisma.$transaction(async (tx) => {
        await postJournalEntry(tx, {
          companyId: company!.id,
          entryDate: new Date('2026-12-16'),
          description: 'Invalid unbalanced test',
          sourceType: 'MANUAL',
          lines: [
            { accountId: accounts[0].id, debitBase: 100, creditBase: 0 },
            { accountId: accounts[1].id, debitBase: 0, creditBase: 90 },
          ],
        });
      })
    ).rejects.toThrow(AccountingError);
  });

  it('enforces negative stock guard and runs FIFO costing + Tax Invoice -> Credit Note workflow', async () => {
    const company = await prisma.company.findUnique({ where: { slug: 'zambezi-hardware' } });
    const branch = await prisma.branch.findFirst({ where: { companyId: company!.id } });
    const wh = await prisma.warehouse.findFirst({ where: { companyId: company!.id } });
    const customer = await prisma.customer.findFirst({ where: { companyId: company!.id } });
    const user = await prisma.user.findFirst();
    const fifoProd = await prisma.product.findFirst({
      where: { companyId: company!.id, costingMethod: 'FIFO', isService: false },
    });
    expect(fifoProd).not.toBeNull();

    // Negative stock rejection test
    await expect(
      prisma.$transaction(async (tx) => {
        await issueStock(tx, {
          companyId: company!.id,
          productId: fifoProd!.id,
          warehouseId: wh!.id,
          qty: 999999,
          movementType: 'SALE_OUT',
          referenceNumber: 'TEST-NEG',
          sourceType: 'TEST',
          sourceId: 'TEST',
          allowNegative: false,
        });
      })
    ).rejects.toThrow(InventoryError);

    // Rolled-back end-to-end Tax Invoice -> GL -> Stock -> Credit Note test
    await expect(
      prisma.$transaction(async (tx) => {
        const beforeLevel = await tx.stockLevel.findUnique({
          where: { productId_warehouseId: { productId: fifoProd!.id, warehouseId: wh!.id } },
        });
        const beforeQty = Number(beforeLevel!.onHand);
        const beforeCustBal = Number(customer!.currentBalanceBase);

        // Receive 2 units at a distinct FIFO cost ($100) then issue via invoice
        await receiveStock(tx, {
          companyId: company!.id,
          productId: fifoProd!.id,
          warehouseId: wh!.id,
          qty: 2,
          unitCostBase: 100,
          movementType: 'GRN_IN',
          referenceNumber: 'TEST-GRN',
          sourceType: 'TEST',
          sourceId: 'TEST',
        });

        const inv = await createOrPostSalesDocument(tx, {
          companyId: company!.id,
          userId: user!.id,
          userName: user!.name,
          docType: 'TAX_INVOICE',
          docDate: new Date('2026-12-16'),
          branchId: branch!.id,
          warehouseId: wh!.id,
          customerId: customer!.id,
          currencyCode: 'USD',
          pricingMode: 'EXCLUSIVE',
          postImmediately: true,
          lines: [
            {
              productId: fifoProd!.id,
              itemCode: fifoProd!.code,
              description: fifoProd!.name,
              qty: 1,
              unitPriceForeign: 600,
              taxRate: 15,
            },
          ],
        });

        expect(inv.journalEntryId).not.toBeNull();
        expect(Number(inv.totalBase)).toBe(690);

        const afterInvLevel = await tx.stockLevel.findUnique({
          where: { productId_warehouseId: { productId: fifoProd!.id, warehouseId: wh!.id } },
        });
        expect(Number(afterInvLevel!.onHand)).toBe(beforeQty + 1);

        // Issue Credit Note reversing the invoice and restocking
        const cn = await createOrPostSalesDocument(tx, {
          companyId: company!.id,
          userId: user!.id,
          userName: user!.name,
          docType: 'CREDIT_NOTE',
          docDate: new Date('2026-12-16'),
          branchId: branch!.id,
          warehouseId: wh!.id,
          customerId: customer!.id,
          sourceDocumentId: inv.id,
          reason: 'Test return',
          restockItems: true,
          currencyCode: 'USD',
          pricingMode: 'EXCLUSIVE',
          postImmediately: true,
          lines: [
            {
              productId: fifoProd!.id,
              itemCode: fifoProd!.code,
              description: fifoProd!.name,
              qty: 1,
              unitPriceForeign: 600,
              taxRate: 15,
            },
          ],
        });

        expect(cn.journalEntryId).not.toBeNull();
        const afterCnCustomer = await tx.customer.findUnique({ where: { id: customer!.id } });
        expect(round2(Number(afterCnCustomer!.currentBalanceBase))).toBe(round2(beforeCustBal));

        // Force rollback so demo database stays clean
        throw new Error('ROLLBACK_TEST_TRANSACTION');
      })
    ).rejects.toThrow('ROLLBACK_TEST_TRANSACTION');
  });

  it('Shares sequential QUOTATION, TAX_INVOICE, and CREDIT_NOTE numbering across 263 POS and 263 Accounts', async () => {
    const company = await prisma.company.findUnique({ where: { slug: 'zambezi-hardware' } });
    const user = await prisma.user.findFirst({
      where: { companyUsers: { some: { companyId: company!.id } } },
    });
    const branch = await prisma.branch.findFirst({ where: { companyId: company!.id } });
    const wh = await prisma.warehouse.findFirst({ where: { companyId: company!.id } });
    const customer = await prisma.customer.findFirst({ where: { companyId: company!.id } });
    const prod = await prisma.product.findFirst({ where: { companyId: company!.id, isService: false } });

    await expect(
      prisma.$transaction(async (tx) => {
        const beforePeek = await peekNextDocumentNumbers(
          company!.id,
          ['QUOTATION', 'TAX_INVOICE', 'CREDIT_NOTE'],
          tx
        );

        // 1) Quotation from 263 Accounts followed by Quotation from 263 POS
        const qt1 = await createOrPostSalesDocument(tx, {
          companyId: company!.id,
          userId: user!.id,
          userName: user!.name,
          docType: 'QUOTATION',
          docDate: new Date('2026-12-23'),
          branchId: branch!.id,
          warehouseId: wh!.id,
          customerId: customer!.id,
          currencyCode: 'USD',
          pricingMode: 'INCLUSIVE',
          postImmediately: false,
          lines: [
            { productId: prod!.id, itemCode: prod!.code, description: prod!.name, qty: 1, unitPriceForeign: 10, taxRate: 15 },
          ],
        });
        const qt2 = await nextDocumentNumber(tx, company!.id, 'QUOTATION');
        expect(qt1.docNumber).toBe(beforePeek.QUOTATION);
        expect(qt2).not.toBe(qt1.docNumber);

        // 2) Tax Invoice from 263 Accounts followed immediately by Tax Invoice in 263 POS
        const inv1 = await nextDocumentNumber(tx, company!.id, 'TAX_INVOICE');
        const inv2 = await nextDocumentNumber(tx, company!.id, 'TAX_INVOICE');
        expect(inv1).toBe(beforePeek.TAX_INVOICE);
        const n1 = parseInt(inv1.replace(/\D+/g, ''), 10);
        const n2 = parseInt(inv2.replace(/\D+/g, ''), 10);
        expect(n2).toBe(n1 + 1);

        // 3) Credit Note from 263 Accounts followed immediately by Return in 263 POS
        const cn1 = await nextDocumentNumber(tx, company!.id, 'CREDIT_NOTE');
        const cn2 = await nextDocumentNumber(tx, company!.id, 'CREDIT_NOTE');
        expect(cn1).toBe(beforePeek.CREDIT_NOTE);
        const c1 = parseInt(cn1.replace(/\D+/g, ''), 10);
        const c2 = parseInt(cn2.replace(/\D+/g, ''), 10);
        expect(c2).toBe(c1 + 1);

        throw new Error('ROLLBACK_SEQ_TEST');
      })
    ).rejects.toThrow('ROLLBACK_SEQ_TEST');
  });
});
