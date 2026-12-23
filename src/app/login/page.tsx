'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { KeyRound, ChevronDown, UserPlus, Eye, EyeOff } from 'lucide-react';
import { useApp } from '@/components/AppContext';

const DEMO_ACCOUNTS = [
  { label: 'Admin', username: 'admin', email: 'admin@263smartbooks.co.zw', role: 'Full Access' },
  { label: 'Accountant', username: 'accountant', email: 'accountant@263smartbooks.co.zw', role: 'GL & Tax' },
  { label: 'Sales', username: 'sales', email: 'sales@263smartbooks.co.zw', role: 'Invoicing' },
  { label: 'Cashier', username: 'cashier', email: 'cashier@263smartbooks.co.zw', role: 'POS Till' },
  { label: 'Storekeeper', username: 'storekeeper', email: 'storekeeper@263smartbooks.co.zw', role: 'Inventory' },
  { label: 'HR / Payroll', username: 'hr', email: 'hr@263smartbooks.co.zw', role: 'Payroll' },
];

export default function LoginPage() {
  const router = useRouter();
  const { refreshSession, notify } = useApp();
  const [mode, setMode] = useState<'signin' | 'register' | 'forgot'>('signin');
  const [identifier, setIdentifier] = useState('admin');
  const [password, setPassword] = useState('Password123!');
  const [resetForm, setResetForm] = useState({ identifier: '', token: '', newPassword: '', step: 'request' as 'request' | 'confirm' });
  const [showPassword, setShowPassword] = useState(false);
  const [showDemo, setShowDemo] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [regForm, setRegForm] = useState({
    companyName: '',
    fullName: '',
    username: '',
    email: '',
    password: '',
    confirmPassword: '',
    baseCurrencyCode: 'USD' as 'USD' | 'ZIG' | 'ZAR' | 'GBP' | 'EUR',
  });

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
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

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const payload =
        resetForm.step === 'request'
          ? { action: 'REQUEST_RESET', identifier: resetForm.identifier }
          : { action: 'CONFIRM_RESET', token: resetForm.token, newPassword: resetForm.newPassword };
      const res = await fetch('/api/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Password reset failed');
        return;
      }
      if (resetForm.step === 'request') {
        notify(data.message ?? 'Reset request recorded. Obtain token from Administrator in Security Center.');
        setResetForm((p) => ({ ...p, step: 'confirm' }));
      } else {
        notify('Password updated. Sign in with your new password.');
        setResetForm({ identifier: '', token: '', newPassword: '', step: 'request' });
        setMode('signin');
      }
    } catch {
      setError('Unable to reach server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (regForm.password !== regForm.confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: regForm.companyName,
          fullName: regForm.fullName,
          username: regForm.username,
          email: regForm.email,
          password: regForm.password,
          baseCurrencyCode: regForm.baseCurrencyCode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Account registration failed');
        return;
      }
      await refreshSession();
      notify(`Created company "${data.companyName}" & signed in as ${data.user.username}`);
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

      {/* Centered "Open a Company / Create Account" Dialog */}
      <div className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-xl border border-slate-300 dark:border-slate-700 shadow-lg overflow-hidden">
          <div className="bg-[#1e293b] text-white px-5 py-3 flex items-center justify-between">
            <span className="text-xs font-bold tracking-wide">
              {mode === 'signin'
                ? 'Open a Company — Enter Username & Password'
                : 'Create User Account & Business Workspace'}
            </span>
            {mode === 'signin' ? (
              <KeyRound className="h-4 w-4 text-blue-400" />
            ) : (
              <UserPlus className="h-4 w-4 text-blue-400" />
            )}
          </div>

          {/* Mode Tabs */}
          <div className="grid grid-cols-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setError(null);
              }}
              className={`py-2.5 transition-colors ${
                mode === 'signin'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 border-b-2 border-blue-600'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Sign In (Existing User)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`py-2.5 transition-colors ${
                mode === 'register'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 border-b-2 border-blue-600'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              + Create User Account
            </button>
          </div>

          {mode === 'signin' ? (
            <form onSubmit={handleSignIn} className="p-6 space-y-4">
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
                      Username or Email
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. admin or user@company.co.zw"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Please Enter your Password
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full px-3 py-2 pr-9 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        tabIndex={-1}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2">
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register');
                      setError(null);
                    }}
                    className="text-xs font-semibold text-blue-600 hover:underline text-left"
                  >
                    New business? Create User Account →
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('forgot');
                      setError(null);
                    }}
                    className="text-[11px] text-slate-500 hover:text-blue-600 hover:underline text-left"
                  >
                    Forgot Password? Reset via Token
                  </button>
                </div>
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
                  <span>Switch Demo Operator Account</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${showDemo ? 'rotate-180' : ''}`}
                  />
                </button>
                {showDemo && (
                  <div className="grid grid-cols-3 gap-1.5 mt-2.5">
                    {DEMO_ACCOUNTS.map((acc) => (
                      <button
                        key={acc.username}
                        type="button"
                        onClick={() => {
                          setIdentifier(acc.username);
                          setPassword('Password123!');
                        }}
                        className={`text-left p-2 rounded border text-[11px] transition-colors ${
                          identifier === acc.username || identifier === acc.email
                            ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/30'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <div className="font-semibold truncate">@{acc.username}</div>
                        <div className="text-[10px] text-slate-500 truncate">{acc.role}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </form>
          ) : mode === 'forgot' ? (
            <form onSubmit={handlePasswordReset} className="p-6 space-y-3 text-xs">
              {error && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}
              {resetForm.step === 'request' ? (
                <>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Username or Email
                    </label>
                    <input
                      required
                      placeholder="e.g. cashier or user@company.co.zw"
                      value={resetForm.identifier}
                      onChange={(e) => setResetForm({ ...resetForm, identifier: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div className="flex items-center justify-between pt-2">
                    <button
                      type="button"
                      onClick={() => setResetForm((p) => ({ ...p, step: 'confirm' }))}
                      className="text-blue-600 hover:underline"
                    >
                      Already have a reset token?
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="px-4 py-2 rounded-lg bg-blue-600 text-white font-bold"
                    >
                      {submitting ? 'Submitting...' : 'Request Reset'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Reset Token
                    </label>
                    <input
                      required
                      placeholder="Paste reset token"
                      value={resetForm.token}
                      onChange={(e) => setResetForm({ ...resetForm, token: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      New Strong Password (8+ chars, Upper/Lower/Digit/Symbol)
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={resetForm.newPassword}
                      onChange={(e) => setResetForm({ ...resetForm, newPassword: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div className="flex items-center justify-between pt-2">
                    <button
                      type="button"
                      onClick={() => setMode('signin')}
                      className="text-slate-500 hover:underline"
                    >
                      ← Back to Sign In
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="px-4 py-2 rounded-lg bg-blue-600 text-white font-bold"
                    >
                      {submitting ? 'Saving...' : 'Confirm New Password'}
                    </button>
                  </div>
                </>
              )}
            </form>
          ) : (
            <form onSubmit={handleRegister} className="p-6 space-y-3 text-xs">
              {error && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Company / Business Name
                  </label>
                  <input
                    required
                    placeholder="e.g. Harare Precision Hardware (Pvt) Ltd"
                    value={regForm.companyName}
                    onChange={(e) => setRegForm({ ...regForm, companyName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Full Name
                  </label>
                  <input
                    required
                    placeholder="e.g. Percival Kufamusarira"
                    value={regForm.fullName}
                    onChange={(e) => setRegForm({ ...regForm, fullName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Username
                  </label>
                  <input
                    required
                    placeholder="e.g. percival.k"
                    value={regForm.username}
                    onChange={(e) => setRegForm({ ...regForm, username: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="user@company.co.zw"
                    value={regForm.email}
                    onChange={(e) => setRegForm({ ...regForm, email: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Base Currency
                  </label>
                  <select
                    value={regForm.baseCurrencyCode}
                    onChange={(e) =>
                      setRegForm({
                        ...regForm,
                        baseCurrencyCode: e.target.value as typeof regForm.baseCurrencyCode,
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="USD">USD — US Dollar</option>
                    <option value="ZIG">ZiG — Zimbabwe Gold</option>
                    <option value="ZAR">ZAR — South African Rand</option>
                    <option value="GBP">GBP — British Pound</option>
                    <option value="EUR">EUR — Euro</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Password (8+ chars, Upper, Lower, Digit &amp; Special)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={regForm.password}
                    onChange={(e) => setRegForm({ ...regForm, password: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Confirm Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={regForm.confirmPassword}
                    onChange={(e) => setRegForm({ ...regForm, confirmPassword: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-slate-800">
                <span className="text-[11px] text-slate-500">
                  Note: Admins can add extra company staff under Setup → Users.
                </span>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold shadow-sm disabled:opacity-60"
                >
                  {submitting ? 'Creating...' : 'Create Account'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
