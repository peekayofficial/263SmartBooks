'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, ChevronDown } from 'lucide-react';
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
      notify(`Signed in as ${data.user.name}`);
      router.push('/');
    } catch {
      setError('Unable to reach server.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#f4f6f9] dark:bg-[#0b1120] p-4">
      <div className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
        <div
          className="h-1.5 w-full"
          style={{
            background: 'linear-gradient(90deg, #00AEEF 0%, #EC008C 65%, #FFF200 100%)',
          }}
        />

        <div className="p-7 space-y-5">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-1.5 flex items-center justify-center shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/printcircuit-logo.png"
                alt="263smartbooks logo"
                className="max-w-full max-h-full object-contain"
              />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                263smartbooks
              </h1>
              <p className="text-xs text-slate-500">Business Accounting &amp; POS</p>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-[#EC008C]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Password
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-[#EC008C]"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#0f172a] hover:bg-slate-800 dark:bg-[#EC008C] dark:hover:bg-[#d4007d] text-white text-sm font-semibold transition-colors disabled:opacity-60"
            >
              {submitting ? 'Signing in...' : 'Sign In'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowDemo((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 py-1"
            >
              <span>Switch Demo Role</span>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showDemo ? 'rotate-180' : ''}`} />
            </button>
            {showDemo && (
              <div className="grid grid-cols-3 gap-1.5 mt-2">
                {DEMO_ACCOUNTS.map((acc) => (
                  <button
                    key={acc.email}
                    type="button"
                    onClick={() => {
                      setEmail(acc.email);
                      setPassword('Password123!');
                    }}
                    className={`text-left p-2 rounded-lg border text-[11px] transition-colors ${
                      email === acc.email
                        ? 'border-[#EC008C] bg-pink-50/60 dark:bg-pink-950/30'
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
        </div>
      </div>
    </div>
  );
}
