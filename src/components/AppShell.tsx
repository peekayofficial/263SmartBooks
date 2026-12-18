'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Home,
  FileText,
  FilePlus2,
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
  UserCheck,
  Coins,
  ShieldCheck,
  Settings,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
  FileSpreadsheet,
  ChevronDown,
  EyeOff,
} from 'lucide-react';
import { useApp } from './AppContext';
import { ROLE_LABELS } from '@/lib/permissions';
import type { UserRole } from '@prisma/client';

interface MenuGroup {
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
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#e9edf2] dark:bg-slate-950">
        <div className="flex flex-col items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 animate-pulse" />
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

  const menuGroups: MenuGroup[] = [
    {
      id: 'process',
      label: 'Process',
      items: [
        { label: 'Process Customer (Quotes & Invoices)', href: '/sales', icon: FileText },
        { label: 'Customer Receipts', href: '/sales/receipts', icon: Receipt },
        { label: 'Point of Sale (POS Till)', href: '/pos', icon: ShoppingCart, hidden: !perms.canAccessPos },
        { label: 'Suppliers & Purchasing', href: '/purchasing', icon: ClipboardList },
        { label: 'Operating Expenses', href: '/expenses', icon: Wallet },
        { label: 'General Ledger Journals', href: '/accounting', icon: BookOpen },
      ],
    },
    {
      id: 'edit',
      label: 'Maintain',
      items: [
        { label: 'Customers & Statements', href: '/customers', icon: Users },
        { label: 'Suppliers & Payments', href: '/suppliers', icon: Truck },
        { label: 'Inventory Items', href: '/inventory', icon: Package },
        { label: 'Stock Transfers & Stock Take', href: '/inventory/operations', icon: ArrowLeftRight },
        { label: 'Cashbook & Bank Recon', href: '/accounting/banking', icon: Landmark },
        { label: 'Fixed Assets & Budgets', href: '/accounting/assets', icon: Building2 },
      ],
    },
    {
      id: 'view',
      label: 'Query & Reports',
      items: [
        { label: 'Query Business Figures', href: '/', icon: Home },
        {
          label: 'Sales Reports (10 Reports)',
          href: '/reports/sales',
          icon: BarChart3,
          hidden: !perms.canViewFinancialReports,
        },
        {
          label: 'Financial Statements & VAT',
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
          label: 'Employees, PAYE, NSSA & Payslips',
          href: '/payroll',
          icon: UserCheck,
          hidden: !perms.canAccessPayroll,
        },
      ],
    },
    {
      id: 'setup',
      label: 'Setup',
      items: [
        { label: 'Currencies & Exchange Rates', href: '/currencies', icon: Coins },
        { label: 'Users, Roles & Audit Log', href: '/users', icon: ShieldCheck },
        { label: 'Company & A4 Print Template', href: '/settings', icon: Settings },
      ],
    },
  ];

  const toolbarIcons = [
    { label: 'Home', href: '/', icon: Home, show: true },
    { label: 'Process Customer', href: '/sales', icon: FilePlus2, show: true },
    { label: 'Receipts', href: '/sales/receipts', icon: Receipt, show: true },
    { label: 'Customers', href: '/customers', icon: Users, show: true },
    { label: 'POS Till', href: '/pos', icon: ShoppingCart, show: perms.canAccessPos },
    { label: 'Inventory', href: '/inventory', icon: Package, show: true },
    { label: 'Stock Ops', href: '/inventory/operations', icon: ArrowLeftRight, show: true },
    { label: 'Purchasing', href: '/purchasing', icon: ClipboardList, show: true },
    { label: 'Suppliers', href: '/suppliers', icon: Truck, show: true },
    { label: 'Expenses', href: '/expenses', icon: Wallet, show: true },
    { label: 'Journals', href: '/accounting', icon: BookOpen, show: true },
    { label: 'Banking', href: '/accounting/banking', icon: Landmark, show: true },
    { label: 'Payroll', href: '/payroll', icon: UserCheck, show: perms.canAccessPayroll },
    { label: 'Sales Query', href: '/reports/sales', icon: BarChart3, show: perms.canViewFinancialReports },
    { label: 'Financials', href: '/reports/financials', icon: FileSpreadsheet, show: perms.canViewFinancialReports },
    { label: 'Settings', href: '/settings', icon: Settings, show: true },
  ].filter((t) => t.show);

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
      notify('Switched company workspace.');
      router.refresh();
    }
  };

  return (
    <div
      className="min-h-screen flex flex-col bg-[#e8ecf1] dark:bg-[#0b1120] text-slate-900 dark:text-slate-100"
      onClick={() => openMenu && setOpenMenu(null)}
    >
      {/* Top Application Menu Bar (Pastel-inspired clean menu + modern 263 badge) */}
      <header className="sticky top-0 z-40 no-print shadow-sm">
        <div className="bg-[#0f172a] text-slate-100 px-3 lg:px-5 h-11 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-4 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="lg:hidden p-1.5 rounded text-slate-300 hover:bg-slate-800"
              aria-label="Toggle menu"
            >
              {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>

            <Link href="/" className="flex items-center gap-2.5 shrink-0">
              <div className="h-7 w-7 rounded-md bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center font-bold text-white text-[11px]">
                263
              </div>
              <span className="font-bold text-xs sm:text-sm tracking-tight text-white">
                263smartbooks
              </span>
            </Link>

            {/* Desktop Dropdown Menus: Process | Maintain | Query & Reports | Payroll | Setup */}
            <nav
              className="hidden lg:flex items-center gap-0.5 text-xs"
              onClick={(e) => e.stopPropagation()}
            >
              {menuGroups.map((grp) => {
                const visible = grp.items.filter((i) => !i.hidden);
                if (visible.length === 0) return null;
                const isOpen = openMenu === grp.id;
                return (
                  <div key={grp.id} className="relative">
                    <button
                      type="button"
                      onClick={() => setOpenMenu(isOpen ? null : grp.id)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded transition-colors font-medium ${
                        isOpen ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                      }`}
                    >
                      {grp.label}
                      <ChevronDown className="h-3 w-3 opacity-70" />
                    </button>

                    {isOpen && (
                      <div className="absolute left-0 top-full mt-1 w-64 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border border-slate-200 dark:border-slate-700 shadow-xl py-1.5 z-50">
                        {visible.map((item) => {
                          const Icon = item.icon;
                          const active = pathname === item.href;
                          return (
                            <Link
                              key={item.href}
                              href={item.href}
                              onClick={() => setOpenMenu(null)}
                              className={`flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium transition-colors ${
                                active
                                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold'
                                  : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                              <span>{item.label}</span>
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5 text-xs">
            <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[11px]">
              <EyeOff className="h-3 w-3 text-blue-400" />
              Query-Only Privacy
            </span>

            {session.companies.length > 1 ? (
              <select
                value={session.company.id}
                onChange={(e) => void handleSwitchCompany(e.target.value)}
                className="bg-slate-800 text-[11px] text-white rounded px-2 py-1 border border-slate-700 max-w-[160px]"
              >
                {session.companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="hidden sm:inline text-[11px] text-slate-400 truncate max-w-[160px]">
                {session.company.tradingName || session.company.name}
              </span>
            )}

            <span className="hidden sm:inline text-[11px] text-slate-300 font-medium">
              {session.user.name} ({ROLE_LABELS[session.role as UserRole] ?? session.role})
            </span>

            <button
              type="button"
              onClick={toggleDarkMode}
              title={darkMode ? 'Light Mode' : 'Dark Mode'}
              className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
            >
              {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => void handleLogout()}
              title="Close Company / Sign Out"
              className="p-1.5 rounded hover:bg-slate-800 text-slate-300 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Clean Icon Toolbar Strip (matching Pastel top toolbar) */}
        <div className="bg-[#f7f9fc] dark:bg-slate-900 border-b border-slate-300 dark:border-slate-800 px-3 lg:px-5 py-1.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-1 overflow-x-auto">
            {toolbarIcons.map((t) => {
              const Icon = t.icon;
              const active = pathname === t.href;
              return (
                <Link
                  key={t.href}
                  href={t.href}
                  title={t.label}
                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-xs'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden xl:inline">{t.label}</span>
                </Link>
              );
            })}
          </div>

          <div className="flex items-center gap-2 shrink-0">{actions}</div>
        </div>
      </header>

      {/* Mobile Menu Drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 top-11 z-50 bg-slate-950/50 no-print">
          <div className="w-72 h-full bg-[#0f172a] text-slate-100 p-3 overflow-y-auto space-y-3 border-r border-slate-800">
            {menuGroups.map((grp) => {
              const visible = grp.items.filter((i) => !i.hidden);
              if (visible.length === 0) return null;
              return (
                <div key={grp.id}>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 mb-1">
                    {grp.label}
                  </div>
                  {visible.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setMobileOpen(false)}
                        className="flex items-center gap-2.5 px-2.5 py-2 rounded text-xs font-medium text-slate-200 hover:bg-slate-800"
                      >
                        <Icon className="h-3.5 w-3.5 text-blue-400" />
                        {item.label}
                      </Link>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Clean Window Subheader + Centered Workspace Canvas */}
      <main className="flex-1 p-4 lg:p-6 max-w-[1380px] w-full mx-auto">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 no-print">
          <div>
            <h1 className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
              {title}
            </h1>
            {subtitle && (
              <p className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
            )}
          </div>
        </div>
        {children}
      </main>
    </div>
  );
}
