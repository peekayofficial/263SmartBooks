'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  FileText,
  Users,
  Receipt,
  BarChart3,
  ShoppingCart,
  Package,
  ArrowLeftRight,
  Truck,
  ClipboardList,
  Wallet,
  BookOpen,
  Landmark,
  Building2,
  Calculator,
  UserCheck,
  Coins,
  ShieldCheck,
  Settings,
  ChevronDown,
  ChevronRight,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
  FileSpreadsheet,
} from 'lucide-react';
import { useApp } from './AppContext';
import { ROLE_LABELS } from '@/lib/permissions';
import type { UserRole } from '@prisma/client';

interface NavGroup {
  id: string;
  label: string;
  items: {
    label: string;
    href: string;
    icon: React.ComponentType<{ className?: string }>;
    hidden?: boolean;
  }[];
}

export function AppShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { session, loading, darkMode, toggleDarkMode, refreshSession, notify } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    overview: true,
    sales: true,
    pos: true,
    purchasing: true,
    inventory: true,
    accounting: true,
    payroll: true,
    admin: true,
  });

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="flex flex-col items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-slate-900 dark:bg-blue-600 animate-pulse" />
          <p className="text-sm text-slate-500 font-medium">Loading 263smartbooks...</p>
        </div>
      </div>
    );
  }

  if (!session) {
    if (typeof window !== 'undefined') {
      router.replace('/login');
    }
    return null;
  }

  const perms = session.permissions;

  const groups: NavGroup[] = [
    {
      id: 'overview',
      label: 'Overview',
      items: [{ label: 'Executive Dashboard', href: '/', icon: LayoutDashboard }],
    },
    {
      id: 'sales',
      label: 'Process & Debtors',
      items: [
        { label: 'Process Customer Docs', href: '/sales', icon: FileText },
        { label: 'Customers & Statements', href: '/customers', icon: Users },
        { label: 'Customer Receipts', href: '/sales/receipts', icon: Receipt },
        {
          label: 'Sales Analysis (10)',
          href: '/reports/sales',
          icon: BarChart3,
          hidden: !perms.canViewFinancialReports,
        },
      ],
    },
    {
      id: 'pos',
      label: 'Point of Sale',
      items: [
        { label: 'POS Till & Shifts', href: '/pos', icon: ShoppingCart, hidden: !perms.canAccessPos },
      ],
    },
    {
      id: 'inventory',
      label: 'Inventory Control',
      items: [
        { label: 'Stock Items & Valuation', href: '/inventory', icon: Package },
        { label: 'Transfers & Stock Take', href: '/inventory/operations', icon: ArrowLeftRight },
      ],
    },
    {
      id: 'purchasing',
      label: 'Purchasing & Payables',
      items: [
        { label: 'Orders, GRN & Bills', href: '/purchasing', icon: ClipboardList },
        { label: 'Suppliers & Payments', href: '/suppliers', icon: Truck },
        { label: 'Operating Expenses', href: '/expenses', icon: Wallet },
      ],
    },
    {
      id: 'accounting',
      label: 'General Ledger',
      items: [
        { label: 'Accounts & Journals', href: '/accounting', icon: BookOpen },
        { label: 'Cashbook & Bank Recon', href: '/accounting/banking', icon: Landmark },
        { label: 'Fixed Assets & Budgets', href: '/accounting/assets', icon: Building2 },
        {
          label: 'Financial Statements',
          href: '/reports/financials',
          icon: FileSpreadsheet,
          hidden: !perms.canViewFinancialReports,
        },
      ],
    },
    {
      id: 'payroll',
      label: 'Payroll & HR',
      items: [
        {
          label: 'Payroll, PAYE & NSSA',
          href: '/payroll',
          icon: UserCheck,
          hidden: !perms.canAccessPayroll,
        },
      ],
    },
    {
      id: 'admin',
      label: 'Setup & Utilities',
      items: [
        { label: 'Currencies & Rates', href: '/currencies', icon: Coins },
        { label: 'Users & Audit Log', href: '/users', icon: ShieldCheck },
        { label: 'Company & Templates', href: '/settings', icon: Settings },
      ],
    },
  ];

  const quickRibbon = [
    { label: 'Dashboard', href: '/', icon: LayoutDashboard, show: true },
    { label: 'Customer Docs', href: '/sales', icon: FileText, show: true },
    { label: 'Receipts', href: '/sales/receipts', icon: Receipt, show: true },
    { label: 'Customers', href: '/customers', icon: Users, show: true },
    { label: 'POS Till', href: '/pos', icon: ShoppingCart, show: perms.canAccessPos },
    { label: 'Suppliers', href: '/purchasing', icon: ClipboardList, show: true },
    { label: 'Inventory', href: '/inventory', icon: Package, show: true },
    { label: 'Journals', href: '/accounting', icon: BookOpen, show: true },
    { label: 'Cashbook', href: '/accounting/banking', icon: Landmark, show: true },
    { label: 'Payroll', href: '/payroll', icon: UserCheck, show: perms.canAccessPayroll },
    { label: 'Sales Reports', href: '/reports/sales', icon: BarChart3, show: perms.canViewFinancialReports },
    { label: 'Financials', href: '/reports/financials', icon: FileSpreadsheet, show: perms.canViewFinancialReports },
    { label: 'Setup', href: '/settings', icon: Settings, show: true },
  ].filter((q) => q.show);

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    await refreshSession();
    router.push('/login');
  };

  const handleSwitchCompany = async (companyId: string) => {
    const res = await fetch('/api/auth/me', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyId }),
    });
    if (res.ok) {
      await refreshSession();
      notify('Switched active company workspace.');
      router.refresh();
    }
  };

  const toggleGroup = (id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0f172a] text-slate-100 w-60 select-none border-r border-slate-800">
      <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center font-bold text-white text-xs tracking-tight shadow-sm">
            263
          </div>
          <div>
            <div className="font-bold text-sm tracking-tight text-white leading-none">
              263smartbooks
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">Partner & POS Suite</div>
          </div>
        </Link>
        <button
          onClick={() => setMobileOpen(false)}
          className="lg:hidden text-slate-400 hover:text-white p-1"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Entity Pill */}
      <div className="px-3 py-2.5 border-b border-slate-800/80 bg-slate-950/40">
        {session.companies.length > 1 ? (
          <select
            value={session.company.id}
            onChange={(e) => void handleSwitchCompany(e.target.value)}
            className="w-full bg-slate-800 text-xs text-white rounded px-2 py-1.5 border border-slate-700 focus:outline-none"
          >
            {session.companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : (
          <div className="text-xs font-semibold text-white truncate" title={session.company.name}>
            {session.company.name}
          </div>
        )}
        <div className="flex items-center gap-1.5 mt-1.5 text-[10px]">
          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 font-mono-num">
            {session.company.baseCurrencyCode}
          </span>
          <span className="px-1.5 py-0.5 rounded bg-emerald-950/80 text-emerald-300 border border-emerald-800/50">
            VAT {session.company.defaultTaxRate}%
          </span>
          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">P12 / 2026</span>
        </div>
      </div>

      {/* Expandable Sidebar Categories */}
      <nav className="flex-1 overflow-y-auto py-2.5 px-2 space-y-1">
        {groups.map((group) => {
          const visibleItems = group.items.filter((i) => !i.hidden);
          if (visibleItems.length === 0) return null;
          const isOpen = expanded[group.id] ?? true;

          return (
            <div key={group.id} className="mb-1">
              <button
                type="button"
                onClick={() => toggleGroup(group.id)}
                className="w-full flex items-center justify-between px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 hover:text-slate-200 transition-colors"
              >
                <span>{group.label}</span>
                {isOpen ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
              </button>
              {isOpen && (
                <div className="space-y-0.5 mt-0.5">
                  {visibleItems.map((item) => {
                    const active =
                      item.href === '/'
                        ? pathname === '/'
                        : pathname === item.href ||
                          (item.href !== '/sales' &&
                            item.href !== '/accounting' &&
                            item.href !== '/inventory' &&
                            pathname.startsWith(item.href));
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setMobileOpen(false)}
                        className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-[12.5px] font-medium transition-colors ${
                          active
                            ? 'bg-blue-600 text-white shadow-sm'
                            : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-800 bg-slate-950/40">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">{session.user.name}</div>
            <div className="text-[10px] text-slate-400 truncate">
              {ROLE_LABELS[session.role as UserRole] ?? session.role}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            title="Sign out"
            className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#f3f5f8] dark:bg-[#0b1120] text-slate-900 dark:text-slate-100">
      <aside className="hidden lg:block shrink-0 no-print sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="fixed inset-0 bg-slate-950/60" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Utility & Quick-Access Icon Strip */}
        <div className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 no-print">
          <div className="px-4 lg:px-6 py-2.5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="lg:hidden p-1.5 rounded-md border border-slate-200 dark:border-slate-700"
                aria-label="Open menu"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                <h1 className="text-base font-bold tracking-tight text-slate-900 dark:text-white truncate">
                  {title}
                </h1>
                {subtitle && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {subtitle}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {actions}
              <Link
                href="/pos"
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors"
              >
                <Calculator className="h-3.5 w-3.5" />
                POS Till
              </Link>
              <button
                type="button"
                onClick={toggleDarkMode}
                title={darkMode ? 'Light Mode' : 'Dark Mode'}
                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {/* Crisp Quick-Action Toolbar Strip (Pastel-inspired speed with modern polish) */}
          <div className="px-4 lg:px-6 py-1.5 bg-slate-50/90 dark:bg-slate-950/60 border-t border-slate-200/80 dark:border-slate-800 flex items-center gap-1 overflow-x-auto">
            {quickRibbon.map((q) => {
              const Icon = q.icon;
              const isCurrent = pathname === q.href;
              return (
                <Link
                  key={q.href}
                  href={q.href}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    isCurrent
                      ? 'bg-slate-900 text-white dark:bg-blue-600'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white border border-transparent hover:border-slate-200 dark:hover:border-slate-700'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {q.label}
                </Link>
              );
            })}
          </div>
        </div>

        <main className="flex-1 p-4 lg:p-5 max-w-[1600px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
