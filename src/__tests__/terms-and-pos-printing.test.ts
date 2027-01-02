import 'dotenv/config';
import { NextRequest } from 'next/server';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { prisma } from '@/lib/prisma';

const hoisted = vi.hoisted(() => ({
  cookieJar: new Map<string, string>(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const val = hoisted.cookieJar.get(name);
      return val !== undefined ? { name, value: val } : undefined;
    },
    set: (name: string, value: string) => {
      hoisted.cookieJar.set(name, value);
    },
    delete: (name: string) => {
      hoisted.cookieJar.delete(name);
    },
    getAll: () =>
      Array.from(hoisted.cookieJar.entries()).map(([name, value]) => ({ name, value })),
  }),
  headers: async () =>
    new Headers({ 'x-forwarded-for': '127.0.0.1', 'user-agent': 'Vitest/263SB-TermsPrint' }),
}));

import { POST as registerPost } from '@/app/api/auth/register/route';
import { POST as loginPost } from '@/app/api/auth/login/route';
import { GET as termsGet, PUT as termsPut } from '@/app/api/settings/terms/route';
import { GET as settingsGet } from '@/app/api/settings/route';
import { POST as productsPost } from '@/app/api/inventory/products/route';
import { POST as salesDocsPost } from '@/app/api/sales/documents/route';
import { POST as posPost } from '@/app/api/pos/route';
import { GET as generateDocGet, POST as generateDocPost } from '@/app/api/documents/generate/route';
import { POST as emailDocPost } from '@/app/api/documents/email/route';
import { generateA4DocumentBuffer } from '@/lib/services/document-generator-service';
import { SYSTEM_DEFAULT_COMPANY_TERMS } from '@/lib/services/terms-service';
import { generateSalesDocumentPdf, type PrintableSalesDoc, type PrintableCompany } from '@/lib/export-utils';

function makeReq(urlPath: string, method = 'GET', body?: unknown): NextRequest {
  const fullUrl = urlPath.startsWith('http') ? urlPath : `http://localhost:3000${urlPath}`;
  return new NextRequest(fullUrl, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function loginAs(identifier: string, password: string, companyId?: string) {
  const res = await loginPost(makeReq('/api/auth/login', 'POST', { identifier, password, companyId }));
  const data = await res.json();
  return { status: res.status, data };
}

describe('Universal Terms & Conditions + Quick Sale / 263 POS Printing & PDF Integration', () => {
  const suffix = Date.now().toString(36);
  const compAUser = `terms_a_${suffix}`;
  const compAPass = 'TermsCompA@2027!';
  const compBUser = `terms_b_${suffix}`;
  const compBPass = 'TermsCompB@2027!';

  let companyAId = '';
  let companyBId = '';
  let userAId = '';
  let userBId = '';
  let branchAId = '';
  let warehouseAId = '';
  let customerAId = '';
  let productAId = '';
  let shiftAId = '';
  let quoteId = '';
  let invoiceId = '';
  let creditNoteId = '';
  let quickSaleId = '';
  let quickSaleReceipt = '';
  let posSaleId = '';
  let posSaleReceipt = '';

  const customTerm1Title = 'Strict C.O.D. Terms';
  const customTerm1Body = 'Full payment is required upon collection or delivery of printed materials.';
  const customTerm3Title = 'Artwork Approval';
  const customTerm3Body = 'Client assumes full responsibility for final proof sign-off prior to print run.';

  beforeAll(async () => {
    hoisted.cookieJar.clear();

    const regA = await registerPost(
      makeReq('/api/auth/register', 'POST', {
        companyName: `Print Alpha ${suffix}`,
        tradingName: `Print Alpha ${suffix}`,
        fullName: 'Alpha Admin',
        username: compAUser,
        email: `${compAUser}@263smartbooks.test`,
        password: compAPass,
        companyPhone: '+263 77 111 2222',
        companyAddress: '10 Samora Machel Ave',
        companyCity: 'Harare',
      })
    );
    const bodyA = await regA.json();
    expect(regA.status).toBe(201);
    companyAId = bodyA.companyId;
    userAId = bodyA.user.id;
    await prisma.user.update({
      where: { id: userAId },
      data: { emailVerifiedAt: new Date(), emailVerifyTokenHash: null },
    });

    const regB = await registerPost(
      makeReq('/api/auth/register', 'POST', {
        companyName: `Beta Traders ${suffix}`,
        tradingName: `Beta Traders ${suffix}`,
        fullName: 'Beta Admin',
        username: compBUser,
        email: `${compBUser}@263smartbooks.test`,
        password: compBPass,
        companyPhone: '+263 77 333 4444',
        companyAddress: '50 Fife Street',
        companyCity: 'Bulawayo',
      })
    );
    const bodyB = await regB.json();
    expect(regB.status).toBe(201);
    companyBId = bodyB.companyId;
    userBId = bodyB.user.id;
    await prisma.user.update({
      where: { id: userBId },
      data: { emailVerifiedAt: new Date(), emailVerifyTokenHash: null },
    });

    const [branchA, warehouseA, custA] = await Promise.all([
      prisma.branch.findFirstOrThrow({ where: { companyId: companyAId } }),
      prisma.warehouse.findFirstOrThrow({ where: { companyId: companyAId } }),
      prisma.customer.findFirstOrThrow({ where: { companyId: companyAId } }),
    ]);
    branchAId = branchA.id;
    warehouseAId = warehouseA.id;
    customerAId = custA.id;

    await prisma.customer.update({
      where: { id: customerAId },
      data: { email: 'client.alpha@example.co.zw', phone: '+263 71 999 8888' },
    });
  }, 30000);

  afterAll(async () => {
    const ids = [companyAId, companyBId].filter(Boolean);
    for (const cid of ids) {
      await prisma.documentGenerationLog.deleteMany({ where: { companyId: cid } });
      await prisma.companyTerm.deleteMany({ where: { companyId: cid } });
      await prisma.emailDeliveryLog.deleteMany({ where: { companyId: cid } });
      await prisma.posSaleLine.deleteMany({ where: { posSale: { companyId: cid } } });
      await prisma.posPayment.deleteMany({ where: { posSale: { companyId: cid } } });
      await prisma.posSale.deleteMany({ where: { companyId: cid } });
      await prisma.posShift.deleteMany({ where: { companyId: cid } });
      await prisma.salesDocumentLine.deleteMany({ where: { salesDocument: { companyId: cid } } });
      await prisma.salesDocument.deleteMany({ where: { companyId: cid } });
      await prisma.stockMovement.deleteMany({ where: { companyId: cid } });
      await prisma.stockLevel.deleteMany({ where: { companyId: cid } });
      await prisma.product.deleteMany({ where: { companyId: cid } });
      await prisma.journalLine.deleteMany({ where: { journalEntry: { companyId: cid } } });
      await prisma.journalEntry.deleteMany({ where: { companyId: cid } });
      await prisma.customer.deleteMany({ where: { companyId: cid } });
      await prisma.auditLog.deleteMany({ where: { companyId: cid } });
      await prisma.companyUser.deleteMany({ where: { companyId: cid } });
      await prisma.company.deleteMany({ where: { id: cid } });
    }
    for (const uid of [userAId, userBId].filter(Boolean)) {
      await prisma.userSession.deleteMany({ where: { userId: uid } });
      await prisma.user.deleteMany({ where: { id: uid } });
    }
    await prisma.$disconnect();
  }, 30000);

  it('1. Newly registered companies inherit system default Payment Terms & Goods & Services in Neon', async () => {
    await loginAs(compAUser, compAPass, companyAId);
    const resA = await termsGet();
    expect(resA.status).toBe(200);
    const dataA = await resA.json();
    expect(dataA.terms).toHaveLength(2);
    expect(dataA.terms[0].title).toBe(SYSTEM_DEFAULT_COMPANY_TERMS[0].title);
    expect(dataA.terms[0].body).toBe(SYSTEM_DEFAULT_COMPANY_TERMS[0].body);
    expect(dataA.terms[1].title).toBe(SYSTEM_DEFAULT_COMPANY_TERMS[1].title);
    expect(dataA.terms[1].body).toBe(SYSTEM_DEFAULT_COMPANY_TERMS[1].body);

    const setRes = await settingsGet();
    const setBody = await setRes.json();
    expect(setBody.companyTerms).toHaveLength(2);
  });

  it('2. Company A can customise and add Terms without affecting Company B (strict isolation & audit log)', async () => {
    await loginAs(compAUser, compAPass, companyAId);
    const updateRes = await termsPut(
      makeReq('/api/settings/terms', 'PUT', {
        action: 'SAVE_TERMS',
        items: [
          { title: customTerm1Title, body: customTerm1Body },
          { title: SYSTEM_DEFAULT_COMPANY_TERMS[1].title, body: SYSTEM_DEFAULT_COMPANY_TERMS[1].body },
          { title: customTerm3Title, body: customTerm3Body },
        ],
      })
    );
    expect(updateRes.status).toBe(200);
    const updateData = await updateRes.json();
    expect(updateData.terms).toHaveLength(3);
    expect(updateData.formattedText).toContain(customTerm1Title);
    expect(updateData.formattedText).toContain(customTerm3Title);

    const auditRow = await prisma.auditLog.findFirst({
      where: { companyId: companyAId, action: 'UPDATE_TERMS_CONDITIONS' },
      orderBy: { createdAt: 'desc' },
    });
    expect(auditRow).not.toBeNull();

    // Switch to Company B: Company B must still have original defaults untouched
    await loginAs(compBUser, compBPass, companyBId);
    const resB = await termsGet();
    const dataB = await resB.json();
    expect(dataB.terms).toHaveLength(2);
    expect(dataB.terms[0].title).toBe('Payment Terms');
    expect(dataB.formattedText).not.toContain(customTerm1Title);
  });

  it('3. Finalised Quotations, Invoices, Credit Notes, Quick Sale, and 263 POS snapshot Terms & preserve them after Restore Defaults', async () => {
    await loginAs(compAUser, compAPass, companyAId);

    // Create stocked product for Company A
    const prodRes = await productsPost(
      makeReq('/api/inventory/products', 'POST', {
        code: `PRN-${suffix}`,
        name: 'Gloss Business Cards (Box 500)',
        unit: 'Box',
        buyingPrice: 8,
        sellingPrice: 20,
        minStockLevel: 5,
        isService: false,
        openingQty: 40,
        warehouseId: warehouseAId,
      })
    );
    expect(prodRes.status).toBe(201);
    const prodBody = await prodRes.json();
    productAId = prodBody.product.id;

    // Quotation
    const qRes = await salesDocsPost(
      makeReq('/api/sales/documents', 'POST', {
        docType: 'QUOTATION',
        docDate: '2027-01-02',
        branchId: branchAId,
        warehouseId: warehouseAId,
        customerId: customerAId,
        currencyCode: 'USD',
        lines: [
          {
            productId: productAId,
            itemCode: `PRN-${suffix}`,
            description: 'Gloss Business Cards (Box 500)',
            unit: 'Box',
            qty: 2,
            unitPriceForeign: 20,
            discountPct: 0,
            taxRate: 0,
          },
        ],
      })
    );
    expect(qRes.status).toBe(201);
    const qBody = await qRes.json();
    quoteId = qBody.document.id;
    expect(qBody.document.terms).toContain(customTerm1Title);
    expect(qBody.document.terms).toContain(customTerm3Title);

    // Tax Invoice
    const invRes = await salesDocsPost(
      makeReq('/api/sales/documents', 'POST', {
        docType: 'TAX_INVOICE',
        docDate: '2027-01-02',
        branchId: branchAId,
        warehouseId: warehouseAId,
        customerId: customerAId,
        sourceDocumentId: quoteId,
        currencyCode: 'USD',
        postImmediately: true,
        lines: [
          {
            productId: productAId,
            itemCode: `PRN-${suffix}`,
            description: 'Gloss Business Cards (Box 500)',
            unit: 'Box',
            qty: 1,
            unitPriceForeign: 20,
            discountPct: 0,
            taxRate: 0,
          },
        ],
      })
    );
    expect(invRes.status).toBe(201);
    const invBody = await invRes.json();
    invoiceId = invBody.document.id;
    expect(invBody.document.terms).toContain(customTerm1Title);

    // Credit Note
    const cnRes = await salesDocsPost(
      makeReq('/api/sales/documents', 'POST', {
        docType: 'CREDIT_NOTE',
        docDate: '2027-01-02',
        branchId: branchAId,
        warehouseId: warehouseAId,
        customerId: customerAId,
        sourceDocumentId: invoiceId,
        reason: 'Damaged corners',
        restockItems: true,
        currencyCode: 'USD',
        postImmediately: true,
        lines: [
          {
            productId: productAId,
            itemCode: `PRN-${suffix}`,
            description: 'Gloss Business Cards (Box 500)',
            unit: 'Box',
            qty: 1,
            unitPriceForeign: 20,
            discountPct: 0,
            taxRate: 0,
          },
        ],
      })
    );
    expect(cnRes.status).toBe(201);
    const cnBody = await cnRes.json();
    creditNoteId = cnBody.document.id;
    expect(cnBody.document.terms).toContain(customTerm1Title);

    // Open POS Shift
    const shiftRes = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'OPEN_SHIFT',
        branchId: branchAId,
        warehouseId: warehouseAId,
        openingFloatBase: 100,
      })
    );
    expect(shiftRes.status).toBe(201);
    shiftAId = (await shiftRes.json()).shift.id;

    // Completed Quick Sale
    const qsRes = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'SALE',
        shiftId: shiftAId,
        customerId: customerAId,
        currencyCode: 'USD',
        pricingMode: 'INCLUSIVE',
        tenderedForeign: 50,
        notes: '[Quick Sale] ECOCASH',
        lines: [{ productId: productAId, qty: 2, unitPriceForeign: 20, discountPct: 0, taxRate: 0 }],
        payments: [{ paymentMethod: 'ECOCASH', amountForeign: 40 }],
      })
    );
    expect(qsRes.status).toBe(201);
    const qsBody = await qsRes.json();
    quickSaleId = qsBody.sale.id;
    quickSaleReceipt = qsBody.sale.receiptNumber;
    expect(qsBody.sale.termsSnapshot).toContain(customTerm1Title);

    // Completed 263 POS Sale
    const posRes = await posPost(
      makeReq('/api/pos', 'POST', {
        action: 'SALE',
        shiftId: shiftAId,
        customerId: customerAId,
        currencyCode: 'USD',
        pricingMode: 'INCLUSIVE',
        tenderedForeign: 25,
        lines: [{ productId: productAId, qty: 1, unitPriceForeign: 20, discountPct: 0, taxRate: 0 }],
        payments: [{ paymentMethod: 'CASH', amountForeign: 20 }],
      })
    );
    expect(posRes.status).toBe(201);
    const posBody = await posRes.json();
    posSaleId = posBody.sale.id;
    posSaleReceipt = posBody.sale.receiptNumber;
    expect(posBody.sale.termsSnapshot).toContain(customTerm1Title);

    // Restore System Defaults for Company A
    const restoreRes = await termsPut(
      makeReq('/api/settings/terms', 'PUT', { action: 'RESTORE_DEFAULTS' })
    );
    expect(restoreRes.status).toBe(200);
    const restoreData = await restoreRes.json();
    expect(restoreData.terms).toHaveLength(2);
    expect(restoreData.terms[0].title).toBe('Payment Terms');

    // Previously finalised documents MUST still retain their historical custom snapshot!
    const [oldQuote, oldQuickSale] = await Promise.all([
      prisma.salesDocument.findUniqueOrThrow({ where: { id: quoteId } }),
      prisma.posSale.findUniqueOrThrow({ where: { id: quickSaleId } }),
    ]);
    expect(oldQuote.terms).toContain(customTerm1Title);
    expect(oldQuickSale.termsSnapshot).toContain(customTerm1Title);

    // Also verify Credit Note PDF generation works cleanly
    const cnPdf = await generateA4DocumentBuffer({
      companyId: companyAId,
      salesDocumentId: creditNoteId,
    });
    expect(cnPdf.buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('4. Quick Sale & 263 POS generate 80mm, 58mm, A4 Preview & downloadable A4 PDF with logo & Terms without duplicating stock/sales', async () => {
    await loginAs(compAUser, compAPass, companyAId);

    const stockBefore = await prisma.stockLevel.findFirstOrThrow({
      where: { companyId: companyAId, productId: productAId, warehouseId: warehouseAId },
    });
    const salesCountBefore = await prisma.posSale.count({ where: { companyId: companyAId } });
    const journalCountBefore = await prisma.journalEntry.count({ where: { companyId: companyAId } });

    // Quick Sale 80mm thermal receipt
    const qs80Res = await generateDocPost(
      makeReq('/api/documents/generate', 'POST', {
        posSaleId: quickSaleId,
        format: 'THERMAL_80MM',
      })
    );
    expect(qs80Res.status).toBe(200);
    const qs80 = await qs80Res.json();
    expect(qs80.thermalText).toContain(quickSaleReceipt);
    expect(qs80.thermalText).toContain(customTerm1Title);
    expect(qs80.thermalText).toContain('Powered by 263 Smart Books');
    expect(qs80.thermalHtml).toContain('80mm');

    // Quick Sale 58mm thermal receipt
    const qs58Res = await generateDocPost(
      makeReq('/api/documents/generate', 'POST', {
        posSaleId: quickSaleId,
        format: 'THERMAL_58MM',
      })
    );
    expect(qs58Res.status).toBe(200);
    const qs58 = await qs58Res.json();
    expect(qs58.thermalHtml).toContain('58mm');
    expect(qs58.thermalText).toContain(quickSaleReceipt);

    // Quick Sale genuine A4 PDF download endpoint
    const qsPdfRes = await generateDocGet(
      makeReq(`/api/documents/generate?posSaleId=${quickSaleId}&format=A4_PDF&download=1&isReprint=1`)
    );
    expect(qsPdfRes.status).toBe(200);
    expect(qsPdfRes.headers.get('content-type')).toContain('application/pdf');
    expect(qsPdfRes.headers.get('content-disposition')).toContain(`${quickSaleReceipt}.pdf`);
    const pdfBytes = Buffer.from(await qsPdfRes.arrayBuffer());
    expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfBytes.length).toBeGreaterThan(2000);

    // 263 POS Sale A4 PDF + Reprint + Email PDF + Email Thermal
    const posPdfRes = await generateDocGet(
      makeReq(`/api/documents/generate?posSaleId=${posSaleId}&format=A4_PDF&download=1`)
    );
    expect(posPdfRes.status).toBe(200);
    const posBytes = Buffer.from(await posPdfRes.arrayBuffer());
    expect(posBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const emailA4Res = await emailDocPost(
      makeReq('/api/documents/email', 'POST', {
        toEmail: 'customer@example.co.zw',
        posSaleId,
        docType: 'TAX_INVOICE',
        emailFormat: 'A4_PDF',
      })
    );
    expect(emailA4Res.status).toBe(200);
    const emailA4 = await emailA4Res.json();
    expect(emailA4.docNumber).toBe(posSaleReceipt);
    expect(emailA4.filename).toBe(`${posSaleReceipt}.pdf`);
    expect(emailA4.attachmentSizeBytes).toBeGreaterThan(1000);

    const emailThermRes = await emailDocPost(
      makeReq('/api/documents/email', 'POST', {
        toEmail: 'customer@example.co.zw',
        posSaleId: quickSaleId,
        docType: 'TAX_INVOICE',
        emailFormat: 'THERMAL_RECEIPT',
      })
    );
    expect(emailThermRes.status).toBe(200);
    const emailTherm = await emailThermRes.json();
    expect(emailTherm.filename).toBe(`${quickSaleReceipt}-receipt.html`);

    // Verify Multi-page A4 PDF generation (45 lines => pageCount >= 2 without throwing/clipping)
    const manyLines: PrintableSalesDoc['lines'] = Array.from({ length: 45 }, (_, idx) => ({
      itemCode: `ITEM-${idx + 1}`,
      description: `A4 Multi-page Print Specification Line #${idx + 1}`,
      unit: 'Each',
      qty: 1,
      unitPriceForeign: 10,
      discountPct: 0,
      taxRate: 0,
      lineSubtotalForeign: 10,
      lineTaxForeign: 0,
      lineTotalForeign: 10,
    }));
    const multiComp: PrintableCompany = {
      name: `Print Alpha ${suffix}`,
      logoUrl: '/smartbooks-logo.png',
      termsText: SYSTEM_DEFAULT_COMPANY_TERMS.map((t) => `${t.sortOrder}. ${t.title}: ${t.body}`).join('\n'),
    };
    const multiBuf = (await generateSalesDocumentPdf(
      {
        docNumber: 'PAQ00999',
        docType: 'QUOTATION',
        docDate: new Date().toISOString(),
        currencyCode: 'USD',
        pricingMode: 'INCLUSIVE',
        subtotalForeign: 450,
        taxForeign: 0,
        totalForeign: 450,
        amountPaidForeign: 0,
        balanceForeign: 450,
        customer: { code: 'C1', name: 'Multi Page Customer' },
        lines: manyLines,
      },
      multiComp,
      { returnBuffer: true }
    )) as Buffer;
    expect(multiBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(multiBuf.toString('latin1')).toContain('Page 2');

    // Confirm ZERO duplicate transactions, ZERO duplicate stock deductions, ZERO duplicate journals
    const stockAfter = await prisma.stockLevel.findFirstOrThrow({
      where: { companyId: companyAId, productId: productAId, warehouseId: warehouseAId },
    });
    const salesCountAfter = await prisma.posSale.count({ where: { companyId: companyAId } });
    const journalCountAfter = await prisma.journalEntry.count({ where: { companyId: companyAId } });
    const genLogs = await prisma.documentGenerationLog.findMany({
      where: { companyId: companyAId, docNumber: quickSaleReceipt },
      orderBy: { generatedAt: 'asc' },
    });

    expect(Number(stockAfter.onHand)).toBe(Number(stockBefore.onHand));
    expect(salesCountAfter).toBe(salesCountBefore);
    expect(journalCountAfter).toBe(journalCountBefore);
    expect(genLogs.length).toBeGreaterThanOrEqual(4);
    expect(genLogs.some((l) => l.format === 'THERMAL_80MM')).toBe(true);
    expect(genLogs.some((l) => l.format === 'THERMAL_58MM')).toBe(true);
    expect(genLogs.some((l) => l.format === 'A4_PDF' && l.isReprint)).toBe(true);
    expect(genLogs.some((l) => l.format === 'EMAIL_THERMAL')).toBe(true);
  });
});
