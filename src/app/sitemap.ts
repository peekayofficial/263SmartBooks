import type { MetadataRoute } from 'next';

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = 'https://www.263smartbooks.co.zw';
  const lastModified = new Date();

  const routes: { path: string; priority: number; changeFrequency: 'daily' | 'weekly' | 'monthly' }[] = [
    { path: '', priority: 1.0, changeFrequency: 'daily' },
    { path: '/login', priority: 0.95, changeFrequency: 'weekly' },
    { path: '/plan', priority: 0.9, changeFrequency: 'weekly' },
    { path: '/pos', priority: 0.9, changeFrequency: 'weekly' },
    { path: '/sales', priority: 0.9, changeFrequency: 'weekly' },
    { path: '/shop', priority: 0.85, changeFrequency: 'weekly' },
    { path: '/accounting', priority: 0.85, changeFrequency: 'weekly' },
    { path: '/bookkeeping', priority: 0.85, changeFrequency: 'weekly' },
    { path: '/inventory', priority: 0.85, changeFrequency: 'weekly' },
    { path: '/payroll', priority: 0.8, changeFrequency: 'monthly' },
    { path: '/customers', priority: 0.8, changeFrequency: 'monthly' },
    { path: '/suppliers', priority: 0.8, changeFrequency: 'monthly' },
    { path: '/reports/sales', priority: 0.75, changeFrequency: 'weekly' },
    { path: '/reports/financials', priority: 0.75, changeFrequency: 'weekly' },
    { path: '/privacy', priority: 0.6, changeFrequency: 'monthly' },
    { path: '/terms', priority: 0.5, changeFrequency: 'monthly' },
  ];

  return routes.map((r) => ({
    url: `${baseUrl}${r.path}`,
    lastModified,
    changeFrequency: r.changeFrequency,
    priority: r.priority,
  }));
}
