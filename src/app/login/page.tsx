'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Lock, Building2, ArrowRight } from 'lucide-react';
import { useApp } from '@/components/AppContext';

const DEMO_ACCOUNTS = [
  { label: 'System Admin', email: 'admin@263smartbooks.co.zw', role: 'Full Access' },
  { label: 'Accountant', email: 'accountant@263smartbooks.co.zw', role: 'GL & Tax' },
  { label: 'Sales Manager', email: 'sales@263smartbooks.co.zw', role: 'Invoicing' },
  { label: 'Cashier (POS)', email: 'cashier@263smartbooks.co.zw', role: 'POS Till' },
  { label: 'Storekeeper', email: 'storekeeper@263smartbooks.co.zw', role: 'Inventory' },
  { label: 'HR / Payroll', email: 'hr@263smartbooks.co.zw', role: 'Payroll' },
];

export default function LoginPage() {
  const router = useRouter();
  const { refreshSession, notify } = useApp();
  const [email, setEmail] = useState('admin@263smartbooks.co.zw');
  const [password, setPassword] = useState('Password123!');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Sign in failed');
        return;
      }
      await refreshSession();
      notify(`Opened company as ${data.user.name}`);
      router.push('/');
    } catch {
      setError('Unable to reach server.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#f1f4f8] dark:bg-[#0b1120] p-4">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-lg overflow-hidden">
        {/* Crisp Navy Window Title Header */}
        <div className="bg-[#0f172a] text-white px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-blue-600 flex items-center justify-center font-bold text-xs">
              263
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight">263smartbooks</div>
              <div className="text-[11px] text-slate-400">Open Company & Authenticate</div>
            </div>
          </div>
          <Lock className="h-4 w-4 text-slate-400" />
        </div>

        <div className="p-6 space-y-5">
          <div className="flex items-center gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <Building2 className="h-5 w-5 text-blue-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                Selected Company
              </div>
              <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                Zambezi Hardware & Electrical (Pvt) Ltd (USD)
              </div>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Operator Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Password
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#0f172a] hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-sm font-semibold transition-colors disabled:opacity-60"
            >
              {submitting ? 'Opening Company...' : 'OK — Open Workspace'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
              Quick Operator Switch (Password: Password123!)
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => {
                    setEmail(acc.email);
                    setPassword('Password123!');
                  }}
                  className={`text-left p-2 rounded border text-[11px] transition-colors ${
                    email === acc.email
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <div className="font-semibold truncate">{acc.label}</div>
                  <div className="text-[10px] text-slate-500 truncate">{acc.role}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
