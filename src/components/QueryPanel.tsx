'use client';

import React from 'react';
import { EyeOff, Search } from 'lucide-react';

interface QueryPanelProps {
  title: string;
  hasQueried: boolean;
  loading?: boolean;
  onQuery: () => void;
  onHide: () => void;
  emptyMessage: string;
  buttonLabel?: string;
  children?: React.ReactNode;
}

export function QueryPanel({
  title,
  hasQueried,
  loading = false,
  onQuery,
  onHide,
  emptyMessage,
  buttonLabel = 'OK — Run Query',
  children,
}: QueryPanelProps) {
  return (
    <div className="mb-5 space-y-4 no-print">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onQuery();
        }}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden"
      >
        <div className="px-4 py-2.5 bg-[#0f172a] text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Search className="h-3.5 w-3.5 text-blue-400" />
            <span className="text-xs font-bold uppercase tracking-wider">{title}</span>
          </div>
          {hasQueried && (
            <button
              type="button"
              onClick={onHide}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-[11px] font-semibold"
            >
              <EyeOff className="h-3 w-3" /> Clear / Hide Figures
            </button>
          )}
        </div>

        <div className="p-4 flex flex-wrap items-center gap-3 text-xs">
          {children}
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-semibold hover:from-blue-700 hover:to-indigo-700 disabled:opacity-60"
          >
            {loading ? 'Querying...' : buttonLabel}
          </button>
        </div>
      </form>

      {!hasQueried && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
          {emptyMessage}
        </div>
      )}
    </div>
  );
}
