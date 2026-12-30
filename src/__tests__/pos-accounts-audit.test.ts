import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { issueStock } from '@/lib/accounting/inventory';
import { postJournalEntry } from '@/lib/accounting/ledger';
import { toNum } from '@/lib/money';

const hoisted = vi.hoisted(() => ({
  cookieJar: new Map<string, string>(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = hoisted.cookieJar.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
    set: (name: string, value: string) => {
      hoisted.cookieJar.set(name, value);
    },
    delete: (name: string) => {
      hoisted.cookieJar.delete(name);
    },
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '127.0.0.1', 'user-agent': 'Vitest-Audit/1.0' }),
}));

import { POST as registerPost } from '@/app/api/auth/register/route';
import { GET as verifyEmailGet, POST as verifyEmailPost } from '@/app/api/auth/verify-email/route';
import { POST as loginPost } from '@/app/api/auth/login/route';
import { GET as lookupGet } from '@/app/api/auth/lookup/route';
import { POST as accountsPost, PATCH as accountsPatch, DELETE as accountsDelete } from '@/app/api/accounting/accounts/route';
import { POST as journalsPost } from '@/app/api/accounting/journals/route';
import { PATCH as periodsPatch } from '@/app/api/accounting/periods/route';
import { POST as bankingPost } from '@/app/api/accounting/banking/route';
import { POST as customersPost, DELETE as customersDelete } from '@/app/api/sales/customers/route';
import { POST as emailDocPost } from '@/app/api/documents/email/route';
import { POST as suppliersPost } from '@/app/api/purchasing/suppliers/route';
import { GET as productsGet, POST as productsPost, DELETE as productsDelete } from '@/app/api/inventory/products/route';
import { GET as attachmentsGet, POST as attachmentsPost, DELETE as attachmentsDelete } from '@/app/api/documents/attachments/route';
import { GET as installIosGet } from '@/app/api/install/ios/route';
import { GET as installAndroidGet } from '@/app/api/install/android/route';
import { resolveDocumentBrandTitle } from '@/lib/export-utils';
import { POST as inventoryOpsPost } from '@/app/api/inventory/operations/route';
import { POST as purchaseDocsPost } from '@/app/api/purchasing/documents/route';
import { POST as supplierPayPost } from '@/app/api/purchasing/payments/route';
import { POST as salesDocsPost, PATCH as salesDocsPatch, DELETE as salesDocsDelete } from '@/app/api/sales/documents/route';
import { POST as receiptsPost } from '@/app/api/sales/receipts/route';
import { POST as expensesPost } from '@/app/api/expenses/route';
import { GET as financialsGet } from '@/app/api/reports/financials/route';
import { GET as opsReportsGet } from '@/app/api/reports/operations/route';
import { GET as salesReportsGet } from '@/app/api/reports/sales/route';
import { GET as posGet, POST as posPost } from '@/app/api/pos/route';
import { POST as usersPost } from '@/app/api/users/route';
import { GET as notificationsGet, PATCH as notificationsPatch, PUT as notificationsPut } from '@/app/api/notifications/route';
import { GET as backupsGet, POST as backupsPost } from '@/app/api/security/backups/route';
import { GET as shopGet, POST as shopPost } from '@/app/api/shop/route';
import { GET as dashboardGet } from '@/app/api/dashboard/route';
import { GET as healthGet } from '@/app/api/health/route';
import { GET as searchGet } from '@/app/api/search/route';
import { GET as settingsGet, PUT as settingsPut } from '@/app/api/settings/route';
import { GET as suppliersGet } from '@/app/api/purchasing/suppliers/route';
import { GET as integrationsGet, POST as integrationsPost } from '@/app/api/integrations/pos/route';
import { GET as syncGet, POST as syncPost } from '@/app/api/sync/route';
import { GET as devicesGet, POST as devicesPost, PATCH as devicesPatch } from '@/app/api/devices/route';
import { GET as fyGet, POST as fyPost } from '@/app/api/fiscal-years/route';
import { POST as importPost } from '@/app/api/import/route';

function makeReq(path: string, method = 'GET', body?: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function loginAs(identifier: string, password: string, companyId?: string) {
  const res = await loginPost(makeReq('/api/auth/login', 'POST', { identifier, password, companyId }));
  const data = await res.json();
  return { status: res.status, data };
}

describe('263 POS & 263 Accounts — Comprehensive Audit & Integration Suite', () => {
  const suffix = Date.now().toString(36).slice(-6);
  const ownerUsername = `auditowner_${suffix}`;
  const ownerEmail = `auditowner_${suffix}@263test.co.zw`;
  const ownerPassword = 'Audit@Password2026!';

  const cashierUsername = `auditcashier_${suffix}`;
  const cashierPassword = 'Cashier@Password2026!';

  const auditorUsername = `auditauditor_${suffix}`;
  const auditorPassword = 'Auditor@Password2026!';

  const companyBUsername = `auditcompb_${suffix}`;
  const companyBPassword = 'CompB@Password2026!';

  let companyId = '';
  let companyBId = '';
  let branchId = '';
  let warehouseId = '';
  let bankAccountId = '';
  let bankGlId = '';
  let capitalGlId = '';
  let expenseGlId = '';
  let debtorsControlGlId = '';
  let customGlId = '';
  let fyPeriodId = '';

  let customerId = '';
  let supplierId = '';
  let fifoProductId = '';
  let wacProductId = '';
  let purchaseInvId = '';
  let quotationId = '';
  let taxInvoiceId = '';
  let openShiftId = '';
  let posSaleId = '';
  let posOfflineTxId = '';

  const createdCompanyIds: string[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    hoisted.cookieJar.clear();
    const res = await registerPost(
      makeReq('/api/auth/register', 'POST', {
        companyName: `Audit Corp A ${suffix}`,
        fullName: 'Audit Owner A',
        username: ownerUsername,
        email: ownerEmail,
        password: ownerPassword,
        baseCurrencyCode: 'USD',
      })
    );
    const body = await res.json();
    if (body?.companyId) createdCompanyIds.push(body.companyId);
    if (body?.user?.id) createdUserIds.push(body.user.id);
    expect(res.status).toBe(201);
    companyId = body.companyId;
    // Complete email verification for Audit Owner A before subsequent tests sign in
    await prisma.user.update({
      where: { id: body.user.id },
      data: { emailVerifiedAt: new Date(), emailVerifyTokenHash: null, emailVerifyExpiresAt: null },
    });
    await loginAs(ownerUsername, ownerPassword, companyId);

    const [branch, wh, bank, period, accts] = await Promise.all([
      prisma.branch.findFirstOrThrow({ where: { companyId } }),
      prisma.warehouse.findFirstOrThrow({ where: { companyId } }),
      prisma.bankAccount.findFirstOrThrow({ where: { companyId } }),
      prisma.fiscalPeriod.findFirstOrThrow({ where: { companyId } }),
      prisma.account.findMany({ where: { companyId } }),
    ]);
    branchId = branch.id;
    warehouseId = wh.id;
    bankAccountId = bank.id;
    fyPeriodId = period.id;

    bankGlId = accts.find((a) => a.code === '1010')!.id;
    debtorsControlGlId = accts.find((a) => a.code === '1100')!.id;
    capitalGlId = accts.find((a) => a.code === '3000')!.id;
    expenseGlId = accts.find((a) => a.code === '6000')!.id;

    // Seed missing DocumentSequence for EXPENSE + Receipt/POS prefixes if absent
    await prisma.documentSequence.createMany({
      data: [
        { companyId, docType: 'EXPENSE', prefix: 'EXP', nextNumber: 1, padding: 5 },
        { companyId, docType: 'POS_RECEIPT', prefix: 'POS', nextNumber: 1, padding: 5 },
        { companyId, docType: 'SUPPLIER_PAYMENT', prefix: 'PAY', nextNumber: 1, padding: 5 },
      ],
      skipDuplicates: true,
    });
  });

  async function deleteCompaniesSafely(cids: string[]) {
    for (const cid of cids) {
      await prisma.journalLine.deleteMany({ where: { journalEntry: { companyId: cid } } }).catch(() => {});
      await prisma.journalEntry.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.stockMovement.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.stockOperationLine.deleteMany({ where: { stockOperation: { companyId: cid } } }).catch(() => {});
      await prisma.stockOperation.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.posPayment.deleteMany({ where: { posSale: { companyId: cid } } }).catch(() => {});
      await prisma.posSaleLine.deleteMany({ where: { posSale: { companyId: cid } } }).catch(() => {});
      await prisma.posSale.updateMany({ where: { companyId: cid }, data: { originalSaleId: null } }).catch(() => {});
      await prisma.posSale.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.posShift.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.customerPaymentAllocation.deleteMany({ where: { customerPayment: { companyId: cid } } }).catch(() => {});
      await prisma.customerPayment.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.supplierPaymentAllocation.deleteMany({ where: { supplierPayment: { companyId: cid } } }).catch(() => {});
      await prisma.supplierPayment.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.salesDocument.updateMany({ where: { companyId: cid }, data: { sourceDocumentId: null } }).catch(() => {});
      await prisma.salesDocument.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.purchaseDocument.updateMany({ where: { companyId: cid }, data: { sourceDocumentId: null } }).catch(() => {});
      await prisma.purchaseDocument.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.expense.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.bankStatementLine.deleteMany({ where: { bankAccount: { companyId: cid } } }).catch(() => {});
      await prisma.bankAccount.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.syncRecord.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.registeredDevice.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.planPaymentRequest.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.planLicenseKey.deleteMany({ where: { redeemedCompanyId: cid } }).catch(() => {});
      await prisma.company.delete({ where: { id: cid } }).catch(() => {});
    }
  }

  afterAll(async () => {
    const leftovers = await prisma.company.findMany({
      where: { name: { startsWith: 'Audit Corp ' } },
      select: { id: true },
    });
    const allCids = Array.from(new Set([...createdCompanyIds, ...leftovers.map((c) => c.id)]));
    await deleteCompaniesSafely(allCids);
    for (const uid of createdUserIds) {
      await prisma.user.delete({ where: { id: uid } }).catch(() => {});
    }
    await prisma.user.deleteMany({ where: { username: { startsWith: 'audit' } } }).catch(() => {});
  }, 30000);

  it('Accounts Step 1-3: Creates/edits GL accounts, protects control accounts, posts Opening Balances, and rejects unbalanced journals', async () => {
    // 1. Create custom expense GL account
    const createRes = await accountsPost(
      makeReq('/api/accounting/accounts', 'POST', {
        code: '6250',
        name: 'Audit Legal Fees',
        type: 'EXPENSE',
        subType: 'Administrative',
      })
    );
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    customGlId = created.account.id;

    // Edit custom account name
    const patchRes = await accountsPatch(
      makeReq('/api/accounting/accounts', 'PATCH', {
        id: customGlId,
        name: 'Legal & Compliance Fees',
      })
    );
    expect(patchRes.status).toBe(200);
    expect((await patchRes.json()).account.name).toBe('Legal & Compliance Fees');

    // Control account deletion must be forbidden (403)
    const delCtrl = await accountsDelete(
      makeReq(`/api/accounting/accounts?id=${debtorsControlGlId}`, 'DELETE')
    );
    expect(delCtrl.status).toBe(403);

    // 2. Reject unbalanced journal entry
    const unbalRes = await journalsPost(
      makeReq('/api/accounting/journals', 'POST', {
        action: 'POST',
        entryDate: '2026-12-10',
        description: 'Unbalanced Attempt',
        currencyCode: 'USD',
        lines: [
          { accountId: bankGlId, debitForeign: 500, creditForeign: 0 },
          { accountId: capitalGlId, debitForeign: 0, creditForeign: 400 },
        ],
      })
    );
    expect(unbalRes.status).toBe(400);

    // 3. Post Opening Balances: DR Operating Bank 10,000 / CR Owner Capital 10,000
    const obRes = await journalsPost(
      makeReq('/api/accounting/journals', 'POST', {
        action: 'POST',
        entryDate: '2026-12-01',
        reference: 'OB-2026',
        description: 'Opening Capital Injection',
        sourceType: 'OPENING_BALANCE',
        currencyCode: 'USD',
        lines: [
          { accountId: bankGlId, description: 'Bank opening float', debitForeign: 10000, creditForeign: 0 },
          { accountId: capitalGlId, description: 'Owner equity', debitForeign: 0, creditForeign: 10000 },
        ],
      })
    );
    expect(obRes.status).toBe(201);
  });

  it('Accounts Step 4-8: Customers, Suppliers, FIFO/WAC Stock, PO->Supplier Invoice->Pay, Quotation->Invoice->Receipt', async () => {
    // 4. Create Customer (WHOLESALE) & Supplier
    const cRes = await customersPost(
      makeReq('/api/sales/customers', 'POST', {
        code: 'CUSTA1',
        name: 'Harare Wholesale Buyer (Pvt) Ltd',
        currencyCode: 'USD',
        creditLimit: 5000,
        paymentTermsDays: 30,
        priceLevel: 'WHOLESALE',
      })
    );
    expect(cRes.status).toBe(201);
    customerId = (await cRes.json()).customer.id;

    const sRes = await suppliersPost(
      makeReq('/api/purchasing/suppliers', 'POST', {
        code: 'SUPA1',
        name: 'Zim Solar Wholesale Distributors',
        currencyCode: 'USD',
        paymentTermsDays: 30,
      })
    );
    expect(sRes.status).toBe(201);
    supplierId = (await sRes.json()).supplier.id;

    // 5. Create FIFO & WAC products + Opening Stock Adjustment
    const p1Res = await productsPost(
      makeReq('/api/inventory/products', 'POST', {
        code: 'PNL-FIFO',
        barcode: '6001112223331',
        name: '550W Solar Panel (FIFO)',
        subcategory: 'Solar Panels',
        buyingPrice: 50,
        sellingPrice: 115,
        wholesalePrice: 92,
        retailPrice: 115,
        minStockLevel: 5,
        costingMethod: 'FIFO',
      })
    );
    expect(p1Res.status).toBe(201);
    fifoProductId = (await p1Res.json()).product.id;

    const p2Res = await productsPost(
      makeReq('/api/inventory/products', 'POST', {
        code: 'INV-WAC',
        barcode: '6001112223332',
        name: '5kVA Hybrid Inverter (WAC)',
        subcategory: 'Inverters',
        buyingPrice: 200,
        sellingPrice: 345,
        wholesalePrice: 300,
        retailPrice: 345,
        minStockLevel: 2,
        costingMethod: 'WEIGHTED_AVERAGE',
      })
    );
    expect(p2Res.status).toBe(201);
    wacProductId = (await p2Res.json()).product.id;

    // Opening Stock Adjustments (+20 FIFO @ $50, +10 WAC @ $200)
    const adj1 = await inventoryOpsPost(
      makeReq('/api/inventory/operations', 'POST', {
        operationType: 'ADJUSTMENT',
        opDate: '2026-12-02',
        fromWarehouseId: warehouseId,
        reason: 'Opening stock count FIFO',
        lines: [{ productId: fifoProductId, qty: 20, unitCostBase: 50 }],
      })
    );
    expect([200, 201]).toContain(adj1.status);

    const adj2 = await inventoryOpsPost(
      makeReq('/api/inventory/operations', 'POST', {
        operationType: 'ADJUSTMENT',
        opDate: '2026-12-02',
        fromWarehouseId: warehouseId,
        reason: 'Opening stock count WAC',
        lines: [{ productId: wacProductId, qty: 10, unitCostBase: 200 }],
      })
    );
    expect([200, 201]).toContain(adj2.status);

    // 6. Purchasing Flow: PO -> Convert to Supplier Invoice -> Supplier Payment
    const poRes = await purchaseDocsPost(
      makeReq('/api/purchasing/documents', 'POST', {
        docType: 'PURCHASE_ORDER',
        docDate: '2026-12-05',
        branchId,
        warehouseId,
        supplierId,
        currencyCode: 'USD',
        pricingMode: 'EXCLUSIVE',
        postImmediately: true,
        lines: [
          {
            productId: fifoProductId,
            itemCode: 'PNL-FIFO',
            description: '550W Solar Panel (FIFO)',
            qtyOrdered: 10,
            unitCostForeign: 60,
            taxRate: 15,
          },
        ],
      })
    );
    expect(poRes.status).toBe(201);
    const poId = (await poRes.json()).document.id;

    const pinvRes = await purchaseDocsPost(
      makeReq('/api/purchasing/documents', 'POST', {
        action: 'CONVERT',
        sourceDocumentId: poId,
        targetDocType: 'SUPPLIER_INVOICE',
      })
    );
    expect(pinvRes.status).toBe(201);
    const pinvBody = await pinvRes.json();
    purchaseInvId = pinvBody.document.id;
    expect(Number(pinvBody.document.totalForeign)).toBeCloseTo(690, 2); // 600 + 90 VAT

    // Pay supplier in full ($690)
    const paySupRes = await supplierPayPost(
      makeReq('/api/purchasing/payments', 'POST', {
        supplierId,
        paymentDate: '2026-12-06',
        bankAccountId,
        paymentMethod: 'BANK_TRANSFER',
        currencyCode: 'USD',
        amountForeign: 690,
        reference: 'EFT-SUP-01',
        allocations: [{ purchaseDocumentId: purchaseInvId, amountForeign: 690 }],
      })
    );
    expect(paySupRes.status).toBe(201);

    // Verify FIFO stock increased from 20 -> 30
    const slAfterBuy = await prisma.stockLevel.findUniqueOrThrow({
      where: { productId_warehouseId: { productId: fifoProductId, warehouseId } },
    });
    expect(toNum(slAfterBuy.onHand)).toBe(30);

    // 7. Sales Flow: Quotation -> Convert to Tax Invoice -> Receipt
    const qtRes = await salesDocsPost(
      makeReq('/api/sales/documents', 'POST', {
        docType: 'QUOTATION',
        docDate: '2026-12-08',
        branchId,
        warehouseId,
        customerId,
        currencyCode: 'USD',
        pricingMode: 'EXCLUSIVE',
        postImmediately: true,
        lines: [
          {
            productId: fifoProductId,
            itemCode: 'PNL-FIFO',
            description: '550W Solar Panel (FIFO)',
            qty: 5,
            unitPriceForeign: 100,
            taxRate: 15,
          },
        ],
      })
    );
    expect(qtRes.status).toBe(201);
    quotationId = (await qtRes.json()).document.id;

    // Convert quotation -> Tax Invoice ($500 + $75 VAT = $575)
    const invRes = await salesDocsPost(
      makeReq('/api/sales/documents', 'POST', {
        action: 'CONVERT',
        sourceDocumentId: quotationId,
        targetDocType: 'TAX_INVOICE',
      })
    );
    expect(invRes.status).toBe(201);
    const invBody = await invRes.json();
    taxInvoiceId = invBody.document.id;
    expect(Number(invBody.document.totalForeign)).toBeCloseTo(575, 2);

    // Posted invoice immutability: PATCH and DELETE must return 403!
    const editPosted = await salesDocsPatch(
      makeReq('/api/sales/documents', 'PATCH', { id: taxInvoiceId, notes: 'Tamper' })
    );
    expect(editPosted.status).toBe(403);
    const delPosted = await salesDocsDelete(
      makeReq(`/api/sales/documents?id=${taxInvoiceId}`, 'DELETE')
    );
    expect(delPosted.status).toBe(403);

    // Receive Customer Payment ($575)
    const recRes = await receiptsPost(
      makeReq('/api/sales/receipts', 'POST', {
        customerId,
        paymentDate: '2026-12-09',
        bankAccountId,
        paymentMethod: 'BANK_TRANSFER',
        currencyCode: 'USD',
        amountForeign: 575,
        reference: 'REC-CUST-01',
        allocations: [{ salesDocumentId: taxInvoiceId, amountForeign: 575 }],
      })
    );
    expect(recRes.status).toBe(201);

    const paidDoc = await prisma.salesDocument.findUniqueOrThrow({ where: { id: taxInvoiceId } });
    expect(paidDoc.status).toBe('PAID');
    expect(toNum(paidDoc.balanceForeign)).toBe(0);
  });

  it('Accounts Step 9-20: Expense, Journal Reversal, Credit Note, Bank Recon, Balanced Financials & VAT Report', async () => {
    // 9. Operating Expense ($100 + 15% VAT = $115)
    const expRes = await expensesPost(
      makeReq('/api/expenses', 'POST', {
        expenseDate: '2026-12-10',
        branchId,
        accountId: customGlId,
        bankAccountId,
        payee: 'Zim Legal Services',
        description: 'Company tax return filing',
        currencyCode: 'USD',
        subtotal: 100,
        taxRate: 15,
        paymentMethod: 'BANK_TRANSFER',
        reference: 'EXP-01',
      })
    );
    expect(expRes.status).toBe(201);

    // Once customGlId has journal history, deleting it must fail (409)
    const delUsedGl = await accountsDelete(
      makeReq(`/api/accounting/accounts?id=${customGlId}`, 'DELETE')
    );
    expect(delUsedGl.status).toBe(409);

    // 10. Manual Journal + Reversal
    const jnlRes = await journalsPost(
      makeReq('/api/accounting/journals', 'POST', {
        action: 'POST',
        entryDate: '2026-12-11',
        reference: 'JNL-ACCRUAL',
        description: 'Accrued courier fee',
        currencyCode: 'USD',
        lines: [
          { accountId: expenseGlId, debitForeign: 200, creditForeign: 0 },
          { accountId: bankGlId, debitForeign: 0, creditForeign: 200 },
        ],
      })
    );
    expect(jnlRes.status).toBe(201);
    const jnlId = (await jnlRes.json()).entry.id;

    const revRes = await journalsPost(
      makeReq('/api/accounting/journals', 'POST', {
        action: 'REVERSE',
        journalEntryId: jnlId,
        reason: 'Entered in error',
      })
    );
    expect([200, 201]).toContain(revRes.status);

    // 11. Partial Credit Note (return 1 FIFO panel, restockItems = true)
    const cnRes = await salesDocsPost(
      makeReq('/api/sales/documents', 'POST', {
        docType: 'CREDIT_NOTE',
        docDate: '2026-12-12',
        branchId,
        warehouseId,
        customerId,
        sourceDocumentId: taxInvoiceId,
        reason: 'Damaged outer carton returned',
        restockItems: true,
        currencyCode: 'USD',
        pricingMode: 'EXCLUSIVE',
        postImmediately: true,
        lines: [
          {
            productId: fifoProductId,
            itemCode: 'PNL-FIFO',
            description: '550W Solar Panel (FIFO)',
            qty: 1,
            unitPriceForeign: 100,
            taxRate: 15,
          },
        ],
      })
    );
    expect(cnRes.status).toBe(201);

    // Verify FIFO stock moved: 30 - 5 (invoice) + 1 (credit note) = 26
    const slNow = await prisma.stockLevel.findUniqueOrThrow({
      where: { productId_warehouseId: { productId: fifoProductId, warehouseId } },
    });
    expect(toNum(slNow.onHand)).toBe(26);

    // 12. Bank Reconciliation
    const stmtAdd = await bankingPost(
      makeReq('/api/accounting/banking', 'POST', {
        action: 'ADD_STATEMENT_LINE',
        bankAccountId,
        txDate: '2026-12-09',
        description: 'EFT Customer Payment REC-CUST-01',
        reference: 'REC-CUST-01',
        amount: 575,
      })
    );
    expect(stmtAdd.status).toBe(201);
    const stmtLineId = (await stmtAdd.json()).statementLine.id;

    const reconRes = await bankingPost(
      makeReq('/api/accounting/banking', 'POST', {
        action: 'RECONCILE',
        statementLineId: stmtLineId,
      })
    );
    expect(reconRes.status).toBe(200);
    expect((await reconRes.json()).statementLine.isReconciled).toBe(true);

    // 13. Financial Reports & Accounting Equation Check (Assets = Liabilities + Equity)
    const finRes = await financialsGet(makeReq('/api/reports/financials?from=2026-01-01&to=2026-12-31'));
    expect(finRes.status).toBe(200);
    const fin = await finRes.json();

    expect(
      Math.abs(fin.trialBalance.totals.debit - fin.trialBalance.totals.credit)
    ).toBeLessThan(0.02);
    expect(fin.trialBalance.totals.debit).toBeGreaterThan(0);

    expect(
      Math.abs(fin.balanceSheet.totalAssets - fin.balanceSheet.totalLiabilitiesAndEquity)
    ).toBeLessThan(0.02);

    // Output VAT = 75 (invoice) - 15 (credit note) = 60
    expect(fin.vatReport.vatOutputTotal).toBeCloseTo(60, 2);
    // Input VAT = 90 (supplier invoice) + 15 (expense) = 105
    expect(fin.vatReport.vatInputTotal).toBeCloseTo(105, 2);
    expect(fin.vatReport.netVatPayable).toBeCloseTo(-45, 2);

    // Verify new operational reports (creditor-ageing, debtor-ageing, purchase-journal, stock-valuation)
    for (const rpt of ['creditor-ageing', 'debtor-ageing', 'purchase-journal', 'purchases-by-supplier', 'stock-valuation']) {
      const rRes = await opsReportsGet(
        makeReq(`/api/reports/operations?report=${rpt}&from=2026-01-01&to=2026-12-31`)
      );
      expect(rRes.status).toBe(200);
    }
  });

  it('263 POS End-to-End: Cashier permissions, Salesman restrictions, Split Tenders, Offline Idempotency, Concurrency Lock, Void, Refund & Shift SoD', async () => {
    // 1. Weak password must be rejected
    const weakRes = await usersPost(
      makeReq('/api/users', 'POST', {
        username: cashierUsername,
        email: `${cashierUsername}@263test.co.zw`,
        name: 'Audit Cashier',
        password: 'weak',
        role: 'CASHIER',
      })
    );
    expect(weakRes.status).toBe(400);

    // Create Cashier + Auditor
    const cashUserRes = await usersPost(
      makeReq('/api/users', 'POST', {
        username: cashierUsername,
        email: `${cashierUsername}@263test.co.zw`,
        name: 'Audit Cashier',
        password: cashierPassword,
        role: 'CASHIER',
        salesCode: 'SALES1',
      })
    );
    expect(cashUserRes.status).toBe(201);
    createdUserIds.push((await cashUserRes.json()).user.id);

    const salesPersonUsername = `auditsalesp_${suffix}`;
    const salesPersonPassword = 'SalesP@Password2026!';
    const spRes = await usersPost(
      makeReq('/api/users', 'POST', {
        username: salesPersonUsername,
        email: `${salesPersonUsername}@263test.co.zw`,
        name: 'Tatenda Salesperson',
        password: salesPersonPassword,
        role: 'SALESPERSON',
        salesCode: 'SALES2',
      })
    );
    expect(spRes.status).toBe(201);
    createdUserIds.push((await spRes.json()).user.id);

    const audUserRes = await usersPost(
      makeReq('/api/users', 'POST', {
        username: auditorUsername,
        email: `${auditorUsername}@263test.co.zw`,
        name: 'Audit Auditor',
        password: auditorPassword,
        role: 'AUDITOR',
      })
    );
    expect(audUserRes.status).toBe(201);
    createdUserIds.push((await audUserRes.json()).user.id);

    // Restrict wacProductId from SALES1 via manager
    const restRes = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'SAVE_SALESMAN_SETTINGS',
        salesmanSettings: {
          SALES1: {
            name: 'Cashier One',
            restrictedProductIds: [wacProductId],
          },
        },
      })
    );
    expect(restRes.status).toBe(200);

    // 2b. Verify a Salesperson logs in using password-only (no username/company required!) AND via email/Gmail + company lookup autofill
    const spEmail = `${salesPersonUsername}@gmail.com`;
    await prisma.user.update({ where: { username: salesPersonUsername }, data: { email: spEmail } });

    const pwdOnlyLogin = await loginPost(
      makeReq('/api/auth/login', 'POST', { password: salesPersonPassword })
    );
    expect(pwdOnlyLogin.status).toBe(200);
    const pwdOnlyData = await pwdOnlyLogin.json();
    expect(pwdOnlyData.user.username).toBe(salesPersonUsername);
    expect(pwdOnlyData.user.salesCode).toBe('SALES2');

    const lkpRes = await lookupGet(makeReq(`/api/auth/lookup?identifier=${encodeURIComponent(spEmail)}`));
    expect(lkpRes.status).toBe(200);
    const lkpData = await lkpRes.json();
    expect(lkpData.found).toBe(true);
    expect(lkpData.companies[0].name).toContain('Audit Corp A');

    const spLogin = await loginAs(spEmail, salesPersonPassword);
    expect(spLogin.status).toBe(200);
    expect(spLogin.data.user.salesCode).toBe('SALES2');
    expect(spLogin.data.company.name).toContain('Audit Corp A');

    // 2. Switch to Cashier session
    const loginCashier = await loginAs(cashierUsername, cashierPassword);
    expect(loginCashier.status).toBe(200);

    // Cashier must be blocked from Inventory cost price visibility & Accounting journals
    const cashJnlTry = await journalsPost(
      makeReq('/api/accounting/journals', 'POST', {
        action: 'POST',
        entryDate: '2026-12-15',
        description: 'Unauthorized cashier journal',
        currencyCode: 'USD',
        lines: [
          { accountId: bankGlId, debitForeign: 10, creditForeign: 0 },
          { accountId: capitalGlId, debitForeign: 0, creditForeign: 10 },
        ],
      })
    );
    expect(cashJnlTry.status).toBe(403);

    const cashProds = await productsGet(makeReq('/api/inventory/products'));
    expect(cashProds.status).toBe(200);
    const prodData = await cashProds.json();
    // Cost prices must be redacted to 0 for Cashier
    expect(prodData.products[0].buyingPrice).toBe(0);
    expect(prodData.products[0].totalValuation).toBe(0);

    // 3. Cashier Opens Shift
    const shiftRes = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'OPEN_SHIFT',
        branchId,
        warehouseId,
        openingFloatBase: 200,
      })
    );
    expect(shiftRes.status).toBe(201);
    openShiftId = (await shiftRes.json()).shift.id;

    // Restricted item attempt must be blocked
    const blockedSale = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'SALE',
        shiftId: openShiftId,
        salesmanCode: 'SALES1',
        salesmanName: 'Cashier One',
        currencyCode: 'USD',
        pricingMode: 'INCLUSIVE',
        tenderedForeign: 345,
        lines: [{ productId: wacProductId, qty: 1, unitPriceForeign: 345, taxRate: 15 }],
        payments: [{ paymentMethod: 'CASH', amountForeign: 345 }],
      })
    );
    expect(blockedSale.status).toBe(400);

    // 4. Split-tender POS Sale (CASH + ECOCASH + ZIPIT + INNBUCKS + ONEMONEY + CARD)
    // 2 units * $115 incl = $230 total
    const splitRes = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'SALE',
        shiftId: openShiftId,
        customerId,
        salesmanCode: 'SALES1',
        salesmanName: 'Cashier One',
        currencyCode: 'USD',
        pricingMode: 'INCLUSIVE',
        tenderedForeign: 230,
        lines: [{ productId: fifoProductId, qty: 2, unitPriceForeign: 115, taxRate: 15 }],
        payments: [
          { paymentMethod: 'CASH', amountForeign: 50 },
          { paymentMethod: 'ECOCASH', amountForeign: 40, reference: 'ECO-123' },
          { paymentMethod: 'ZIPIT', amountForeign: 40, reference: 'ZIP-123' },
          { paymentMethod: 'INNBUCKS', amountForeign: 40, reference: 'INN-123' },
          { paymentMethod: 'ONEMONEY', amountForeign: 30, reference: 'ONE-123' },
          { paymentMethod: 'CARD', amountForeign: 30, reference: 'CRD-123' },
        ],
      })
    );
    expect(splitRes.status).toBe(201);
    const splitBody = await splitRes.json();
    posSaleId = splitBody.sale.id;
    expect(splitBody.sale.totalForeign).toBeCloseTo(230, 2);

    // Verify separate Cash (1000), Bank/Card/ZIPIT (1010), and Mobile Money Clearing (1030) GL postings
    const splitJournalLines = await prisma.journalLine.findMany({
      where: { journalEntryId: splitBody.sale.journalEntryId },
      include: { account: { select: { code: true, systemRole: true } } },
    });
    expect(Number(splitJournalLines.find((l) => l.account.systemRole === 'CASH_ON_HAND')?.debitBase ?? 0)).toBeCloseTo(50, 2);
    const bankDebits = splitJournalLines
      .filter((l) => l.account.systemRole === 'BANK_DEFAULT')
      .reduce((s, l) => s + Number(l.debitBase), 0);
    expect(bankDebits).toBeCloseTo(70, 2);
    const mobDebits = splitJournalLines
      .filter((l) => l.account.systemRole === 'MOBILE_MONEY_CLEARING')
      .reduce((s, l) => s + Number(l.debitBase), 0);
    expect(mobDebits).toBeCloseTo(110, 2);

    // 5. Offline Queue Sync + Duplicate Idempotency (1 qty @ $115)
    posOfflineTxId = `off_${suffix}_001`;
    const offlinePayload = {
      clientTxId: posOfflineTxId,
      shiftId: openShiftId,
      salesmanCode: 'SALES1',
      salesmanName: 'Cashier One',
      currencyCode: 'USD',
      pricingMode: 'INCLUSIVE' as const,
      tenderedForeign: 115,
      lines: [{ productId: fifoProductId, qty: 1, unitPriceForeign: 115, taxRate: 15 }],
      payments: [{ paymentMethod: 'CASH' as const, amountForeign: 115 }],
    };
    const sync1 = await posPost(
      makeReq('/api/pos', 'POST', { action: 'SYNC_OFFLINE', transactions: [offlinePayload] })
    );
    expect(sync1.status).toBe(200);
    const s1Results = (await sync1.json()).results;
    expect(s1Results[0].ok).toBe(true);
    expect(s1Results[0].deduplicated).toBeFalsy();

    // Replay same offline queue -> deduplicated, zero double stock deduction!
    const sync2 = await posPost(
      makeReq('/api/pos', 'POST', { action: 'SYNC_OFFLINE', transactions: [offlinePayload] })
    );
    expect(sync2.status).toBe(200);
    const s2Results = (await sync2.json()).results;
    expect(s2Results[0].ok).toBe(true);
    expect(s2Results[0].deduplicated).toBe(true);

    // Stock should be 26 - 2 - 1 = 23
    const slBeforeConcurrency = await prisma.stockLevel.findUniqueOrThrow({
      where: { productId_warehouseId: { productId: fifoProductId, warehouseId } },
    });
    expect(toNum(slBeforeConcurrency.onHand)).toBe(23);

    // 6. Concurrent row-level FOR UPDATE protection: 2 concurrent issues of 15 from 23 available -> one succeeds, one fails!
    const concurrentResults = await Promise.allSettled([
      prisma.$transaction((tx) =>
        issueStock(tx, {
          companyId,
          productId: fifoProductId,
          warehouseId,
          qty: 15,
          movementType: 'POS_OUT',
          referenceNumber: `CONC1-${suffix}`,
          sourceType: 'CONC_TEST',
          sourceId: 'c1',
          userId: createdUserIds[0],
        })
      ),
      prisma.$transaction((tx) =>
        issueStock(tx, {
          companyId,
          productId: fifoProductId,
          warehouseId,
          qty: 15,
          movementType: 'POS_OUT',
          referenceNumber: `CONC2-${suffix}`,
          sourceType: 'CONC_TEST',
          sourceId: 'c2',
          userId: createdUserIds[0],
        })
      ),
    ]);
    const fulfilled = concurrentResults.filter((r) => r.status === 'fulfilled').length;
    const rejected = concurrentResults.filter((r) => r.status === 'rejected').length;
    expect(fulfilled).toBe(1);
    expect(rejected).toBe(1);

    // Restore that test issue of 15 using receiveStock / adjustment so qty stays exact, OR check refund on posSaleId!
    // Stock is now 23 - 15 = 8; do Partial Refund of 1 unit from split sale -> stock moves 8 -> 9
    const refRes = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'REFUND',
        shiftId: openShiftId,
        originalSaleId: posSaleId,
        reason: 'Customer changed mind on 1 panel',
        lines: [{ productId: fifoProductId, qty: 1 }],
      })
    );
    expect(refRes.status).toBe(201);

    // 7. Supervisor VOIDs offline sale while shift is OPEN -> restocks & posts GL reversal
    await loginAs(ownerUsername, ownerPassword);
    const offlineSale = await prisma.posSale.findFirstOrThrow({
      where: { companyId, clientTxId: posOfflineTxId },
    });
    const voidRes = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'VOID',
        originalSaleId: offlineSale.id,
        reason: 'Supervisor test void',
      })
    );
    expect(voidRes.status).toBe(200);
    expect((await voidRes.json()).sale.status).toBe('VOIDED');

    // 8. Switch to Cashier -> Cash Paid Out ($20) & Close Shift -> Self-Approval SoD MUST reject (403)
    await loginAs(cashierUsername, cashierPassword);
    const paidOutRes = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'CASH_PAID_OUT',
        shiftId: openShiftId,
        amountBase: 20,
        reason: 'POS thermal rolls purchase',
        kind: 'PAID_OUT',
      })
    );
    expect([200, 201]).toContain(paidOutRes.status);

    const closeRes = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'CLOSE_SHIFT',
        shiftId: openShiftId,
        countedCashBase: 225, // variance triggers alert!
        notes: 'End of day Z-reading',
      })
    );
    expect(closeRes.status).toBe(200);

    // Cashier trying to approve own shift -> 403 Segregation of Duties!
    const selfApprove = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'APPROVE_SHIFT',
        shiftId: openShiftId,
      })
    );
    expect(selfApprove.status).toBe(403);

    // Switch back to Owner -> Supervisor APPROVE_SHIFT succeeds & closed-shift VOID is blocked (400)
    await loginAs(ownerUsername, ownerPassword);
    const mgrApprove = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'APPROVE_SHIFT',
        shiftId: openShiftId,
        notes: 'Count verified',
      })
    );
    expect(mgrApprove.status).toBe(200);

    const closedShiftVoid = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'VOID',
        originalSaleId: posSaleId,
        reason: 'Cannot void closed shift receipt',
      })
    );
    expect(closedShiftVoid.status).toBe(400);

    // Verify Daily POS & Sales reports & Dashboard succeed
    for (const rpt of ['daily-sales', 'daily-payments', 'daily-cashup', 'daily-cashiers']) {
      const r = await opsReportsGet(makeReq(`/api/reports/operations?report=${rpt}&from=2026-12-01&to=2026-12-31`));
      expect(r.status).toBe(200);
    }
    const salesDisc = await salesReportsGet(makeReq('/api/reports/sales?report=discounts&from=2026-12-01&to=2026-12-31'));
    expect(salesDisc.status).toBe(200);
    const dash = await dashboardGet(makeReq('/api/dashboard?preset=month'));
    expect(dash.status).toBe(200);
    const dashJson = await dash.json();
    expect(dashJson.salesSummary.salesCount).toBeGreaterThanOrEqual(1);
    expect(dashJson.operationsPulse).toBeDefined();
    expect(Array.isArray(dashJson.branches)).toBe(true);

    const health = await healthGet();
    expect(health.status).toBe(200);
    const healthJson = await health.json();
    expect(healthJson.ok).toBe(true);

    const searchRes = await searchGet(makeReq('/api/search?q=INV'));
    expect(searchRes.status).toBe(200);
    const searchJson = await searchRes.json();
    expect(Array.isArray(searchJson.results)).toBe(true);
  }, 30000);

  it('Security Audit & POS-to-Accounts Integration Bridge: Auditor read-only, Closed period failed sync -> Retry recovery, Reconciliation, Backups & Lockout', async () => {
    // 1. Auditor cannot create journal or invoice or POS sale
    await loginAs(auditorUsername, auditorPassword);
    const audFin = await financialsGet(makeReq('/api/reports/financials'));
    expect(audFin.status).toBe(200);
    const audJnl = await journalsPost(
      makeReq('/api/accounting/journals', 'POST', {
        action: 'POST',
        entryDate: '2026-12-15',
        description: 'Auditor attempt',
        currencyCode: 'USD',
        lines: [
          { accountId: bankGlId, debitForeign: 50, creditForeign: 0 },
          { accountId: capitalGlId, debitForeign: 0, creditForeign: 50 },
        ],
      })
    );
    expect(audJnl.status).toBe(403);

    // 2. Owner locks period -> journal AND POS bridge sale inside closed period fail -> Failed PosIntegrationEvent logged -> Reopen period -> Safe Retry!
    await loginAs(ownerUsername, ownerPassword);
    const lockRes = await periodsPatch(
      makeReq('/api/accounting/periods', 'PATCH', { periodId: fyPeriodId, status: 'CLOSED' })
    );
    expect(lockRes.status).toBe(200);

    const closedPost = await journalsPost(
      makeReq('/api/accounting/journals', 'POST', {
        action: 'POST',
        entryDate: '2026-12-15',
        description: 'Closed period attempt',
        currencyCode: 'USD',
        lines: [
          { accountId: bankGlId, debitForeign: 50, creditForeign: 0 },
          { accountId: capitalGlId, debitForeign: 0, creditForeign: 50 },
        ],
      })
    );
    expect(closedPost.status).toBe(400);

    const shift2Res = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'OPEN_SHIFT',
        branchId,
        warehouseId,
        openingFloatBase: 100,
      })
    );
    expect(shift2Res.status).toBe(201);
    const shift2Id = (await shift2Res.json()).shift.id;

    const failClientTxId = `int_fail_${suffix}`;
    const bridgeFail = await integrationsPost(
      makeReq('/api/integrations/pos', 'POST', {
        action: 'POST_POS_TRANSACTION',
        sale: {
          clientTxId: failClientTxId,
          shiftId: shift2Id,
          customerId,
          salesmanCode: 'SALES2',
          salesmanName: 'Supervisor',
          currencyCode: 'USD',
          pricingMode: 'INCLUSIVE',
          tenderedForeign: 115,
          lines: [{ productId: fifoProductId, qty: 1, unitPriceForeign: 115, taxRate: 15 }],
          payments: [{ paymentMethod: 'ECOCASH', amountForeign: 115, reference: 'ECO-RETRY-1' }],
        },
      })
    );
    expect(bridgeFail.status).toBe(400);

    const failedEv = await prisma.posIntegrationEvent.findUniqueOrThrow({
      where: { companyId_clientTxId: { companyId, clientTxId: failClientTxId } },
    });
    expect(failedEv.status).toBe('FAILED');
    expect(failedEv.lastError).toMatch(/closed/i);

    const unlockRes = await periodsPatch(
      makeReq('/api/accounting/periods', 'PATCH', { periodId: fyPeriodId, status: 'OPEN' })
    );
    expect(unlockRes.status).toBe(200);

    // Safe Retry now succeeds once period is reopened!
    const retry1 = await integrationsPost(
      makeReq('/api/integrations/pos', 'POST', {
        action: 'RETRY_EVENT',
        eventId: failedEv.id,
      })
    );
    expect(retry1.status).toBe(200);
    const retry1Data = await retry1.json();
    expect(retry1Data.ok).toBe(true);
    expect(retry1Data.sale.receiptNumber).toBeTruthy();

    // Second retry / duplicate submission is blocked safely without double posting
    const retry2 = await integrationsPost(
      makeReq('/api/integrations/pos', 'POST', {
        action: 'RETRY_EVENT',
        eventId: failedEv.id,
      })
    );
    expect(retry2.status).toBe(200);
    expect((await retry2.json()).deduplicated).toBe(true);

    // Reconciliation Backfill + Integration Dashboard verification: zero variance & zero unbalanced journals!
    const reconRun = await integrationsPost(
      makeReq('/api/integrations/pos', 'POST', { action: 'RECONCILE_BACKFILL' })
    );
    expect(reconRun.status).toBe(200);

    const intDash = await integrationsGet(
      makeReq('/api/integrations/pos?from=2026-01-01&to=2026-12-31')
    );
    expect(intDash.status).toBe(200);
    const intData = await intDash.json();
    // Expect exactly 1 FAILED event captured earlier when restricted item INV-WAC was blocked for SALES1
    expect(intData.summary.failedCount).toBe(1);
    const restrictedEv = (intData.events as { id: string; status: string; lastError: string | null }[]).find(
      (e) => e.status === 'FAILED'
    );
    expect(restrictedEv).toBeTruthy();
    expect(restrictedEv?.lastError).toMatch(/restricted/i);

    // Investigate and RESOLVE the captured integration error via authorised Manager/Owner
    const resolveRes = await integrationsPost(
      makeReq('/api/integrations/pos', 'POST', {
        action: 'RESOLVE_EVENT',
        eventId: restrictedEv!.id,
        resolutionNotes: 'Confirmed salesman restriction blocked restricted SKU at till; no stock or GL impact.',
      })
    );
    expect(resolveRes.status).toBe(200);

    const intDashAfter = await integrationsGet(
      makeReq('/api/integrations/pos?from=2026-01-01&to=2026-12-31')
    );
    expect(intDashAfter.status).toBe(200);
    const intAfter = await intDashAfter.json();
    expect(intAfter.summary.failedCount).toBe(0);
    expect(intAfter.summary.resolvedCount).toBe(1);
    expect(intAfter.summary.unlinkedPosCount).toBe(0);
    expect(intAfter.summary.unbalancedJournalCount).toBe(0);
    expect(Math.abs(intAfter.summary.reconciliationVarianceBase)).toBeLessThan(0.02);
    expect(intAfter.summary.mobileMoneyTotalBase).toBeCloseTo(225, 2);
    expect(intAfter.summary.cashTotalBase).toBeCloseTo(-65, 2);
    expect(intAfter.summary.bankTotalBase).toBeCloseTo(70, 2);

    // 3. Notifications Center + Daily Summary trigger
    const notifGet = await notificationsGet(makeReq('/api/notifications'));
    expect(notifGet.status).toBe(200);
    const notifData = await notifGet.json();
    expect(Array.isArray(notifData.notifications)).toBe(true);
    const putDaily = await notificationsPut(
      makeReq('/api/notifications', 'PUT', { action: 'SEND_DAILY_SUMMARY' })
    );
    expect(putDaily.status).toBe(200);
    const markAll = await notificationsPatch(
      makeReq('/api/notifications', 'PATCH', { markAllRead: true })
    );
    expect(markAll.status).toBe(200);

    // 4. AES-256-GCM Encrypted Backup CREATE + RESTORE integrity check
    const bkCreate = await backupsPost(
      makeReq('/api/security/backups', 'POST', { action: 'CREATE', label: 'Pre-Year-End Audit Snapshot' })
    );
    expect(bkCreate.status).toBe(201);
    const backupId = (await bkCreate.json()).backup.id;

    const bkList = await backupsGet();
    expect(bkList.status).toBe(200);
    expect((await bkList.json()).health.encryption).toBe('AES-256-GCM');

    const bkRestore = await backupsPost(
      makeReq('/api/security/backups', 'POST', { action: 'RESTORE', backupId })
    );
    expect(bkRestore.status).toBe(200);

    // 4b. Multi-printer setup & restricted Salesman password-only login + assigned module enforcement
    const printerSave = await settingsPut(
      makeReq('/api/settings', 'PUT', {
        action: 'UPDATE_COMPANY',
        payload: {
          invoiceTemplateJson: {
            accentColor: '#EC008C',
            a4PrinterName: 'HP LaserJet Pro M404',
            posPrinterName: 'Epson TM-T20III (80mm)',
            posPaperSize: '80mm',
            a4PaperSize: 'A4',
            printCopies: 2,
            printMarginMm: 5,
            receiptFontScale: 'STANDARD',
            showLogoOnReceipt: true,
            showTaxBreakdown: true,
            printers: [
              {
                id: 'prt_pos_1',
                name: 'Epson TM-T20III (80mm)',
                role: 'POS',
                connection: 'USB_SYSTEM',
                paperSize: '80mm',
                copies: 1,
                isDefaultPos: true,
              },
              {
                id: 'prt_a4_1',
                name: 'HP LaserJet Pro M404',
                role: 'A4',
                connection: 'NETWORK_IP',
                address: '192.168.1.50:9100',
                paperSize: 'A4',
                copies: 2,
                isDefaultA4: true,
              },
            ],
          },
        },
      })
    );
    expect(printerSave.status).toBe(200);
    const settingsVerify = await (await settingsGet()).json();
    expect(settingsVerify.company.invoiceTemplateJson.printers).toHaveLength(2);
    expect(settingsVerify.company.invoiceTemplateJson.printMarginMm).toBe(5);

    const restrictedPwd = `RestrSales@${suffix}1!`;
    const restrictedCreate = await usersPost(
      makeReq('/api/users', 'POST', {
        username: `sales3_${suffix}`,
        name: 'Salesman Slot Three',
        password: restrictedPwd,
        role: 'SALESPERSON',
        salesCode: 'SALES3',
        moduleMatrix: {
          POS: { VIEW: true, CREATE: true, POST: true, PRINT: true },
          QUOTATIONS: { VIEW: true, CREATE: true, EDIT: true, PRINT: true },
          FINANCIAL_REPORTS: { VIEW: false },
          PURCHASES: { VIEW: false },
          SUPPLIER_ACCOUNTS: { VIEW: false },
          SYSTEM_SETTINGS: { VIEW: false },
        },
      })
    );
    expect(restrictedCreate.status).toBe(201);
    createdUserIds.push((await restrictedCreate.json()).user.id);

    const pwdLogin = await loginPost(makeReq('/api/auth/login', 'POST', { password: restrictedPwd }));
    expect(pwdLogin.status).toBe(200);
    const pwdUser = await pwdLogin.json();
    expect(pwdUser.user.salesCode).toBe('SALES3');
    expect((await suppliersGet(makeReq('/api/purchasing/suppliers'))).status).toBe(403);
    expect((await financialsGet(makeReq('/api/reports/financials'))).status).toBe(403);
    expect((await settingsGet()).status).toBe(403);

    // 5. Cross-company tenant isolation: Register Company B and verify postJournalEntry rejects Company A's GL account!
    const regB = await registerPost(
      makeReq('/api/auth/register', 'POST', {
        companyName: `Audit Corp B ${suffix}`,
        fullName: 'Audit Owner B',
        username: companyBUsername,
        email: `${companyBUsername}@263test.co.zw`,
        password: companyBPassword,
        baseCurrencyCode: 'USD',
      })
    );
    const bodyB = await regB.json();
    if (bodyB?.companyId) createdCompanyIds.push(bodyB.companyId);
    if (bodyB?.user?.id) createdUserIds.push(bodyB.user.id);
    expect(regB.status).toBe(201);
    companyBId = bodyB.companyId;

    const compBCapital = await prisma.account.findFirstOrThrow({
      where: { companyId: companyBId, code: '3000' },
    });

    await expect(
      prisma.$transaction((tx) =>
        postJournalEntry(tx, {
          companyId: companyBId,
          entryDate: new Date('2026-12-15'),
          description: 'Cross-tenant leak test',
          sourceType: 'MANUAL',
          lines: [
            { accountId: bankGlId, debitBase: 100, creditBase: 0 }, // belongs to Company A!
            { accountId: compBCapital.id, debitBase: 0, creditBase: 100 },
          ],
        })
      )
    ).rejects.toThrow(/company/i);

    // 6. Account lockout after repeated wrong passwords
    let lockedStatus = 0;
    for (let i = 0; i < 6; i++) {
      const attempt = await loginAs(companyBUsername, 'WrongPassword!999');
      lockedStatus = attempt.status;
      if (lockedStatus === 423) break;
    }
    expect(lockedStatus).toBe(423);
  }, 30000);

  it('Offline-First Sync, Multi-Device Revocation, Multi-Financial Years (2026->2027) & External Encrypted Backup/Restore', async () => {
    // Sign back into Company A (2026 database) as owner
    const reAuth = await loginAs(ownerUsername, ownerPassword, companyId);
    expect(reAuth.status).toBe(200);

    // 1. Register two devices: Desktop (PC-1) & Smartphone (Phone-2)
    const dev1Uid = `pc1-${suffix}`;
    const dev2Uid = `phone2-${suffix}`;
    const regDev1 = await devicesPost(
      makeReq('/api/devices', 'POST', {
        deviceUid: dev1Uid,
        deviceName: 'Accounts Desktop PC-1',
        platform: 'WINDOWS',
      })
    );
    expect(regDev1.status).toBe(201);

    const regDev2 = await devicesPost(
      makeReq('/api/devices', 'POST', {
        deviceUid: dev2Uid,
        deviceName: 'Manager iPhone-2',
        platform: 'IOS',
      })
    );
    expect(regDev2.status).toBe(201);
    const dev2Id = (await regDev2.json()).device.id as string;

    // 2. Concurrent offline batch from Phone-2: Create Customer + Linked Invoice offline, then test Duplicate Replay + Stock Conflict
    const offCustTx = `cust-tx-${suffix}`;
    const offInvTx = `inv-tx-${suffix}`;
    const offConflictTx = `conflict-tx-${suffix}`;

    const syncBatch1 = await syncPost(
      makeReq('/api/sync', 'POST', {
        action: 'SYNC_BATCH',
        deviceUid: dev2Uid,
        deviceName: 'Manager iPhone-2',
        platform: 'IOS',
        records: [
          {
            clientTxId: offCustTx,
            localTempId: 'local-cust-temp-1',
            entityType: 'CUSTOMER',
            action: 'CREATE',
            payload: {
              code: `OFF-${suffix}`.toUpperCase(),
              name: 'Offline Harare Trading Ltd',
              currencyCode: 'USD',
              creditLimit: 5000,
              paymentTermsDays: 30,
            },
            clientCreatedAt: '2026-12-17T08:00:00.000Z',
          },
          {
            clientTxId: offInvTx,
            entityType: 'SALES_DOC',
            action: 'CREATE',
            payload: {
              docType: 'TAX_INVOICE',
              docDate: '2026-12-17',
              branchId,
              warehouseId,
              customerId: 'local-cust-temp-1',
              currencyCode: 'USD',
              pricingMode: 'EXCLUSIVE',
              postImmediately: true,
              lines: [
                {
                  productId: wacProductId,
                  itemCode: 'AUD-INV',
                  description: '5kVA Hybrid Inverter (Offline Sync)',
                  qty: 1,
                  unitPriceForeign: 850,
                  taxRate: 15,
                },
              ],
            },
            clientCreatedAt: '2026-12-17T08:05:00.000Z',
          },
        ],
      })
    );
    expect(syncBatch1.status).toBe(200);
    const syncBody1 = await syncBatch1.json();
    expect(syncBody1.summary.syncedCount).toBe(2);
    expect(syncBody1.idMap['local-cust-temp-1']).toBeDefined();
    const syncedInvNumber = syncBody1.results[1].serverDocNumber as string;
    expect(syncedInvNumber).toMatch(/^[A-Z]{2}I\d{5}$/);

    // Replaying exact same clientTxId batch must be idempotent (DUPLICATE_SKIPPED — never creates a 2nd invoice)
    const replayRes = await syncPost(
      makeReq('/api/sync', 'POST', {
        action: 'SYNC_BATCH',
        deviceUid: dev1Uid,
        deviceName: 'Accounts Desktop PC-1',
        platform: 'WINDOWS',
        records: [
          {
            clientTxId: offInvTx,
            entityType: 'SALES_DOC',
            action: 'CREATE',
            payload: { docType: 'TAX_INVOICE' },
          },
        ],
      })
    );
    expect(replayRes.status).toBe(200);
    const replayBody = await replayRes.json();
    expect(replayBody.results[0].status).toBe('DUPLICATE_SKIPPED');

    // Stock conflict on concurrent offline sale for 9,999 units (must return CONFLICT, never silently overwrite/negate)
    const conflictRes = await syncPost(
      makeReq('/api/sync', 'POST', {
        action: 'SYNC_BATCH',
        deviceUid: dev2Uid,
        records: [
          {
            clientTxId: offConflictTx,
            entityType: 'SALES_DOC',
            action: 'CREATE',
            payload: {
              docType: 'TAX_INVOICE',
              docDate: '2026-12-17',
              branchId,
              warehouseId,
              customerId,
              currencyCode: 'USD',
              pricingMode: 'EXCLUSIVE',
              postImmediately: true,
              lines: [
                {
                  productId: fifoProductId,
                  itemCode: 'AUD-PAN',
                  description: '550W Solar Panel',
                  qty: 9999,
                  unitPriceForeign: 0.01,
                  taxRate: 15,
                },
              ],
            },
          },
        ],
      })
    );
    expect(conflictRes.status).toBe(200);
    const conflictBody = await conflictRes.json();
    expect(conflictBody.results[0].status).toBe('CONFLICT');

    // Pull full offline snapshot from GET /api/sync
    const snapRes = await syncGet(makeReq(`/api/sync?deviceUid=${dev1Uid}`));
    expect(snapRes.status).toBe(200);
    const snap = await snapRes.json();
    expect(snap.products.length).toBeGreaterThanOrEqual(2);
    expect(snap.customers.some((c: { code: string }) => c.code === `OFF-${suffix}`.toUpperCase())).toBe(true);

    // 3. Revoke Manager iPhone-2 & confirm subsequent sync from revoked device is blocked (401/403)
    hoisted.cookieJar.set('sb263_device_uid', dev1Uid);
    const revokeRes = await devicesPatch(
      makeReq('/api/devices', 'PATCH', { id: dev2Id, status: 'REVOKED' })
    );
    expect(revokeRes.status).toBe(200);

    hoisted.cookieJar.set('sb263_device_uid', dev2Uid);
    const revokedSyncAttempt = await syncPost(
      makeReq('/api/sync', 'POST', {
        action: 'SYNC_BATCH',
        deviceUid: dev2Uid,
        records: [],
      })
    );
    expect([401, 403]).toContain(revokedSyncAttempt.status);
    hoisted.cookieJar.set('sb263_device_uid', dev1Uid);

    // Confirm devices list shows ACTIVE PC-1 and REVOKED Phone-2
    const devListRes = await devicesGet();
    expect(devListRes.status).toBe(200);
    const devList = await devListRes.json();
    expect(devList.devices.some((d: { deviceUid: string; status: string }) => d.deviceUid === dev2Uid && d.status === 'REVOKED')).toBe(true);

    // 4. Create New Financial Year Database (2027) with Opening Balances & preserve 2026 intact
    const count2026Before = await prisma.salesDocument.count({ where: { companyId } });
    const create2027Res = await fyPost(
      makeReq('/api/fiscal-years', 'POST', {
        action: 'CREATE_YEAR',
        fiscalYear: 2027,
        databaseName: `AuditCorp${suffix}2027`,
        setAsCurrent: true,
        transferOpeningBalances: true,
        transferStockOnHand: true,
        transferCustomerSupplierBalances: true,
      })
    );
    expect(create2027Res.status).toBe(201);
    const created2027 = await create2027Res.json();
    const company2027Id = created2027.company.id as string;
    createdCompanyIds.push(company2027Id);

    // Verify 2026 transactions remain 100% preserved & separate
    const count2026After = await prisma.salesDocument.count({ where: { companyId } });
    expect(count2026After).toBe(count2026Before);
    const count2027SalesDocs = await prisma.salesDocument.count({ where: { companyId: company2027Id } });
    expect(count2027SalesDocs).toBe(0);

    // Verify default password-only login opens the CURRENT FINANCIAL YEAR (2027) automatically
    const fyListRes = await fyGet();
    expect(fyListRes.status).toBe(200);
    const fyList = await fyListRes.json();
    expect(fyList.years.length).toBeGreaterThanOrEqual(2);

    // Switch back from 2027 to 2026 using SWITCH_YEAR
    const switchRes = await fyPost(
      makeReq('/api/fiscal-years', 'POST', {
        action: 'SWITCH_YEAR',
        targetCompanyId: companyId,
      })
    );
    expect(switchRes.status).toBe(200);
    expect((await switchRes.json()).companyId).toBe(companyId);

    // 5. Complete Multi-Year External Backup + SHA-256 Tamper Rejection + Explicit Admin Confirmation Restore
    const backupCreateRes = await backupsPost(
      makeReq('/api/security/backups', 'POST', {
        action: 'CREATE',
        scope: 'ALL_YEARS',
        label: 'USB Complete Multi-Year Test Backup',
      })
    );
    expect(backupCreateRes.status).toBe(201);
    const backupId = (await backupCreateRes.json()).backup.id as string;

    const exportRes = await backupsPost(
      makeReq('/api/security/backups', 'POST', { action: 'EXPORT', backupId })
    );
    expect(exportRes.status).toBe(200);
    const exported = await exportRes.json();
    expect(exported.filename).toContain('.sb263bak.json');
    expect(exported.encryptedBundle.backupScope).toBe('ALL_YEARS');

    // Verify external bundle cleanly
    const verifyExt = await backupsPost(
      makeReq('/api/security/backups', 'POST', {
        action: 'VERIFY_EXTERNAL',
        bundle: exported.encryptedBundle,
      })
    );
    expect(verifyExt.status).toBe(200);
    expect((await verifyExt.json()).verified).toBe(true);

    // Tampered SHA-256 checksum must be rejected (422)
    const tamperedBundle = {
      ...exported.encryptedBundle,
      checksumSha256: '0000000000000000tamperedchecksum0000000000000000',
    };
    const tamperRes = await backupsPost(
      makeReq('/api/security/backups', 'POST', {
        action: 'VERIFY_EXTERNAL',
        bundle: tamperedBundle,
      })
    );
    expect(tamperRes.status).toBe(422);

    // Restore without explicit administrator confirmation must be rejected (400)
    const unconfirmedRestore = await backupsPost(
      makeReq('/api/security/backups', 'POST', {
        action: 'RESTORE_EXTERNAL',
        bundle: exported.encryptedBundle,
        confirmOverwrite: false,
      })
    );
    expect(unconfirmedRestore.status).toBe(400);

    // Restore with confirmOverwrite: true succeeds with SHA-256 verification
    const confirmedRestore = await backupsPost(
      makeReq('/api/security/backups', 'POST', {
        action: 'RESTORE_EXTERNAL',
        bundle: exported.encryptedBundle,
        confirmOverwrite: true,
      })
    );
    expect(confirmedRestore.status).toBe(200);
    expect((await confirmedRestore.json()).checksumVerified).toBe(true);

    // 6. Edit Draft Quotation via PATCH /api/sales/documents & verify GET /api/pos returns posDocuments for Reprint/Edit
    const draftQuoteRes = await salesDocsPost(
      makeReq('/api/sales/documents', 'POST', {
        docType: 'QUOTATION',
        docDate: '2026-12-28',
        branchId,
        warehouseId,
        customerId,
        currencyCode: 'USD',
        pricingMode: 'INCLUSIVE',
        postImmediately: false,
        lines: [
          {
            productId: wacProductId,
            itemCode: 'AUD-INV',
            description: '5kVA Hybrid Inverter',
            qty: 1,
            unitPriceForeign: 850,
            taxRate: 15,
          },
        ],
      })
    );
    expect(draftQuoteRes.status).toBe(201);
    const draftDocId = (await draftQuoteRes.json()).document.id as string;

    const editDraftRes = await salesDocsPatch(
      makeReq('/api/sales/documents', 'PATCH', {
        id: draftDocId,
        action: 'UPDATE_DRAFT',
        lines: [
          {
            productId: wacProductId,
            itemCode: 'AUD-INV',
            description: '5kVA Hybrid Inverter (Updated Qty)',
            qty: 3,
            unitPriceForeign: 850,
            taxRate: 15,
          },
        ],
      })
    );
    expect(editDraftRes.status).toBe(200);
    const editedDoc = (await editDraftRes.json()).document;
    expect(Number(editedDoc.totalForeign)).toBeCloseTo(2550, 2);

    const posFetchRes = await posGet();
    expect(posFetchRes.status).toBe(200);
    const posFetchBody = await posFetchRes.json();
    expect(Array.isArray(posFetchBody.posDocuments)).toBe(true);
    expect(posFetchBody.posDocuments.some((d: { id: string }) => d.id === draftDocId)).toBe(true);
  }, 45000);

  it('Shop Hub, 30-Day Free Premium Trial, POP Requests & 24-Digit Admin License Codes', async () => {
    await loginAs(ownerUsername, ownerPassword, companyId);

    // 1. First-time business starts on a 30-day Free Premium Trial
    const getRes = await shopGet();
    expect(getRes.status).toBe(200);
    const getBody = await getRes.json();
    expect(getBody.support.helplineDisplay).toBe('0717761048');
    expect(getBody.support.email).toBe('263smartbooks@gmail.com');
    expect(getBody.company.shopJoinCode).toBeTruthy();
    expect(getBody.isOnTrial).toBe(true);
    expect(getBody.trialDaysLeft).toBeGreaterThanOrEqual(29);
    expect(getBody.plan.code).toBe('PREMIUM');
    expect(getBody.isPlatformAdmin).toBe(false);

    const freePlan = getBody.catalog.find((p: { code: string }) => p.code === 'FREE');
    const basicPlan = getBody.catalog.find((p: { code: string }) => p.code === 'BASIC');
    const bizPlan = getBody.catalog.find((p: { code: string }) => p.code === 'BUSINESS');
    const premPlan = getBody.catalog.find((p: { code: string }) => p.code === 'PREMIUM');
    expect(freePlan.limits.products).toBe(10);
    expect(basicPlan.monthlyPriceUsd).toBe(1.5);
    expect(basicPlan.yearlyPriceUsd).toBe(18);
    expect(basicPlan.limits.products).toBe(60);
    expect(bizPlan.monthlyPriceUsd).toBe(4.5);
    expect(bizPlan.yearlyPriceUsd).toBe(45);
    expect(bizPlan.limits.products).toBe(550);
    expect(bizPlan.limits.people).toBe(3);
    expect(premPlan.monthlyPriceUsd).toBe(9.5);
    expect(premPlan.yearlyPriceUsd).toBe(95);
    expect(premPlan.limits.products).toBeNull();

    // 2. Non-platform-admin customer MUST NOT be able to generate 24-digit license codes (403)
    const forbidGenRes = await shopPost(
      makeReq('/api/shop', 'POST', {
        action: 'GENERATE_LICENSE_KEY',
        planCode: 'BUSINESS',
        billingCycle: 'MONTHLY',
      })
    );
    expect(forbidGenRes.status).toBe(403);

    // 3. Submit Proof of Payment (POP) request to Admin
    const popRes = await shopPost(
      makeReq('/api/shop', 'POST', {
        action: 'SUBMIT_POP_REQUEST',
        planCode: 'PREMIUM',
        billingCycle: 'YEARLY',
        paymentMethod: 'ECOCASH',
        reference: 'MP261228.1500.TESTPOP',
        popNotes: 'Paid $95 via EcoCash',
      })
    );
    expect(popRes.status).toBe(201);
    const popId = (await popRes.json()).request.id as string;

    // 4. Update Money Plan, Reorder At, ZIMRA & ITF263 Tax Clearance
    const optRes = await shopPost(
      makeReq('/api/shop', 'POST', {
        action: 'UPDATE_SHOP_OPTIONS',
        defaultReorderLevel: 7,
        moneyPlanJson: { monthlySalesTarget: 25000, monthlyExpenseLimit: 8000, savingsReservePct: 12 },
        taxClearanceJson: { certificateNumber: 'ITF263-2026-8891', validUntil: '2026-12-31', holderTin: '200011223' },
        zimraConfigJson: { fiscalDeviceId: 'FD-263-001', bpNumber: '20009911', mode: 'FDMS_TEST' },
        zimraIntegrationMode: 'FDMS_TEST',
      })
    );
    expect(optRes.status).toBe(200);

    // 5. Switch to FREE plan without any license code -> succeeds (200), then quota blocks adding extra staff
    const switchFreeRes = await shopPost(
      makeReq('/api/shop', 'POST', {
        action: 'CHANGE_PLAN',
        planCode: 'FREE',
        billingCycle: 'MONTHLY',
      })
    );
    expect(switchFreeRes.status).toBe(200);

    const blockedUserRes = await usersPost(
      makeReq('/api/users', 'POST', {
        name: 'Extra Staff Blocked',
        username: `blocked-${Date.now()}`,
        email: `blocked-${Date.now()}@test.local`,
        password: 'Password123!',
        role: 'SALESPERSON',
      })
    );
    expect(blockedUserRes.status).toBe(403);

    // 6. Paid plan upgrade WITHOUT 24-digit license code MUST be rejected (403)
    const noCodeUpgradeRes = await shopPost(
      makeReq('/api/shop', 'POST', {
        action: 'CHANGE_PLAN',
        planCode: 'PREMIUM',
        billingCycle: 'YEARLY',
      })
    );
    expect(noCodeUpgradeRes.status).toBe(403);

    // 7. Strictly ONLY Percival's account (admin / percivalkufamusarira1@gmail.com) can generate 24-digit PIN keys;
    // even a SYSTEM_ADMIN on another shop gets 403!
    const otherSysAdmUser = await prisma.user.create({
      data: {
        username: `otheradm_${suffix}`,
        email: `otheradm_${suffix}@263test.co.zw`,
        name: 'Other System Admin',
        passwordHash: await (await import('bcryptjs')).default.hash('OtherAdm@2026!', 10),
      },
    });
    createdUserIds.push(otherSysAdmUser.id);
    await prisma.companyUser.create({
      data: {
        companyId: companyBId,
        userId: otherSysAdmUser.id,
        role: 'SYSTEM_ADMIN',
        permissions: {},
      },
    });
    await loginAs(`otheradm_${suffix}`, 'OtherAdm@2026!', companyBId);
    const otherAdminGenRes = await shopPost(
      makeReq('/api/shop', 'POST', {
        action: 'GENERATE_LICENSE_KEY',
        planCode: 'PREMIUM',
        billingCycle: 'YEARLY',
      })
    );
    expect(otherAdminGenRes.status).toBe(403);

    // Ensure platform admin account (`admin`) exists in local test DB, login and generate key
    const existingPlatformAdmin = await prisma.user.findUnique({ where: { username: 'admin' } });
    let createdTempAdmin = false;
    const tempAdminPass = 'PlatformAdm@2026!';
    const tempAdminHash = await (await import('bcryptjs')).default.hash(tempAdminPass, 10);
    const platAdmin =
      existingPlatformAdmin ??
      (await (async () => {
        createdTempAdmin = true;
        const u = await prisma.user.create({
          data: {
            username: 'admin',
            email: '263smartbooks@gmail.com',
            name: '263 Smartbooks Admin',
            passwordHash: tempAdminHash,
          },
        });
        await prisma.companyUser.create({
          data: {
            companyId: companyBId,
            userId: u.id,
            role: 'SYSTEM_ADMIN',
            permissions: {},
          },
        });
        return u;
      })());

    const origHash = platAdmin.passwordHash;
    if (!createdTempAdmin) {
      await prisma.user.update({ where: { id: platAdmin.id }, data: { passwordHash: tempAdminHash } });
    }
    try {
      await loginAs('admin', tempAdminPass);
      const genRes = await shopPost(
        makeReq('/api/shop', 'POST', {
          action: 'GENERATE_LICENSE_KEY',
          planCode: 'PREMIUM',
          billingCycle: 'YEARLY',
          issuedForLabel: 'Audit Corp A',
          popRequestId: popId,
        })
      );
      expect(genRes.status).toBe(201);
      const genBody = await genRes.json();
      const rawCode18 = genBody.licenseKey.code as string;
      const formattedCode18 = genBody.licenseKey.formattedCode as string;
      expect(rawCode18).toMatch(/^\d{18}$/);
      expect(formattedCode18).toMatch(/^\d{6}-\d{6}-\d{6}$/);

      // 8. Shop owner enters the formatted 18-digit PIN to activate PREMIUM YEARLY; reusing PIN is blocked (409)
      await loginAs(ownerUsername, ownerPassword, companyId);
      const redeemRes = await shopPost(
        makeReq('/api/shop', 'POST', {
          action: 'REDEEM_LICENSE_KEY',
          licenseCode: formattedCode18,
          expectedPlanCode: 'PREMIUM',
        })
      );
      expect(redeemRes.status).toBe(200);

      const reuseRes = await shopPost(
        makeReq('/api/shop', 'POST', {
          action: 'REDEEM_LICENSE_KEY',
          licenseCode: rawCode18,
          expectedPlanCode: 'PREMIUM',
        })
      );
      expect(reuseRes.status).toBe(409);

      const verifyRes = await shopGet();
      const verifyBody = await verifyRes.json();
      expect(verifyBody.plan.code).toBe('PREMIUM');
      expect(verifyBody.billingCycle).toBe('YEARLY');
      expect(verifyBody.activatedByLicense).toBe(true);
      expect(verifyBody.isOnTrial).toBe(false);
      expect(verifyBody.company.defaultReorderLevel).toBe(7);

      // 9. Quick simplified onboarding (email + password + business name only) & email/password login
      const quickEmail = `quick_${suffix}@gmail.com`;
      const quickPwd = 'Quick@Password2026!';
      const quickRegRes = await registerPost(
        makeReq('/api/auth/register', 'POST', {
          email: quickEmail,
          password: quickPwd,
          companyName: `Audit Corp Quick ${suffix}`,
          baseCurrencyCode: 'USD',
        })
      );
      expect(quickRegRes.status).toBe(201);
      const quickRegBody = await quickRegRes.json();
      createdCompanyIds.push(quickRegBody.companyId);
      createdUserIds.push(quickRegBody.user.id);

      // Platform Admin controls all shops: sees quickReg shop in allShops, can switch into it, suspend & reactivate it
      await loginAs('admin', tempAdminPass);
      const adminShopView = await shopGet();
      expect(adminShopView.status).toBe(200);
      const adminShopBody = await adminShopView.json();
      expect(adminShopBody.allShops.some((s: { id: string }) => s.id === quickRegBody.companyId)).toBe(true);

      const switchRes = await shopPost(
        makeReq('/api/shop', 'POST', {
          action: 'ADMIN_CONTROL_SHOP',
          targetCompanyId: quickRegBody.companyId,
          operation: 'SWITCH_INTO_SHOP',
        })
      );
      expect(switchRes.status).toBe(200);

      const suspendRes = await shopPost(
        makeReq('/api/shop', 'POST', {
          action: 'ADMIN_CONTROL_SHOP',
          targetCompanyId: companyId,
          operation: 'SUSPEND',
          reason: 'Verification check',
        })
      );
      expect(suspendRes.status).toBe(200);

      const blockedSuspLogin = await loginAs(ownerUsername, ownerPassword, companyId);
      expect(blockedSuspLogin.status).toBe(403);

      const reactivateRes = await shopPost(
        makeReq('/api/shop', 'POST', {
          action: 'ADMIN_CONTROL_SHOP',
          targetCompanyId: companyId,
          operation: 'ACTIVATE',
        })
      );
      expect(reactivateRes.status).toBe(200);

      // Confirm unverified shop cannot bypass login, and once verified logs in cleanly
      const blockedQuick = await loginAs(quickEmail, quickPwd);
      expect(blockedQuick.status).toBe(403);
      await prisma.user.update({
        where: { id: quickRegBody.user.id },
        data: { emailVerifiedAt: new Date(), emailVerifyTokenHash: null, emailVerifyExpiresAt: null },
      });
      const quickLogin = await loginAs(quickEmail, quickPwd);
      expect(quickLogin.status).toBe(200);
      expect(quickLogin.data.companyId).toBe(quickRegBody.companyId);

      // Verify desktop installer embeds .ico shortcut launcher under cmd.exe limit
      const { GET: desktopInstallGet } = await import('@/app/api/install/desktop/route');
      const instRes = await desktopInstallGet(makeReq('/api/install/desktop?os=windows', 'GET'));
      expect(instRes.status).toBe(200);
      expect(instRes.headers.get('content-disposition')).toContain('Install-263smartbooks.cmd');
      const instText = await instRes.text();
      expect(instText).toContain('263smartbooks Desktop App');
      expect(instText).toContain('-EncodedCommand');
      expect(instText).toContain('::SB_ICO_START');
      const psLine = instText.split(/\r?\n/).find((l) => l.includes('-EncodedCommand')) || '';
      expect(psLine.length).toBeLessThan(7000);

      // Clean up generated license key
      await prisma.planLicenseKey.deleteMany({ where: { id: genBody.licenseKey.id } }).catch(() => {});
    } finally {
      if (createdTempAdmin) {
        await prisma.companyUser.deleteMany({ where: { userId: platAdmin.id } }).catch(() => {});
        await prisma.user.delete({ where: { id: platAdmin.id } }).catch(() => {});
      } else {
        await prisma.user.update({ where: { id: platAdmin.id }, data: { passwordHash: origHash } }).catch(() => {});
      }
    }
  }, 45000);

  it('263 Smart Books Master Upgrades: Shared 2-letter sequence, Card Swipe Ref, Admin-Only Price/Discount, Trial+PIN Stacking, Customer Delete & Secured Company Control', async () => {
    const ownerRes = await loginAs(ownerUsername, ownerPassword, companyId);
    expect(ownerRes.status).toBe(200);

    // 1. 2-letter prefix sequential numbering shared across 263 Accounts and 263 POS
    const q1 = await salesDocsPost(
      makeReq('/api/sales/documents', 'POST', {
        docType: 'QUOTATION',
        docDate: '2026-12-28',
        branchId,
        warehouseId,
        customerId,
        salesCode: 'SALES2',
        currencyCode: 'USD',
        pricingMode: 'INCLUSIVE',
        postImmediately: false,
        lines: [{ productId: fifoProductId, itemCode: 'PNL-FIFO', description: '550W Solar Panel (FIFO)', qty: 1, unitPriceForeign: 115, discountPct: 0, taxRate: 15 }],
      })
    );
    expect(q1.status).toBe(201);
    const q1Doc = (await q1.json()).document;
    // "Audit Corp A..." -> "ACQ00..."
    expect(q1Doc.docNumber).toMatch(/^[A-Z]{2}Q\d{5}$/);

    // 2. Cashier non-admin checks: Card without swipe receipt ref rejected; Price override & Discount rejected (403)
    await loginAs(cashierUsername, cashierPassword, companyId);
    const shiftOpenRes = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'OPEN_SHIFT',
        branchId,
        warehouseId,
        openingFloatBase: 100,
      })
    );
    expect(shiftOpenRes.status).toBe(201);
    const tempShiftId = (await shiftOpenRes.json()).shift.id;

    const cardNoRef = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'SALE',
        shiftId: tempShiftId,
        salesmanCode: 'SALES1',
        currencyCode: 'USD',
        pricingMode: 'INCLUSIVE',
        tenderedForeign: 115,
        lines: [{ productId: fifoProductId, qty: 1, unitPriceForeign: 115, taxRate: 15 }],
        payments: [{ paymentMethod: 'CARD', amountForeign: 115 }],
      })
    );
    expect(cardNoRef.status).toBe(400);

    const cashierDiscountTry = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'SALE',
        shiftId: tempShiftId,
        salesmanCode: 'SALES1',
        currencyCode: 'USD',
        pricingMode: 'INCLUSIVE',
        overallDiscountPct: 10,
        tenderedForeign: 103.5,
        lines: [{ productId: fifoProductId, qty: 1, unitPriceForeign: 115, discountPct: 10, taxRate: 15 }],
        payments: [{ paymentMethod: 'CASH', amountForeign: 103.5 }],
      })
    );
    expect(cashierDiscountTry.status).toBe(400);

    const cashierPriceOverrideTry = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'SALE',
        shiftId: tempShiftId,
        salesmanCode: 'SALES1',
        currencyCode: 'USD',
        pricingMode: 'INCLUSIVE',
        tenderedForeign: 50,
        lines: [{ productId: fifoProductId, qty: 1, unitPriceForeign: 50, taxRate: 15 }],
        payments: [{ paymentMethod: 'CASH', amountForeign: 50 }],
      })
    );
    expect(cashierPriceOverrideTry.status).toBe(400);

    // 3. Customer Create -> Delete (for owner) + Email Document audit endpoint
    await loginAs(ownerUsername, ownerPassword, companyId);
    const disposableCustRes = await customersPost(
      makeReq('/api/sales/customers', 'POST', {
        code: `DELCUST-${suffix}`,
        name: 'Temp Delete Customer',
        currencyCode: 'USD',
        creditLimit: 500,
      })
    );
    expect(disposableCustRes.status).toBe(201);
    const disposableCustId = (await disposableCustRes.json()).customer.id;

    const delCustRes = await customersDelete(
      makeReq(`/api/sales/customers?id=${encodeURIComponent(disposableCustId)}`, 'DELETE')
    );
    expect(delCustRes.status).toBe(200);
    expect((await delCustRes.json()).deleted).toBe(true);

    const emailRes = await emailDocPost(
      makeReq('/api/documents/email', 'POST', {
        toEmail: 'customer@example.com',
        docNumber: q1Doc.docNumber,
        docType: 'QUOTATION',
        totalFormatted: '$115.00',
        customerName: 'Audit Customer',
      })
    );
    expect(emailRes.status).toBe(200);
    expect((await emailRes.json()).mailtoFallback).toContain('mailto:');

    // 4. Register new shop with startingPlan, stack a 30-day PAID key on top of trial, then delete cleanly via Platform Admin Security Code
    const { resolveEffectivePlanState } = await import('@/lib/plans');
    const trialStart = new Date();
    const trialEnd = new Date(trialStart.getTime() + 20 * 86_400_000);
    const stackedLicenseEnd = new Date(trialEnd.getTime() + 30 * 86_400_000);
    const stackedState = resolveEffectivePlanState({
      planCode: 'BUSINESS',
      planBillingCycle: 'MONTHLY',
      planTrialEndsAt: trialEnd,
      planActivatedByLicense: true,
      planLicenseExpiresAt: stackedLicenseEnd,
    });
    expect(stackedState.isOnTrial).toBe(true);
    expect(stackedState.stackedPaidAfterTrial).toBe(true);
    expect(stackedState.licenseDaysLeft).toBeGreaterThanOrEqual(49);

    const scratchEmail = `scratch_${suffix}@263test.co.zw`;
    const scratchRegRes = await registerPost(
      makeReq('/api/auth/register', 'POST', {
        email: scratchEmail,
        password: 'Scratch@Password2026!',
        companyName: `Print Circuit ${suffix}`,
        baseCurrencyCode: 'USD',
        startingPlan: 'TRIAL_30D',
      })
    );
    expect(scratchRegRes.status).toBe(201);
    const scratchBody = await scratchRegRes.json();
    createdCompanyIds.push(scratchBody.companyId);
    createdUserIds.push(scratchBody.user.id);

    // Ensure platform admin account exists temporarily if needed for Secured Company Delete test
    const existingAdmin = await prisma.user.findUnique({ where: { username: 'admin' } });
    let createdAdminHere = false;
    const origAdminHash = existingAdmin?.passwordHash ?? '';
    const admPass = 'PlatSec@2026!';
    const admHash = await (await import('bcryptjs')).default.hash(admPass, 10);
    const admUser = existingAdmin
      ? await prisma.user.update({ where: { id: existingAdmin.id }, data: { passwordHash: admHash } })
      : await (async () => {
          createdAdminHere = true;
          const u = await prisma.user.create({
            data: {
              username: 'admin',
              email: '263smartbooks@gmail.com',
              name: '263 Smartbooks Admin',
              passwordHash: admHash,
            },
          });
          await prisma.companyUser.create({
            data: { companyId: companyBId, userId: u.id, role: 'SYSTEM_ADMIN', permissions: {} },
          });
          return u;
        })();

    try {
      await loginAs('admin', admPass);
      const secReqRes = await shopPost(
        makeReq('/api/shop', 'POST', {
          action: 'REQUEST_COMPANY_SECURITY_CODE',
          targetCompanyId: scratchBody.companyId,
          operation: 'DELETE_COMPANY',
          adminPassword: admPass,
        })
      );
      expect(secReqRes.status).toBe(200);

      // Bad security code must fail (403)
      const badDelRes = await shopPost(
        makeReq('/api/shop', 'POST', {
          action: 'ADMIN_DELETE_COMPANY_SECURED',
          targetCompanyId: scratchBody.companyId,
          adminPassword: admPass,
          approvalCode: '000000',
        })
      );
      expect(badDelRes.status).toBe(403);

      // Extract issued 6-digit approval code from Admin Notification and delete scratch company cleanly
      const secNotif = await prisma.notification.findFirst({
        where: { entityType: 'CompanySecurityApproval', entityId: scratchBody.companyId },
        orderBy: { createdAt: 'desc' },
      });
      const codeMatch = secNotif?.message?.match(/:\s*(\d{6})\b/);
      expect(codeMatch?.[1]).toBeDefined();
      const goodDelRes = await shopPost(
        makeReq('/api/shop', 'POST', {
          action: 'ADMIN_DELETE_COMPANY_SECURED',
          targetCompanyId: scratchBody.companyId,
          adminPassword: admPass,
          approvalCode: codeMatch![1],
        })
      );
      expect(goodDelRes.status).toBe(200);
    } finally {
      if (createdAdminHere) {
        await prisma.companyUser.deleteMany({ where: { userId: admUser.id } }).catch(() => {});
        await prisma.user.delete({ where: { id: admUser.id } }).catch(() => {});
      } else {
        await prisma.user.update({ where: { id: admUser.id }, data: { passwordHash: origAdminHash } }).catch(() => {});
      }
    }
  }, 45000);

  it('First-time Shop Registration enforces Email Verification (no bypass) & verifies via link or code', async () => {
    hoisted.cookieJar.clear();
    const uniq = Date.now().toString(36);
    const verifyEmail = `verify-${uniq}@example.com`;
    const regPassword = 'VerifyShop@2026!';
    const regRes = await registerPost(
      makeReq('/api/auth/register', 'POST', {
        email: verifyEmail,
        password: regPassword,
        companyName: `Verify Shop ${uniq}`,
        baseCurrencyCode: 'USD',
        startingPlan: 'TRIAL_30D',
      })
    );
    expect(regRes.status).toBe(201);
    const regBody = await regRes.json();
    expect(regBody.requiresEmailVerification).toBe(true);
    expect(regBody.confirmationEmailSentTo).toBe(verifyEmail);
    expect(regBody.emailVerification).toBeDefined();
    expect(regBody.emailVerification.expiresAt).toBeTruthy();

    try {
      // 0. Loophole check: registration must NOT issue a session cookie before verification
      expect(hoisted.cookieJar.get('sb263_session')).toBeUndefined();

      // 0b. Loophole check: CHECK_STATUS rejects unverified user with 403
      const unverifiedCheckRes = await verifyEmailPost(
        makeReq('/api/auth/verify-email', 'POST', {
          action: 'CHECK_STATUS',
          email: verifyEmail,
        })
      );
      expect(unverifiedCheckRes.status).toBe(403);
      const unverifiedCheckBody = await unverifiedCheckRes.json();
      expect(unverifiedCheckBody.verified).toBe(false);

      // 0c. Loophole check: Login is BLOCKED (403) until email is verified
      const blockedLoginRes = await loginPost(
        makeReq('/api/auth/login', 'POST', {
          identifier: verifyEmail,
          password: regPassword,
        })
      );
      expect(blockedLoginRes.status).toBe(403);
      const blockedLoginBody = await blockedLoginRes.json();
      expect(blockedLoginBody.needsEmailVerification).toBe(true);

      // 1. User row has verification hash & expiry populated, and is unverified initially
      const userBefore = await prisma.user.findUnique({ where: { id: regBody.user.id } });
      expect(userBefore?.emailVerifiedAt).toBeNull();
      expect(userBefore?.emailVerifyTokenHash).toContain(':');
      expect(userBefore?.emailVerifyExpiresAt).not.toBeNull();

      // 2. Resend verification rotates token cleanly
      const resendRes = await verifyEmailPost(
        makeReq('/api/auth/verify-email', 'POST', {
          action: 'RESEND',
          email: verifyEmail,
        })
      );
      expect(resendRes.status).toBe(200);
      const userAfterResend = await prisma.user.findUnique({ where: { id: regBody.user.id } });
      expect(userAfterResend?.emailVerifyTokenHash).toBeTruthy();
      expect(userAfterResend?.emailVerifyTokenHash).not.toBe(userBefore?.emailVerifyTokenHash);

      // 3. Invalid 6-digit code is rejected with 400
      const badCodeRes = await verifyEmailPost(
        makeReq('/api/auth/verify-email', 'POST', {
          action: 'VERIFY_CODE',
          email: verifyEmail,
          code: '000000',
        })
      );
      expect(badCodeRes.status).toBe(400);

      // 4. Verify via token link (GET /api/auth/verify-email?token=...&format=json)
      const { sha256Hex } = await import('@/lib/crypto');
      const testToken = `tok_${uniq}_1234567890abcdef`;
      const testCode = '492817';
      await prisma.user.update({
        where: { id: regBody.user.id },
        data: {
          emailVerifyTokenHash: `${sha256Hex(testToken)}:${sha256Hex(`${verifyEmail}:${testCode}`)}`,
          emailVerifyExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      });

      const linkVerifyRes = await verifyEmailGet(
        makeReq(`/api/auth/verify-email?token=${encodeURIComponent(testToken)}&format=json`, 'GET')
      );
      expect(linkVerifyRes.status).toBe(200);
      const linkBody = await linkVerifyRes.json();
      expect(linkBody.verified).toBe(true);
      expect(linkBody.email).toBe(verifyEmail);
      expect(hoisted.cookieJar.get('sb263_session')).toBeTruthy();

      const userVerified = await prisma.user.findUnique({ where: { id: regBody.user.id } });
      expect(userVerified?.emailVerifiedAt).not.toBeNull();
      expect(userVerified?.emailVerifyTokenHash).toBeNull();

      // 4b. CHECK_STATUS and login both succeed once verified
      const verifiedCheckRes = await verifyEmailPost(
        makeReq('/api/auth/verify-email', 'POST', {
          action: 'CHECK_STATUS',
          email: verifyEmail,
        })
      );
      expect(verifiedCheckRes.status).toBe(200);
      const allowedLoginRes = await loginPost(
        makeReq('/api/auth/login', 'POST', {
          identifier: verifyEmail,
          password: regPassword,
        })
      );
      expect(allowedLoginRes.status).toBe(200);

      // 5. Verify 6-digit code flow directly too (on unverified state)
      hoisted.cookieJar.clear();
      await prisma.user.update({
        where: { id: regBody.user.id },
        data: {
          emailVerifiedAt: null,
          emailVerifyTokenHash: `${sha256Hex(testToken)}:${sha256Hex(`${verifyEmail}:${testCode}`)}`,
          emailVerifyExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      });
      const codeVerifyRes = await verifyEmailPost(
        makeReq('/api/auth/verify-email', 'POST', {
          action: 'VERIFY_CODE',
          email: verifyEmail,
          code: testCode,
        })
      );
      expect(codeVerifyRes.status).toBe(200);
      const codeBody = await codeVerifyRes.json();
      expect(codeBody.verified).toBe(true);
      expect(hoisted.cookieJar.get('sb263_session')).toBeTruthy();
    } finally {
      await prisma.companyUser.deleteMany({ where: { companyId: regBody.companyId } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: regBody.user.id } }).catch(() => {});
      await prisma.company.deleteMany({ where: { id: regBody.companyId } }).catch(() => {});
    }
  }, 30000);

  it('Daily 5PM Sales Broadcast notifies signed-in companies & File Backup supports verifyMethod + includeImages', async () => {
    await loginAs(ownerUsername, ownerPassword, companyId);

    // 1. Test 5:00 PM Daily Sales Broadcast to signed-in company
    const { dispatchDaily5PmSalesMessages } = await import('@/lib/daily-sales-broadcast');
    const broadcast = await dispatchDaily5PmSalesMessages({
      targetCompanyId: companyId,
      forceEmailResend: false,
    });
    expect(broadcast.processedCompanies).toBe(1);
    expect(broadcast.results[0].companyId).toBe(companyId);
    expect(broadcast.results[0].recipients).toContain(ownerEmail.toLowerCase());

    const dailyNotif = await prisma.notification.findFirst({
      where: { companyId, entityType: 'DailySales5PM' },
      orderBy: { createdAt: 'desc' },
    });
    expect(dailyNotif).toBeTruthy();
    expect(dailyNotif?.title).toContain('5:00 PM Daily Sales Update');

    // 2. Test File Backup options (ENSURE_READABLE + includeImages=false + real moduleStats)
    const bakRes = await backupsPost(
      makeReq('/api/security/backups', 'POST', {
        action: 'CREATE',
        scope: 'YEAR',
        verifyMethod: 'ENSURE_READABLE',
        includeImages: false,
        destinationPath: 'USB:\\Backups',
        backupType: 'MANUAL',
      })
    );
    expect(bakRes.status).toBe(201);
    const bakBody = await bakRes.json();
    expect(bakBody.integrityVerified).toBe(true);
    expect(bakBody.verifyMethod).toBe('ENSURE_READABLE');
    expect(bakBody.includeImages).toBe(false);
    expect(Array.isArray(bakBody.moduleStats)).toBe(true);
    expect(bakBody.moduleStats.some((m: { file: string }) => m.file === 'ACCACCT.DAT')).toBe(true);
    expect(bakBody.moduleStats.some((m: { file: string }) => m.file === 'ACCIMG.DAT')).toBe(false);
  }, 30000);

  it('Loads full PrintCircuit catalogue (86 website products/prices + CV Making + Plagiarism Checking)', async () => {
    await loginAs(ownerUsername, ownerPassword, companyId);

    const syncRes = await importPost(
      makeReq('/api/import', 'POST', {
        action: 'SYNC_PRINTCIRCUIT_CATALOG',
        updatePrices: true,
      })
    );
    expect(syncRes.status).toBe(200);
    const syncBody = await syncRes.json();
    expect(syncBody.synced).toBe(true);
    expect(syncBody.categoriesCount).toBe(6);
    expect(syncBody.total).toBe(88);
    expect(syncBody.created).toBe(88);

    // Idempotent second run updates cleanly without creating duplicates
    const secondRes = await importPost(
      makeReq('/api/import', 'POST', {
        action: 'SYNC_PRINTCIRCUIT_CATALOG',
        updatePrices: true,
      })
    );
    expect(secondRes.status).toBe(200);
    const secondBody = await secondRes.json();
    expect(secondBody.created).toBe(0);
    expect(secondBody.updated).toBe(88);

    const invRes = await productsGet(makeReq('/api/inventory/products', 'GET'));
    expect(invRes.status).toBe(200);
    const invBody = await invRes.json();
    const byName = new Map<string, { sellingPrice: number; isService: boolean; category: { code: string } | null }>(
      (invBody.products as Array<{ name: string; sellingPrice: number; isService: boolean; category: { code: string } | null }>).map((p) => [p.name, p])
    );

    expect(byName.get('Business Cards')?.sellingPrice).toBe(15);
    expect(byName.get('Logo Design')?.sellingPrice).toBe(50);
    expect(byName.get('Roll-up Banners')?.sellingPrice).toBe(55);
    expect(byName.get('Branded Event Gazebos')?.sellingPrice).toBe(950);
    expect(byName.get('Letterheads')?.sellingPrice).toBe(10);
    expect(byName.get('Business Websites')?.category?.code).toBe('WEBDEV');
    expect(byName.get('CV Making')?.category?.code).toBe('CVDOC');
    expect(byName.get('Plagiarism Checking')?.category?.code).toBe('CVDOC');
    expect(byName.get('CV Making')?.isService).toBe(true);
    expect(byName.get('Plagiarism Checking')?.isService).toBe(true);
  }, 45000);

  it('Seeds business-matched or Water Bottle sample product (deletable), supports document attachments, iOS profile & Android APK', async () => {
    const uniq = Date.now().toString(36);
    const createdCompanyIds: string[] = [];
    const createdUserIds: string[] = [];
    try {
      // 1. Business with recognizable keyword -> salon product
      const salonEmail = `salon_${uniq}@example.com`;
      const salonRes = await registerPost(
        makeReq('/api/auth/register', 'POST', {
          companyName: 'Glamour Hair Salon',
          email: salonEmail,
          password: 'StrongPassword#2026',
        })
      );
      expect(salonRes.status).toBe(201);
      const salonBody = await salonRes.json();
      createdCompanyIds.push(salonBody.companyId);
      createdUserIds.push(salonBody.user.id);
      const salonProd = await prisma.product.findFirst({ where: { companyId: salonBody.companyId } });
      expect(salonProd?.name).toBe('Hair Styling Service');

      // 2. Unclear / generic business name -> defaults to Water Bottle & is deletable
      const genericEmail = `generic_${uniq}@example.com`;
      const genericRes = await registerPost(
        makeReq('/api/auth/register', 'POST', {
          companyName: 'Xyz123 Ventures',
          email: genericEmail,
          password: 'StrongPassword#2026',
        })
      );
      expect(genericRes.status).toBe(201);
      const genericBody = await genericRes.json();
      createdCompanyIds.push(genericBody.companyId);
      createdUserIds.push(genericBody.user.id);

      await prisma.user.update({
        where: { id: genericBody.user.id },
        data: { emailVerifiedAt: new Date() },
      });
      await loginAs(genericEmail, 'StrongPassword#2026', genericBody.companyId);

      const invRes1 = await productsGet(makeReq('/api/inventory/products', 'GET'));
      const inv1 = await invRes1.json();
      expect(inv1.products).toHaveLength(1);
      expect(inv1.products[0].name).toBe('Water Bottle');

      const delRes = await productsDelete(
        makeReq(`/api/inventory/products?id=${inv1.products[0].id}`, 'DELETE')
      );
      expect(delRes.status).toBe(200);
      const delBody = await delRes.json();
      expect(delBody.hardDeleted).toBe(true);

      const invRes2 = await productsGet(makeReq('/api/inventory/products', 'GET'));
      const inv2 = await invRes2.json();
      expect(inv2.products).toHaveLength(0);

      // 2b. Default Quotation & Tax Invoice have 0% VAT unless explicitly added
      const custRes = await customersPost(
        makeReq('/api/sales/customers', 'POST', { code: `CVAT_${suffix}`, name: 'Walk-In VAT Test' })
      );
      expect(custRes.status).toBe(201);
      const testCustId = (await custRes.json()).customer.id;
      const sampleBranch = await prisma.branch.findFirst({ where: { companyId: genericBody.companyId } });
      const sampleWh = await prisma.warehouse.findFirst({ where: { companyId: genericBody.companyId } });

      const defaultQtRes = await salesDocsPost(
        makeReq('/api/sales/documents', 'POST', {
          docType: 'QUOTATION',
          docDate: '2026-12-30',
          branchId: sampleBranch!.id,
          warehouseId: sampleWh!.id,
          customerId: testCustId,
          currencyCode: 'USD',
          pricingMode: 'EXCLUSIVE',
          postImmediately: false,
          lines: [{ itemCode: 'SVC-01', description: 'Consulting', qty: 1, unitPriceForeign: 100 }],
        })
      );
      expect(defaultQtRes.status).toBe(201);
      const defaultQt = (await defaultQtRes.json()).document;
      expect(Number(defaultQt.taxForeign)).toBe(0);
      expect(Number(defaultQt.totalForeign)).toBe(100);

      const defaultInvRes = await salesDocsPost(
        makeReq('/api/sales/documents', 'POST', {
          docType: 'TAX_INVOICE',
          docDate: '2026-12-30',
          branchId: sampleBranch!.id,
          warehouseId: sampleWh!.id,
          customerId: testCustId,
          currencyCode: 'USD',
          pricingMode: 'EXCLUSIVE',
          postImmediately: true,
          lines: [{ itemCode: 'SVC-01', description: 'Consulting', qty: 1, unitPriceForeign: 100 }],
        })
      );
      expect(defaultInvRes.status).toBe(201);
      const defaultInv = (await defaultInvRes.json()).document;
      expect(Number(defaultInv.taxForeign)).toBe(0);
      expect(Number(defaultInv.totalForeign)).toBe(100);

      // 3. Document attachments API
      const attPost = await attachmentsPost(
        makeReq('/api/documents/attachments', 'POST', {
          entityType: 'SALES_DOCUMENT',
          entityId: 'doc_test_1',
          fileName: 'pop-receipt.png',
          mimeType: 'image/png',
          fileSize: 64,
          dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        })
      );
      expect(attPost.status).toBe(201);
      const attCreated = await attPost.json();
      const attList = await attachmentsGet(
        makeReq('/api/documents/attachments?entityType=SALES_DOCUMENT&entityId=doc_test_1', 'GET')
      );
      expect(attList.status).toBe(200);
      const attListBody = await attList.json();
      expect(attListBody.attachments).toHaveLength(1);
      const attDel = await attachmentsDelete(
        makeReq(`/api/documents/attachments?id=${attCreated.attachment.id}`, 'DELETE')
      );
      expect(attDel.status).toBe(200);

      // 4. iOS mobileconfig & Android APK endpoints
      const iosRes = await installIosGet(makeReq('/api/install/ios', 'GET'));
      expect(iosRes.status).toBe(200);
      expect(iosRes.headers.get('content-type')).toContain('x-apple-aspen-config');
      expect(iosRes.headers.get('content-disposition')).toContain('inline');
      const iosText = await iosRes.text();
      expect(iosText).toContain('com.apple.webClip.managed');
      expect(iosText).not.toContain('IgnoreManifestScope');
      expect(iosText.toLowerCase()).not.toContain('safari');
      const uuidMatches = Array.from(
        iosText.matchAll(/<key>PayloadUUID<\/key>\s*<string>([^<]+)<\/string>/g),
        (m) => m[1]
      );
      expect(uuidMatches.length).toBeGreaterThanOrEqual(2);
      for (const uuid of uuidMatches) {
        expect(uuid).toMatch(/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i);
      }

      const androidRes = await installAndroidGet();
      expect(androidRes.status).toBe(200);
      expect(androidRes.headers.get('content-type')).toContain('vnd.android.package-archive');
      const apkBytes = Buffer.from(await androidRes.arrayBuffer());
      expect(apkBytes.subarray(0, 2).toString('utf8')).toBe('PK');
      expect(apkBytes.length).toBeGreaterThan(500_000);

      // 5. Print Circuit document brand title for admin workspace vs normal shop names
      expect(resolveDocumentBrandTitle({ name: '263 Smartbooks', tradingName: '263 Smartbooks' })).toBe(
        'Print Circuit'
      );
      expect(resolveDocumentBrandTitle({ name: 'Harare Hardware', tradingName: 'Harare Hardware' })).toBe(
        'Harare Hardware'
      );

      // 6. Universal .co.zw / .zw email acceptance + Platform Admin company control (activity, email, password)
      const zwEmail = `director.${Date.now().toString(36)}@zimenterprise.co.zw`;
      const zwRes = await registerPost(
        makeReq('/api/auth/register', 'POST', {
          email: `  ${zwEmail}  `,
          password: 'StrongPassword#2026',
          companyName: `Zim Enterprise ${Date.now().toString(36)}`,
          baseCurrencyCode: 'USD',
          startingPlan: 'TRIAL_30D',
        })
      );
      expect(zwRes.status).toBe(201);
      const zwBody = await zwRes.json();
      createdCompanyIds.push(zwBody.companyId);
      createdUserIds.push(zwBody.user.id);
      expect(zwBody.confirmationEmailSentTo).toBe(zwEmail);

      // Direct verification via API helper with .zw TLD email
      const zwToken = 'zwtoken-' + Date.now().toString(36) + '-abcdef123456';
      const { sha256Hex } = await import('@/lib/crypto');
      const updatedZwEmail = `updated.${Date.now().toString(36)}@printstudio.zw`;
      await prisma.user.update({
        where: { id: zwBody.user.id },
        data: { emailVerifyTokenHash: `${sha256Hex(zwToken)}:unused`, emailVerifyExpiresAt: new Date(Date.now() + 3600_000) },
      });
      const verZwRes = await verifyEmailGet(makeReq(`/api/auth/verify-email?token=${zwToken}&format=json`, 'GET'));
      expect(verZwRes.status).toBe(200);

      // Verify platform admin edits company email, owner email, owner password, and reads activity
      const tempAdmEmail = `admin.check.${Date.now().toString(36)}@263test.co.zw`;
      const tempAdmPass = 'AdminCtl@2026!';
      const tempAdmHash = await (await import('bcryptjs')).default.hash(tempAdmPass, 10);
      const existingAdm = await prisma.user.findUnique({ where: { username: 'admin' } });
      const prevEmail = existingAdm?.email;
      const prevPassHash = existingAdm?.passwordHash;
      let tempAdmId = '';
      if (existingAdm) {
        await prisma.user.update({ where: { id: existingAdm.id }, data: { passwordHash: tempAdmHash, failedLoginAttempts: 0, lockedUntil: null } });
        const admLogin = await loginAs('admin', tempAdmPass);
        expect(admLogin.status).toBe(200);
      } else {
        const createdA = await prisma.user.create({
          data: { username: 'admin', email: tempAdmEmail, name: '263 Smartbooks Admin', passwordHash: tempAdmHash },
        });
        tempAdmId = createdA.id;
        await prisma.companyUser.create({
          data: { companyId, userId: createdA.id, role: 'SYSTEM_ADMIN', permissions: {} },
        });
        const admLogin = await loginAs('admin', tempAdmPass);
        expect(admLogin.status).toBe(200);
      }

      try {
        const editCompRes = await shopPost(
          makeReq('/api/shop', 'POST', {
            action: 'ADMIN_CONTROL_EDIT_COMPANY',
            targetCompanyId: zwBody.companyId,
            companyEmail: updatedZwEmail,
            ownerUserId: zwBody.user.id,
            ownerEmail: updatedZwEmail,
            ownerNewPassword: 'AdminSetPwd@2026!',
            markEmailVerified: true,
          })
        );
        expect(editCompRes.status).toBe(200);

        const actRes = await shopGet(makeReq(`/api/shop?activityCompanyId=${zwBody.companyId}`, 'GET'));
        expect(actRes.status).toBe(200);
        const actJson = await actRes.json();
        expect(actJson.activity.company.email).toBe(updatedZwEmail);
        expect(actJson.activity.logs.length).toBeGreaterThanOrEqual(1);

        // Verify handleApiError maps unreachable Prisma server errors to HTTP 503 (offline fallback) without leaking Prisma query internals
        const { handleApiError } = await import('@/lib/api-utils');
        const dbErrRes = handleApiError(
          new Error(
            "Invalid `prisma.user.findMany()` invocation:\nCan't reach database server at `pooled.db.prisma.io:5432`\nPlease make sure your database server is running at `pooled.db.prisma.io:5432`."
          )
        );
        expect(dbErrRes.status).toBe(503);
        const dbErrJson = await dbErrRes.json();
        expect(dbErrJson.code).toBe('DB_UNAVAILABLE');
        expect(dbErrJson.error).not.toContain('prisma.user.findMany');
      } finally {
        if (existingAdm && prevPassHash) {
          await prisma.user.update({
            where: { id: existingAdm.id },
            data: { passwordHash: prevPassHash, ...(prevEmail ? { email: prevEmail } : {}) },
          });
        } else if (tempAdmId) {
          await prisma.companyUser.deleteMany({ where: { userId: tempAdmId } }).catch(() => {});
          await prisma.user.deleteMany({ where: { id: tempAdmId } }).catch(() => {});
        }
      }
    } finally {
      for (const cid of createdCompanyIds) {
        await prisma.documentAttachment.deleteMany({ where: { companyId: cid } }).catch(() => {});
        await prisma.salesDocumentLine.deleteMany({ where: { salesDocument: { companyId: cid } } }).catch(() => {});
        await prisma.salesDocument.deleteMany({ where: { companyId: cid } }).catch(() => {});
        await prisma.journalLine.deleteMany({ where: { journalEntry: { companyId: cid } } }).catch(() => {});
        await prisma.journalEntry.deleteMany({ where: { companyId: cid } }).catch(() => {});
        await prisma.customer.deleteMany({ where: { companyId: cid } }).catch(() => {});
        await prisma.stockLevel.deleteMany({ where: { companyId: cid } }).catch(() => {});
        await prisma.product.deleteMany({ where: { companyId: cid } }).catch(() => {});
        await prisma.companyUser.deleteMany({ where: { companyId: cid } }).catch(() => {});
        await prisma.company.deleteMany({ where: { id: cid } }).catch(() => {});
      }
      for (const uid of createdUserIds) {
        await prisma.user.deleteMany({ where: { id: uid } }).catch(() => {});
      }
    }
  }, 45000);
});
