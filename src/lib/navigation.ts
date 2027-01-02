export type MainNavId = 'HOME' | 'SALE' | 'STOCK' | 'BOOKKEEPING' | 'SHOP';

export const MAIN_NAV_SEQUENCE: ReadonlyArray<{ id: MainNavId; label: string; defaultHref: string }> = [
  { id: 'HOME', label: 'Home', defaultHref: '/' },
  { id: 'SALE', label: 'Sale', defaultHref: '/pos' },
  { id: 'STOCK', label: 'Stock', defaultHref: '/inventory' },
  { id: 'BOOKKEEPING', label: 'Bookkeeping', defaultHref: '/bookkeeping' },
  { id: 'SHOP', label: 'Shop', defaultHref: '/shop' },
];

export const SALES_MODULE_LABELS = ['Quick Sale', '263 POS', '263 Accounts'] as const;

export function resolveActiveMainSection(pathname: string): MainNavId {
  if (pathname === '/') return 'HOME';
  if (pathname === '/pos' || pathname === '/sale' || pathname === '/sales') return 'SALE';
  if (pathname.startsWith('/inventory')) return 'STOCK';
  if (
    pathname.startsWith('/bookkeeping') ||
    pathname.startsWith('/accounting') ||
    pathname === '/customers' ||
    pathname === '/suppliers' ||
    pathname === '/purchasing' ||
    pathname === '/expenses' ||
    pathname === '/sales/receipts' ||
    pathname.startsWith('/reports') ||
    pathname === '/payroll' ||
    pathname === '/integrations'
  ) {
    return 'BOOKKEEPING';
  }
  return 'SHOP';
}
