import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: '263smartbooks — 263 Accounts & POS Suite',
    short_name: '263smartbooks',
    description:
      'Business Accounting, 263 POS, Multi-Warehouse Inventory, Multi-Currency & Zimbabwe Payroll.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    display_override: ['window-controls-overlay', 'standalone'],
    prefer_related_applications: false,
    orientation: 'any',
    background_color: '#0b1736',
    theme_color: '#1d4ed8',
    categories: ['business', 'finance', 'productivity'],
    icons: [
      {
        src: '/icons/icon-192.png?v=4',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512.png?v=4',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-maskable-512.png?v=4',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
    shortcuts: [
      {
        name: '263 POS (Everyday Till)',
        short_name: '263 POS',
        url: '/pos',
        icons: [{ src: '/icons/icon-192.png?v=4', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: '263 Accounts (Invoices & Quotes)',
        short_name: '263 Accounts',
        url: '/sales',
        icons: [{ src: '/icons/icon-192.png?v=4', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: 'Inventory Stock & Valuation',
        short_name: 'Inventory',
        url: '/inventory',
        icons: [{ src: '/icons/icon-192.png?v=4', sizes: '192x192', type: 'image/png' }],
      },
    ],
  };
}
