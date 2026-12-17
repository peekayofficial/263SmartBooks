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

function defaultExpandedForPath(pathname: string): Record<string, boolean> {
  return {
    overview: true,
    sales: pathname === '/' || pathname.startsWith('/sales') || pathname.startsWith('/customers') || pathname.startsWith('/reports/sales'),
    pos: pathname.startsWith('/pos'),
    inventory: pathname.startsWith('/inventory'),
    purchasing: pathname.startsWith('/purchasing') || pathname.startsWith('/suppliers') || pathname.startsWith('/expenses'),
    accounting: pathname.startsWith('/accounting') || pathname.startsWith('/reports/financials'),
    payroll: pathname.startsWith('/payroll'),
    admin: pathname.startsWith('/currencies') || pathname.startsWith('/users') || pathname.startsWith('/settings'),
  };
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
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() =>
    defaultExpandedForPath(pathname)
  );

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="flex flex-col items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-[#EC008C] animate-pulse" />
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
  const accentColor = session.company.invoiceTemplateJson?.accentColor || '#EC008C';
  const companyLogo = session.company.logoUrl || '/printcircuit-logo.png';

  const groups: NavGroup[] = [
    {
      id: 'overview',
      label: 'Overview',
      items: [{ label: 'Dashboard', href: '/', icon: LayoutDashboard }],
    },
    {
      id: 'sales',
      label: 'Sales & Customers',
      items: [
        { label: 'Quotes & Invoices', href: '/sales', icon: FileText },
        { label: 'Customers', href: '/customers', icon: Users },
        { label: 'Receipts', href: '/sales/receipts', icon: Receipt },
        {
          label: 'Sales Reports',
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
      label: 'Inventory',
      items: [
        { label: 'Stock Items', href: '/inventory', icon: Package },
        { label: 'Transfers & Stock Take', href: '/inventory/operations', icon: ArrowLeftRight },
      ],
    },
    {
      id: 'purchasing',
      label: 'Purchasing & Expenses',
      items: [
        { label: 'Orders, GRN & Bills', href: '/purchasing', icon: ClipboardList },
        { label: 'Suppliers', href: '/suppliers', icon: Truck },
        { label: 'Expenses', href: '/expenses', icon: Wallet },
      ],
    },
    {
      id: 'accounting',
      label: 'Accounting & GL',
      items: [
        { label: 'Accounts & Journals', href: '/accounting', icon: BookOpen },
        { label: 'Banking & Cashbook', href: '/accounting/banking', icon: Landmark },
        { label: 'Assets & Budgets', href: '/accounting/assets', icon: Building2 },
        {
          label: 'Financial Reports & VAT',
          href: '/reports/financials',
          icon: FileSpreadsheet,
          hidden: !perms.canViewFinancialReports,
        },
      ],
    },
    {
      id: 'payroll',
      label: 'Payroll',
      items: [
        {
          label: 'Payroll & Payslips',
          href: '/payroll',
          icon: UserCheck,
          hidden: !perms.canAccessPayroll,
        },
      ],
    },
    {
      id: 'admin',
      label: 'Settings',
      items: [
        { label: 'Currencies & Rates', href: '/currencies', icon: Coins },
        { label: 'Users & Audit Log', href: '/users', icon: ShieldCheck },
        { label: 'Company & A4 Template', href: '/settings', icon: Settings },
      ],
    },
  ];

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
      {/* Top CMYK accent line */}
      <div
        className="h-1 w-full"
        style={{
          background: `linear-gradient(90deg, #00AEEF 0%, ${accentColor} 65%, #FFF200 100%)`,
        }}
      />

      <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2.5 min-w-0">
          <div className="h-9 w-9 rounded-lg bg-white p-1 flex items-center justify-center shrink-0 shadow-sm">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={companyLogo}
              alt="Company logo"
              className="max-w-full max-h-full object-contain"
            />
          </div>
          <div className="min-w-0">
            <div className="font-bold text-sm tracking-tight text-white leading-none truncate">
              263smartbooks
            </div>
            <div className="text-[10px] text-[#00AEEF] mt-1 font-medium truncate">
              {session.company.tradingName || session.company.name}
            </div>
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

      {session.companies.length > 1 && (
        <div className="px-3 py-2 border-b border-slate-800/80">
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
        </div>
      )}

      {/* Clean Expandable Categories (only active category expanded by default) */}
      <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-1">
        {groups.map((group) => {
          const visibleItems = group.items.filter((i) => !i.hidden);
          if (visibleItems.length === 0) return null;
          const isOpen = expanded[group.id] ?? false;

          return (
            <div key={group.id} className="mb-1">
              <button
                type="button"
                onClick={() => toggleGroup(group.id)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded text-[11px] font-semibold uppercase tracking-wider text-slate-400 hover:text-white hover:bg-slate-800/40 transition-colors"
              >
                <span>{group.label}</span>
                {isOpen ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </button>
              {isOpen && (
                <div className="space-y-0.5 mt-1 pl-1">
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
                        style={active ? { backgroundColor: accentColor } : undefined}
                        className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors ${
                          active
                            ? 'text-white shadow-sm'
                            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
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
              {ROLE_LABELS[session.role as UserRole] ?? session.role} •{' '}
              {session.company.baseCurrencyCode}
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
    <div className="min-h-screen flex bg-[#f4f6f9] dark:bg-[#0b1120] text-slate-900 dark:text-slate-100">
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
        {/* Simple, Calm Top Bar */}
        <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 lg:px-7 py-3 flex items-center justify-between gap-4 no-print">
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
              <h1 className="text-base lg:text-lg font-bold tracking-tight text-slate-900 dark:text-white truncate">
                {title}
              </h1>
              {subtitle && (
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{subtitle}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {actions}
            {perms.canAccessPos && pathname !== '/pos' && (
              <Link
                href="/pos"
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
              >
                <Calculator className="h-3.5 w-3.5 text-[#00AEEF]" />
                POS Till
              </Link>
            )}
            <button
              type="button"
              onClick={toggleDarkMode}
              title={darkMode ? 'Light Mode' : 'Dark Mode'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-7 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
