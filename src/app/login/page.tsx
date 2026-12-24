'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  KeyRound,
  UserPlus,
  Eye,
  EyeOff,
  ShieldCheck,
  Database,
  Sun,
  Moon,
  ArrowRight,
  Lock,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import { useApp } from '@/components/AppContext';
import { PwaInstallControl } from '@/components/PwaInstallControl';

function deriveFromEmail(email: string) {
  const local = email.split('@')[0]?.trim() ?? '';
  if (!local) return { fullName: '', username: '' };
  const cleanUser = local.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32).toLowerCase();
  const words = local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
  return {
    fullName: words.join(' '),
    username: cleanUser,
  };
}

export default function LoginPage() {
  const router = useRouter();
  const { session, darkMode, toggleDarkMode, refreshSession, notify } = useApp();
  const [mode, setMode] = useState<'signin' | 'register' | 'forgot'>('signin');
  const [password, setPassword] = useState('');
  const [resetForm, setResetForm] = useState({
    identifier: '',
    token: '',
    newPassword: '',
    step: 'request' as 'request' | 'confirm',
  });
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dbHealth, setDbHealth] = useState<{ ok: boolean; latencyMs?: number } | null>(null);

  const [manualUserEdited, setManualUserEdited] = useState({ fullName: false, username: false });
  const [regForm, setRegForm] = useState({
    email: '',
    fullName: '',
    username: '',
    companyName: '',
    companyPhone: '',
    companyCity: '',
    companyAddress: '',
    password: '',
    confirmPassword: '',
    baseCurrencyCode: 'USD' as 'USD' | 'ZIG' | 'ZAR' | 'GBP' | 'EUR',
  });

  useEffect(() => {
    let active = true;
    fetch('/api/health', { cache: 'no-store' })
      .then((r) => r.json())
      .then((h) => {
        if (active) setDbHealth({ ok: Boolean(h.ok), latencyMs: h.latencyMs });
      })
      .catch(() => {
        if (active) setDbHealth({ ok: false });
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Sign in failed');
        return;
      }
      await refreshSession();
      notify(`Opened ${data.companyName} as ${data.user.name}`);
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

  const handleRegEmailChange = (emailVal: string) => {
    const derived = deriveFromEmail(emailVal);
    setRegForm((prev) => ({
      ...prev,
      email: emailVal,
      fullName: !manualUserEdited.fullName && derived.fullName ? derived.fullName : prev.fullName,
      username: !manualUserEdited.username && derived.username ? derived.username : prev.username,
    }));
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
          companyPhone: regForm.companyPhone || undefined,
          companyCity: regForm.companyCity || undefined,
          companyAddress: regForm.companyAddress || undefined,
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
      notify(`Created company "${data.companyName}" & signed in as ${data.user.name}`);
      router.push('/');
    } catch {
      setError('Unable to reach server.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#e8ecf1] dark:bg-[#0b1120] relative overflow-hidden">
      {/* Subtle Ambient Background Polish */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-40 -left-40 h-96 w-96 rounded-full bg-blue-500/10 blur-3xl" />
        <div className="absolute -bottom-40 -right-40 h-96 w-96 rounded-full bg-indigo-500/10 blur-3xl" />
      </div>

      {/* Top Executive Navigation Bar */}
      <header className="relative z-10 bg-[#0f172a] text-white px-5 h-12 flex items-center justify-between border-b border-slate-800 shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="h-7 w-7 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center font-bold text-white text-[11px] shadow-xs">
            263
          </div>
          <span className="font-bold text-sm tracking-tight">263smartbooks</span>
          <span className="text-xs text-slate-400 hidden sm:inline">• Partner &amp; POS Suite</span>
        </div>
        <div className="flex items-center gap-2.5">
          {dbHealth && (
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono-num border ${
                dbHealth.ok
                  ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                  : 'bg-rose-500/15 border-rose-400/30 text-rose-300'
              }`}
            >
              <Database className="h-3 w-3" />
              {dbHealth.ok ? `System Online (${dbHealth.latencyMs ?? 0}ms)` : 'System Check'}
            </span>
          )}
          <button
            type="button"
            onClick={toggleDarkMode}
            title={darkMode ? 'Light Mode' : 'Dark Mode'}
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 transition-colors"
          >
            {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
          <PwaInstallControl variant="header" />
        </div>
      </header>

      {/* Main Executive Sign-In Container */}
      <div className="relative z-10 flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 rounded-2xl overflow-hidden shadow-2xl border border-slate-300/80 dark:border-slate-800 bg-white dark:bg-slate-900">
          {/* Left Executive Brand Column */}
          <div className="lg:col-span-5 bg-gradient-to-br from-[#0f172a] via-[#13203d] to-[#1e3a8a] text-white p-7 flex flex-col justify-between relative overflow-hidden">
            <div className="absolute -bottom-16 -right-16 h-48 w-48 rounded-full bg-sky-400/10 blur-2xl pointer-events-none" />
            <div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-semibold text-blue-200 mb-5">
                <Sparkles className="h-3 w-3 text-sky-300" />
                Enterprise Accounting &amp; Retail Suite
              </div>
              <h1 className="text-2xl font-bold tracking-tight leading-snug">
                263smartbooks
              </h1>
              <p className="text-xs text-blue-100/85 mt-2 leading-relaxed">
                Centralised double-entry General Ledger, 263 POS daily till, 263 Accounts invoicing,
                multi-warehouse FIFO/WAC inventory, and Zimbabwe PAYE/NSSA payroll.
              </p>

              <div className="mt-6 space-y-2.5 text-xs text-blue-100">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <span>Password-only fast staff login &amp; RBAC controls</span>
                </div>
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <span>Multi-Currency (USD, ZiG, ZAR, GBP, EUR)</span>
                </div>
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <span>Real-time 263 POS ↔ 263 Accounts sync</span>
                </div>
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <span>Encrypted daily backups &amp; tamper-resistant audit logs</span>
                </div>
              </div>
            </div>

            <div className="mt-8 pt-4 border-t border-white/15 flex items-center justify-between text-[11px] text-blue-200/80">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
                Encrypted Session Security
              </span>
              <span className="font-mono-num">v2.0</span>
            </div>
          </div>

          {/* Right Form Card */}
          <div className="lg:col-span-7 flex flex-col justify-between bg-white dark:bg-slate-900">
            <div>
              <div className="bg-slate-50 dark:bg-slate-800/60 px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <span className="text-xs font-bold tracking-wide text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  {mode === 'signin' ? (
                    <>
                      <Lock className="h-3.5 w-3.5 text-blue-600" /> Open a Company — Enter Password
                    </>
                  ) : mode === 'forgot' ? (
                    <>
                      <KeyRound className="h-3.5 w-3.5 text-blue-600" /> Reset Account Password
                    </>
                  ) : (
                    <>
                      <UserPlus className="h-3.5 w-3.5 text-blue-600" /> Create User Account &amp; Business
                    </>
                  )}
                </span>
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Secure Access
                </span>
              </div>

              {/* Active Session Banner so already-logged-in users are never logged out automatically */}
              {session && (
                <div className="px-6 py-3 bg-emerald-50 dark:bg-emerald-950/30 border-b border-emerald-200 dark:border-emerald-900 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-bold text-emerald-800 dark:text-emerald-300">
                      Signed in as {session.user.name}
                    </span>
                    <span className="text-emerald-700 dark:text-emerald-400 ml-1">
                      ({session.company.tradingName || session.company.name})
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => router.push('/')}
                      className="px-3 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-xs"
                    >
                      Open Workspace →
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch('/api/auth/logout', { method: 'POST' });
                        await refreshSession();
                        notify('Logged out cleanly.');
                      }}
                      className="px-2.5 py-1 rounded-md border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-semibold"
                    >
                      Switch / Log Out
                    </button>
                  </div>
                </div>
              )}

              {/* Mode Tabs */}
              <div className="grid grid-cols-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-xs font-semibold">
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
                  Sign In (Password Only)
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
                <form onSubmit={handleSignIn} autoComplete="off" className="p-6 sm:p-7 space-y-5">
                  {error && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                      {error}
                    </div>
                  )}

                  <div className="flex items-start gap-4">
                    <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center font-bold text-white text-sm shrink-0 shadow-sm mt-1">
                      263
                    </div>
                    <div className="flex-1">
                      <label
                        htmlFor="login-password"
                        className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Please Enter your Password
                      </label>
                      <div className="relative">
                        <input
                          id="login-password"
                          name="password"
                          type={showPassword ? 'text' : 'password'}
                          required
                          autoFocus
                          autoComplete="current-password"
                          placeholder="Enter staff or admin password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="w-full px-3.5 py-2.5 pr-10 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600 shadow-xs"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                          tabIndex={-1}
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1.5">
                        Automatically opens your assigned company workspace and role permissions.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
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
                      className="inline-flex items-center gap-1.5 px-7 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-xs font-bold shadow-md disabled:opacity-60 transition-all"
                    >
                      {submitting ? 'Opening...' : 'OK'}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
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
                          Email / Gmail or Username
                        </label>
                        <input
                          required
                          placeholder="you@gmail.com or username"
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
                <form onSubmit={handleRegister} autoComplete="on" className="p-6 space-y-3 text-xs">
                  {error && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                      {error}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Email / Gmail (Auto-fills your Name &amp; Username)
                      </label>
                      <input
                        name="email"
                        type="email"
                        required
                        autoComplete="email"
                        placeholder="you@gmail.com or user@company.co.zw"
                        value={regForm.email}
                        onChange={(e) => handleRegEmailChange(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Full Name
                      </label>
                      <input
                        name="name"
                        required
                        autoComplete="name"
                        placeholder="e.g. Percival Kufamusarira"
                        value={regForm.fullName}
                        onChange={(e) => {
                          setManualUserEdited((p) => ({ ...p, fullName: true }));
                          setRegForm({ ...regForm, fullName: e.target.value });
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Username
                      </label>
                      <input
                        name="username"
                        required
                        autoComplete="username"
                        placeholder="e.g. percival.k"
                        value={regForm.username}
                        onChange={(e) => {
                          setManualUserEdited((p) => ({ ...p, username: true }));
                          setRegForm({ ...regForm, username: e.target.value });
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                      />
                    </div>

                    <div className="sm:col-span-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                      <div className="font-bold text-slate-500 uppercase text-[10px] tracking-wider mb-1">
                        Company Details
                      </div>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Company / Business Name
                      </label>
                      <input
                        name="organization"
                        required
                        autoComplete="organization"
                        placeholder="e.g. Print Circuit (Pvt) Ltd"
                        value={regForm.companyName}
                        onChange={(e) => setRegForm({ ...regForm, companyName: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Company Phone
                      </label>
                      <input
                        name="tel"
                        autoComplete="tel"
                        placeholder="+263 71..."
                        value={regForm.companyPhone}
                        onChange={(e) => setRegForm({ ...regForm, companyPhone: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        City &amp; Base Currency
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          name="city"
                          autoComplete="address-level2"
                          placeholder="Harare"
                          value={regForm.companyCity}
                          onChange={(e) => setRegForm({ ...regForm, companyCity: e.target.value })}
                          className="flex-1 min-w-0 px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                        />
                        <select
                          value={regForm.baseCurrencyCode}
                          onChange={(e) =>
                            setRegForm({
                              ...regForm,
                              baseCurrencyCode: e.target.value as typeof regForm.baseCurrencyCode,
                            })
                          }
                          className="w-20 px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                        >
                          <option value="USD">USD</option>
                          <option value="ZIG">ZiG</option>
                          <option value="ZAR">ZAR</option>
                          <option value="GBP">GBP</option>
                          <option value="EUR">EUR</option>
                        </select>
                      </div>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Business Address (Optional)
                      </label>
                      <input
                        name="street-address"
                        autoComplete="street-address"
                        placeholder="Street & suburb"
                        value={regForm.companyAddress}
                        onChange={(e) => setRegForm({ ...regForm, companyAddress: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Password (8+ chars, Upper, Lower, Digit &amp; Special)
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        autoComplete="new-password"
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
                        autoComplete="new-password"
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
      </div>
    </div>
  );
}
