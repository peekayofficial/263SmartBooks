'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ChevronDown,
  FileText,
  ShoppingCart,
  Zap,
  AlertTriangle,
  X,
} from 'lucide-react';
import { useApp } from './AppContext';
import type { ModuleKey } from '@/lib/permissions';

export type SalesModuleChoice = 'QUICK_SALE' | 'POS_TILL' | 'ACCOUNTS_SALES';

const LAST_SALES_MODULE_SESSION_KEY = 'sb263_last_sales_module';

export function buildSalesModuleStorageKey(userId?: string | null, companyId?: string | null): string {
  return `${LAST_SALES_MODULE_SESSION_KEY}:${userId ?? 'anon'}:${companyId ?? 'default'}`;
}

export function clearLastSalesModulePreference(userId?: string | null, companyId?: string | null) {
  if (typeof window === 'undefined') return;
  try {
    if (userId && companyId) {
      window.sessionStorage.removeItem(buildSalesModuleStorageKey(userId, companyId));
    }
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const k = window.sessionStorage.key(i);
      if (k && k.startsWith(LAST_SALES_MODULE_SESSION_KEY)) keysToRemove.push(k);
    }
    for (const k of keysToRemove) {
      window.sessionStorage.removeItem(k);
    }
  } catch {}
}

export function saveLastSalesModulePreference(
  choice: SalesModuleChoice,
  userId?: string | null,
  companyId?: string | null
) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(buildSalesModuleStorageKey(userId, companyId), choice);
  } catch {}
}

export function readLastSalesModulePreference(
  userId?: string | null,
  companyId?: string | null
): SalesModuleChoice | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.sessionStorage.getItem(buildSalesModuleStorageKey(userId, companyId));
    if (val === 'QUICK_SALE' || val === 'POS_TILL' || val === 'ACCOUNTS_SALES') {
      return val;
    }
  } catch {}
  return null;
}

const MODULE_OPTIONS: {
  id: SalesModuleChoice;
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'QUICK_SALE',
    label: 'Quick Sale',
    subtitle: 'Fast mobile-friendly checkout & quotes',
    icon: Zap,
  },
  {
    id: 'POS_TILL',
    label: '263 POS',
    subtitle: 'Full till register, split tenders & shifts',
    icon: ShoppingCart,
  },
  {
    id: 'ACCOUNTS_SALES',
    label: '263 Accounts',
    subtitle: 'Color-coded quotes, invoices & credit notes',
    icon: FileText,
  },
];

export function SalesModuleSwitcher({
  currentModule,
  onSelectLocalModule,
  hasUnsavedData = false,
  unsavedSummary,
}: {
  currentModule: SalesModuleChoice;
  onSelectLocalModule?: (next: 'QUICK_SALE' | 'POS_TILL') => void;
  hasUnsavedData?: boolean;
  unsavedSummary?: string;
}) {
  const router = useRouter();
  const { session } = useApp();
  const [open, setOpen] = useState(false);
  const [pendingTarget, setPendingTarget] = useState<SalesModuleChoice | null>(null);

  const perms = session?.permissions;
  const matrix = session?.moduleMatrix;
  const isAdminOwner =
    session?.role === 'SYSTEM_ADMIN' || session?.role === 'BUSINESS_OWNER';
  const canViewMod = (mod: ModuleKey, fallback = true) => {
    if (!session) return false;
    if (isAdminOwner) return true;
    return matrix ? Boolean(matrix[mod]?.VIEW) : fallback;
  };

  const canPos = Boolean(perms?.canAccessPos) && canViewMod('POS', Boolean(perms?.canAccessPos));
  const canAccounts = canViewMod('TAX_INVOICES') || canViewMod('QUOTATIONS');

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [open]);

  const executeSwitch = (target: SalesModuleChoice) => {
    saveLastSalesModulePreference(target, session?.user.id, session?.company.id);
    setOpen(false);
    setPendingTarget(null);

    if (target === currentModule) return;

    if (target === 'ACCOUNTS_SALES') {
      router.push('/sales');
      return;
    }

    if (onSelectLocalModule) {
      onSelectLocalModule(target);
      return;
    }

    router.push(target === 'POS_TILL' ? '/pos?module=pos' : '/pos?module=quick');
  };

  const requestSwitch = (target: SalesModuleChoice) => {
    if (target === currentModule) {
      setOpen(false);
      return;
    }
    if (hasUnsavedData) {
      setOpen(false);
      setPendingTarget(target);
      return;
    }
    executeSwitch(target);
  };

  const activeMeta =
    MODULE_OPTIONS.find((opt) => opt.id === currentModule) ?? MODULE_OPTIONS[0];
  const ActiveIcon = activeMeta.icon;

  return (
    <>
      <div
        className="relative inline-block text-left no-print"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-1.5">
          <span className="hidden sm:inline text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Sales Mode:
          </span>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-label="Select Sales Module"
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-blue-600 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition-colors touch-manipulation"
          >
            <ActiveIcon className="h-3.5 w-3.5 shrink-0" />
            <span>{activeMeta.label}</span>
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
            />
          </button>
        </div>

        {open && (
          <div
            role="listbox"
            aria-label="Sales module options"
            className="absolute left-0 right-auto top-full mt-1.5 w-72 max-w-[calc(100vw-1.5rem)] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl py-1.5 z-50"
          >
            {MODULE_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const isSelected = opt.id === currentModule;
              const allowed =
                opt.id === 'ACCOUNTS_SALES' ? canAccounts : canPos || !canAccounts;
              if (!allowed) return null;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => requestSwitch(opt.id)}
                  className={`w-full text-left px-3 py-2.5 flex items-start gap-2.5 transition-colors touch-manipulation ${
                    isSelected
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-200'
                      : 'text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span
                    className={`h-7 w-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                      isSelected
                        ? 'bg-blue-600 text-white'
                        : 'bg-blue-50 dark:bg-slate-800 text-blue-600 dark:text-blue-400'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2 text-xs font-bold">
                      <span>{opt.label}</span>
                      {opt.id === 'QUICK_SALE' && (
                        <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-200 text-[9px] font-bold">
                          Default
                        </span>
                      )}
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                      {opt.subtitle}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Safe Unsaved-Data Warning Modal */}
      {pendingTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4 no-print"
          onClick={() => setPendingTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden text-xs"
          >
            <div className="px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between font-bold">
              <span className="inline-flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-400" />
                Unsaved Sale Data Detected
              </span>
              <button type="button" onClick={() => setPendingTarget(null)} aria-label="Close warning">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
                {unsavedSummary ||
                  'You have unsaved items or draft entries in your current sales workspace.'}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Switching to{' '}
                <strong>
                  {MODULE_OPTIONS.find((m) => m.id === pendingTarget)?.label}
                </strong>{' '}
                {pendingTarget === 'ACCOUNTS_SALES' || currentModule === 'ACCOUNTS_SALES'
                  ? 'will leave this draft without saving unless you save it first.'
                  : 'will keep your active session, but review your draft lines.'}
              </p>
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPendingTarget(null)}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Stay &amp; Keep Draft
                </button>
                <button
                  type="button"
                  onClick={() => executeSwitch(pendingTarget)}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold"
                >
                  Switch Anyway
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
