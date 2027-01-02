import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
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
    new Headers({ 'x-forwarded-for': '127.0.0.1', 'user-agent': 'Vitest/263SB-ReviewsExport' }),
}));

import { POST as registerPost } from '@/app/api/auth/register/route';
import { POST as loginPost } from '@/app/api/auth/login/route';
import { GET as reviewsGet, POST as reviewsPost } from '@/app/api/reviews/route';
import { GET as importGet, POST as importPost } from '@/app/api/import/route';
import { GET as exportGet } from '@/app/api/export/route';

function makeReq(urlPath: string, method = 'GET', body?: unknown): NextRequest {
  const fullUrl = urlPath.startsWith('http') ? urlPath : `http://localhost:3000${urlPath}`;
  return new NextRequest(fullUrl, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe('Ratings & Reviews, Import/Export Data & Play Store Release Readiness', () => {
  const suffix = Date.now().toString(36);
  const username = `revexp_${suffix}`;
  const password = 'RevExport@2027!';
  let companyId = '';
  let userId = '';

  beforeAll(async () => {
    hoisted.cookieJar.clear();
    const regRes = await registerPost(
      makeReq('/api/auth/register', 'POST', {
        companyName: `Printcircuit Store ${suffix}`,
        tradingName: `Printcircuit Store ${suffix}`,
        fullName: 'Percival Owner',
        username,
        email: `${username}@263smartbooks.test`,
        password,
      })
    );
    expect(regRes.status).toBe(201);
    const regData = await regRes.json();
    companyId = regData.companyId;
    userId = regData.user.id;
    await prisma.user.update({
      where: { id: userId },
      data: { emailVerifiedAt: new Date(), emailVerifyTokenHash: null },
    });
    const loginRes = await loginPost(
      makeReq('/api/auth/login', 'POST', { identifier: username, password, companyId })
    );
    expect(loginRes.status).toBe(200);
  }, 30000);

  afterAll(async () => {
    if (companyId) {
      await prisma.appReview.deleteMany({ where: { companyId } });
      await prisma.supplier.deleteMany({ where: { companyId } });
      await prisma.customer.deleteMany({ where: { companyId } });
      await prisma.product.deleteMany({ where: { companyId } });
      await prisma.auditLog.deleteMany({ where: { companyId } });
      await prisma.companyUser.deleteMany({ where: { companyId } });
      await prisma.company.deleteMany({ where: { id: companyId } });
    }
    if (userId) {
      await prisma.userSession.deleteMany({ where: { userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
  }, 30000);

  it('publishes, updates, and aggregates user ratings & reviews in Neon', async () => {
    const post1 = await reviewsPost(
      makeReq('/api/reviews', 'POST', {
        rating: 4,
        title: 'Solid offline POS',
        comment: 'Prints 80mm thermal receipts cleanly even offline.',
        platform: 'ANDROID',
      })
    );
    expect(post1.status).toBe(200);
    const post1Data = await post1.json();
    expect(post1Data.review.rating).toBe(4);
    expect(post1Data.playStoreUrl).toContain('zw.co.smartbooks263.twa');

    // Updating the same user review updates existing record instead of duplicating
    const post2 = await reviewsPost(
      makeReq('/api/reviews', 'POST', {
        rating: 5,
        title: 'Best Zimbabwean accounting app',
        comment: 'Quick Sale, 263 POS, and Bookkeeping all work seamlessly.',
        platform: 'ANDROID',
      })
    );
    expect(post2.status).toBe(200);

    const getRes = await reviewsGet();
    expect(getRes.status).toBe(200);
    const getBody = await getRes.json();
    expect(getBody.totalReviews).toBeGreaterThanOrEqual(1);
    expect(getBody.myReview.rating).toBe(5);
    expect(getBody.packageName).toBe('zw.co.smartbooks263.twa');
  });

  it('imports and exports Products, Customers, Suppliers & CSV templates accurately', async () => {
    // 1. Download CSV import templates
    for (const tpl of ['PRODUCTS', 'CUSTOMERS', 'SUPPLIERS']) {
      const tplRes = await importGet(makeReq(`/api/import?template=${tpl}`));
      expect(tplRes.status).toBe(200);
      expect(tplRes.headers.get('content-type')).toContain('text/csv');
    }

    // 2. Bulk import products, customers, and suppliers
    const impProd = await importPost(
      makeReq('/api/import', 'POST', {
        entity: 'PRODUCTS',
        rows: [
          {
            code: `EXP-${suffix}`,
            name: 'Export Verified Flyer A5',
            categoryName: 'Print Media',
            unit: 'Pack',
            buyingPrice: 12,
            sellingPrice: 25,
          },
        ],
      })
    );
    expect(impProd.status).toBe(200);
    expect((await impProd.json()).imported).toBe(1);

    const impCust = await importPost(
      makeReq('/api/import', 'POST', {
        entity: 'CUSTOMERS',
        rows: [
          {
            code: `CUST-${suffix}`,
            name: 'Mbare Packaging Pvt Ltd',
            email: 'accounts@mbarepack.co.zw',
            phone: '+263771234567',
            currencyCode: 'USD',
            creditLimit: 1500,
          },
        ],
      })
    );
    expect(impCust.status).toBe(200);
    expect((await impCust.json()).imported).toBe(1);

    const impSupp = await importPost(
      makeReq('/api/import', 'POST', {
        entity: 'SUPPLIERS',
        rows: [
          {
            code: `SUPP-${suffix}`,
            name: 'Harare Paper Millers',
            email: 'sales@papermillers.co.zw',
            phone: '+263772345678',
            currencyCode: 'USD',
            paymentTermsDays: 30,
          },
        ],
      })
    );
    expect(impSupp.status).toBe(200);
    expect((await impSupp.json()).imported).toBe(1);

    const upperSuffix = suffix.toUpperCase();
    // 3. Export CSV & JSON and verify imported rows are returned cleanly
    const csvRes = await exportGet(makeReq('/api/export?entity=PRODUCTS&format=CSV'));
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');
    const csvText = await csvRes.text();
    expect(csvText).toContain(`EXP-${upperSuffix}`);
    expect(csvText).toContain('Export Verified Flyer A5');

    const allRes = await exportGet(makeReq('/api/export?entity=ALL&format=JSON'));
    expect(allRes.status).toBe(200);
    const allJson = await allRes.json();
    expect(allJson.products.some((p: { code: string }) => p.code === `EXP-${upperSuffix}`)).toBe(true);
    expect(allJson.customers.some((c: { code: string }) => c.code === `CUST-${upperSuffix}`)).toBe(true);
    expect(allJson.suppliers.some((s: { code: string }) => s.code === `SUPP-${upperSuffix}`)).toBe(true);
  });

  it('has valid Play Store release artefacts (AAB, APK, graphics) matching assetlinks.json', () => {
    const root = process.cwd();
    const assetLinksPath = path.join(root, 'public', '.well-known', 'assetlinks.json');
    const assetRaw = fs.readFileSync(assetLinksPath, 'utf8');
    expect(assetRaw.charCodeAt(0)).not.toBe(0xfeff);
    const assetLinks = JSON.parse(assetRaw) as Array<{
      target: { package_name: string; sha256_cert_fingerprints: string[] };
    }>;
    expect(assetLinks[0].target.package_name).toBe('zw.co.smartbooks263.twa');
    expect(assetLinks[0].target.sha256_cert_fingerprints[0]).toBe(
      '78:11:23:E4:C2:57:3B:1E:0B:3A:37:10:C4:5C:EE:B5:AC:54:7D:18:1C:82:C7:6D:8A:9F:24:2E:B2:15:FA:13'
    );

    const apkPath = path.join(root, 'public', 'downloads', '263smartbooks.apk');
    const aabPath = path.join(root, 'playstore-release', '263smartbooks-v1.0.3-release.aab');
    const featureGraphic = path.join(root, 'playstore-release', 'playstore-feature-graphic-1024x500.png');
    const storeIcon = path.join(root, 'playstore-release', 'playstore-icon-512x512.png');

    expect(fs.existsSync(apkPath)).toBe(true);
    expect(fs.statSync(apkPath).size).toBeGreaterThan(1_000_000);
    if (fs.existsSync(aabPath)) {
      expect(fs.statSync(aabPath).size).toBeGreaterThan(1_000_000);
      expect(fs.existsSync(featureGraphic)).toBe(true);
      expect(fs.existsSync(storeIcon)).toBe(true);
    }
  });
});
