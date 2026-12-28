import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

/**
 * Lightweight unauthenticated lookup for login convenience:
 * resolves non-sensitive company display details (name, city, phone, base currency)
 * from an email/Gmail/username or company name so users can verify their company
 * before entering their password. Never returns secrets, balances, or password data.
 */
export async function GET(req: NextRequest) {
  try {
    const identifier = (req.nextUrl.searchParams.get('identifier') ?? '').trim().toLowerCase();
    const companyQuery = (req.nextUrl.searchParams.get('company') ?? '').trim();
    const mode = req.nextUrl.searchParams.get('mode');

    if (mode === 'databases') {
      const companies = await prisma.company.findMany({
        select: {
          id: true,
          name: true,
          tradingName: true,
          databaseName: true,
          fiscalYear: true,
          isCurrentFiscalYear: true,
          baseCurrencyCode: true,
        },
        orderBy: [{ isCurrentFiscalYear: 'desc' }, { fiscalYear: 'desc' }, { name: 'asc' }],
        take: 25,
      });
      return NextResponse.json({
        found: companies.length > 0,
        companies: companies.map((c) => ({
          ...c,
          databaseName:
            c.databaseName || `${(c.tradingName || c.name).replace(/[^a-zA-Z0-9]/g, '')}${c.fiscalYear}`,
        })),
      });
    }

    if (identifier.length < 3 && companyQuery.length < 2) {
      return NextResponse.json({ found: false, companies: [] });
    }

    if (identifier.length >= 3) {
      const user = await prisma.user.findFirst({
        where: {
          isActive: true,
          OR: [{ email: identifier }, { username: identifier }],
        },
        select: {
          name: true,
          email: true,
          username: true,
          companyUsers: {
            include: {
              company: {
                select: {
                  id: true,
                  name: true,
                  tradingName: true,
                  databaseName: true,
                  fiscalYear: true,
                  isCurrentFiscalYear: true,
                  companyGroupKey: true,
                  city: true,
                  country: true,
                  phone: true,
                  baseCurrencyCode: true,
                },
              },
            },
            orderBy: { isDefault: 'desc' },
          },
        },
      });

      if (user) {
        return NextResponse.json({
          found: true,
          displayName: user.name,
          email: user.email,
          username: user.username,
          companies: user.companyUsers.map((cu) => cu.company),
        });
      }
    }

    if (companyQuery.length >= 2) {
      const companies = await prisma.company.findMany({
        where: {
          OR: [
            { name: { contains: companyQuery, mode: 'insensitive' } },
            { tradingName: { contains: companyQuery, mode: 'insensitive' } },
            { email: { equals: companyQuery.toLowerCase() } },
          ],
        },
        select: {
          id: true,
          name: true,
          tradingName: true,
          databaseName: true,
          fiscalYear: true,
          isCurrentFiscalYear: true,
          companyGroupKey: true,
          city: true,
          country: true,
          phone: true,
          baseCurrencyCode: true,
        },
        orderBy: [{ isCurrentFiscalYear: 'desc' }, { fiscalYear: 'desc' }],
        take: 12,
      });

      if (companies.length > 0) {
        return NextResponse.json({
          found: true,
          companies,
        });
      }
    }

    return NextResponse.json({ found: false, companies: [] });
  } catch {
    return NextResponse.json({ found: false, companies: [] });
  }
}
