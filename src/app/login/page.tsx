'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { KeyRound, ChevronDown } from 'lucide-react';
import { useApp } from '@/components/AppContext';

const DEMO_ACCOUNTS = [
  { label: 'Admin', email: 'admin@263smartbooks.co.zw', role: 'Full Access' },
  { label: 'Accountant', email: 'accountant@263smartbooks.co.zw', role: 'GL & Tax' },
  { label: 'Sales', email: 'sales@263smartbooks.co.zw', role: 'Invoicing' },
  { label: 'Cashier', email: 'cashier@263smartbooks.co.zw', role: 'POS Till' },
  { label: 'Storekeeper', email: 'storekeeper@263smartbooks.co.zw', role: 'Inventory' },
  { label: 'HR / Payroll', email: 'hr@263smartbooks.co.zw', role: 'Payroll' },
];

export default function LoginPage() {
  const router = useRouter();
  const { refreshSession, notify } = useApp();
  const [email, setEmail] = useState('admin@263smartbooks.co.zw');
  const [password, setPassword] = useState('Password123!');
  const [showDemo, setShowDemo] = useState(false);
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
      notify(`Opened workspace as ${data.user.name}`);
      router.push('/');
    } catch {
      setError('Unable to reach server.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#e8ecf1] dark:bg-[#0b1120]">
      {/* Top Quiet Desktop Bar */}
      <div className="bg-[#0f172a] text-white px-5 h-11 flex items-center justify-between border-b border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="h-7 w-7 rounded-md bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center font-bold text-white text-[11px]">
            263
          </div>
          <span className="font-bold text-sm tracking-tight">263smartbooks</span>
          <span className="text-xs text-slate-400 hidden sm:inline">• Partner &amp; POS Suite</span>
        </div>
        <span className="text-[11px] text-slate-400">Open a Company</span>
      </div>

      {/* Centered "Open a Company / Enter a Password" Dialog */}
      <div className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-300 dark:border-slate-700 shadow-lg overflow-hidden">
          <div className="bg-[#1e293b] text-white px-5 py-3 flex items-center justify-between">
            <span className="text-xs font-bold tracking-wide">Open a Company — Enter Credentials</span>
            <KeyRound className="h-4 w-4 text-blue-400" />
          </div>

          <form onSubmit={handleSubmit} className="p-6 space-y-4">
            {error && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <div className="flex items-start gap-4">
              <div className="h-11 w-11 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center font-bold text-white text-sm shrink-0 shadow-sm mt-1">
                263
              </div>
              <div className="flex-1 space-y-3">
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
                    Please Enter your Password
                  </label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="submit"
                disabled={submitting}
                className="px-6 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-xs font-bold shadow-sm disabled:opacity-60"
              >
                {submitting ? 'Opening...' : 'OK'}
              </button>
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowDemo((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              >
                <span>Switch Operator Account</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${showDemo ? 'rotate-180' : ''}`}
                />
              </button>
              {showDemo && (
                <div className="grid grid-cols-3 gap-1.5 mt-2.5">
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
                          ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/30'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="font-semibold truncate">{acc.label}</div>
                      <div className="text-[10px] text-slate-500 truncate">{acc.role}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
