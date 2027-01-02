import type { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
  const baseUrl = 'https://www.263smartbooks.co.zw';
  return {
    rules: [
      {
        userAgent: '*',
        allow: [
          '/',
          '/login',
          '/plan',
          '/shop',
          '/pos',
          '/sales',
          '/inventory',
          '/accounting',
          '/payroll',
          '/customers',
          '/suppliers',
          '/reports/sales',
          '/reports/financials',
          '/privacy',
          '/terms',
        ],
        disallow: ['/api/', '/backup-restore', '/sync', '/security'],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
    host: baseUrl,
  };
}
