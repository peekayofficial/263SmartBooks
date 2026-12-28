'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  KeyRound,
  UserPlus,
  Eye,
  EyeOff,
  Database,
  Sun,
  Moon,
  ArrowRight,
  Lock,
  Wifi,
  WifiOff,
  CalendarDays,
} from 'lucide-react';
import { useApp } from '@/components/AppContext';
import { BrandLogo } from '@/components/BrandLogo';
import { PwaInstallControl } from '@/components/PwaInstallControl';
import {
  getOrCreateDeviceIdentitySync,
  listOfflineUsersForLogin,
  pullOfflineSnapshot,
  saveOfflineUserCredentials,
  verifyOfflineLogin,
} from '@/lib/offline/sync-client';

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
  const { session, darkMode, toggleDarkMode, refreshSession, notify, networkStatus, deviceIdentity } =
    useApp();
  const [mode, setMode] = useState<'signin' | 'register' | 'forgot'>('signin');
  const [password, setPassword] = useState('');
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('');
  const [availableDatabases, setAvailableDatabases] = useState<
    { id: string; name: string; databaseName?: string | null; fiscalYear?: number; isCurrentFiscalYear?: boolean }[]
  >([]);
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

    // Load offline cached databases & users so Company/Financial Year selector works offline too
    listOfflineUsersForLogin()
      .then((users) => {
        if (!active || users.length === 0) return;
        const map = new Map<
          string,
          { id: string; name: string; databaseName?: string | null; fiscalYear?: number; isCurrentFiscalYear?: boolean }
        >();
        for (const u of users) {
          const comp = (u.sessionJson?.company ?? {}) as {
            id?: string;
            name?: string;
            databaseName?: string | null;
            fiscalYear?: number;
            isCurrentFiscalYear?: boolean;
          };
          if (comp.id) {
            map.set(comp.id, {
              id: comp.id,
              name: comp.name || 'Company',
              databaseName: comp.databaseName,
              fiscalYear: comp.fiscalYear,
              isCurrentFiscalYear: comp.isCurrentFiscalYear,
            });
          }
          const comps = Array.isArray(u.sessionJson?.companies)
            ? (u.sessionJson.companies as {
                id: string;
                name: string;
                databaseName?: string | null;
                fiscalYear?: number;
                isCurrentFiscalYear?: boolean;
              }[])
            : [];
          for (const c of comps) {
            if (!map.has(c.id)) map.set(c.id, c);
          }
        }
        if (map.size > 0) {
          setAvailableDatabases(Array.from(map.values()));
        }
      })
      .catch(() => undefined);

    if (typeof navigator === 'undefined' || navigator.onLine) {
      fetch('/api/auth/lookup?mode=databases', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!active || !d?.companies) return;
          if (Array.isArray(d.companies) && d.companies.length > 0) {
            setAvailableDatabases(d.companies);
          }
        })
        .catch(() => undefined);
    }

    return () => {
      active = false;
    };
  }, []);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const dev = getOrCreateDeviceIdentitySync();

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      try {
        const offlineUser = await verifyOfflineLogin({
          password,
          companyId: selectedCompanyId || undefined,
        });
        if (!offlineUser) {
          setError(
            'Offline verification failed. Sign in online at least once on this device to unlock offline access.'
          );
          return;
        }
        await refreshSession();
        const comp = offlineUser.sessionJson.company as { databaseName?: string; name?: string } | undefined;
        notify(`Offline Login: Opened ${comp?.databaseName || comp?.name || 'Company'} locally`, 'info');
        router.push('/');
        return;
      } finally {
        setSubmitting(false);
      }
    }

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sb263-device-uid': dev.deviceUid,
        },
        body: JSON.stringify({
          password,
          companyId: selectedCompanyId || undefined,
          deviceUid: dev.deviceUid,
          deviceName: dev.deviceName,
          platform: dev.platform,
        }),
      });
      if (res.status === 503) {
        const offlineUser = await verifyOfflineLogin({
          password,
          companyId: selectedCompanyId || undefined,
        });
        if (offlineUser) {
          await refreshSession();
          notify('Server unreachable — unlocked company workspace in Offline Mode.', 'info');
          router.push('/');
          return;
        }
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Sign in failed');
        return;
      }
      const meRes = await fetch('/api/auth/me', {
        cache: 'no-store',
        headers: { 'x-sb263-device-uid': dev.deviceUid },
      });
      if (meRes.ok) {
        const meJson = (await meRes.json()) as Record<string, unknown>;
        await saveOfflineUserCredentials({
          companyId: data.companyId,
          userId: data.user.id,
          username: data.user.username || data.user.email || data.user.name,
          email: data.user.email,
          password,
          sessionJson: meJson,
        });
        void pullOfflineSnapshot(data.companyId);
      }
      await refreshSession();
      notify(`Opened ${data.databaseName || data.companyName} as ${data.user.name}`);
      router.push('/');
    } catch {
      const offlineUser = await verifyOfflineLogin({
        password,
        companyId: selectedCompanyId || undefined,
      });
      if (offlineUser) {
        await refreshSession();
        notify('Offline Login: Opened cached company database locally.', 'info');
        router.push('/');
        return;
      }
      setError('Unable to reach server and no matching offline credential cached on this device.');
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
      const dev = getOrCreateDeviceIdentitySync();
      const meRes = await fetch('/api/auth/me', {
        cache: 'no-store',
        headers: { 'x-sb263-device-uid': dev.deviceUid },
      });
      if (meRes.ok) {
        const meJson = (await meRes.json()) as Record<string, unknown>;
        await saveOfflineUserCredentials({
          companyId: data.companyId,
          userId: data.user.id,
          username: regForm.username || regForm.email,
          email: regForm.email,
          password: regForm.password,
          sessionJson: meJson,
        });
        void pullOfflineSnapshot(data.companyId);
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
          <BrandLogo />
          <span className="text-xs text-slate-400 hidden sm:inline">• Partner &amp; POS Suite</span>
        </div>
        <div className="flex items-center gap-2.5">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
              networkStatus === 'OFFLINE'
                ? 'bg-amber-500/20 border-amber-400/40 text-amber-300'
                : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
            }`}
          >
            {networkStatus === 'OFFLINE' ? <WifiOff className="h-3 w-3" /> : <Wifi className="h-3 w-3" />}
            {networkStatus === 'OFFLINE' ? 'OFFLINE MODE' : 'ONLINE'}
          </span>
          {dbHealth && networkStatus !== 'OFFLINE' && (
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono-num border ${
                dbHealth.ok
                  ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                  : 'bg-rose-500/15 border-rose-400/30 text-rose-300'
              }`}
            >
              <Database className="h-3 w-3" />
              {dbHealth.ok ? `Central DB (${dbHealth.latencyMs ?? 0}ms)` : 'DB Offline'}
            </span>
          )}
          <span className="hidden md:inline text-[10px] text-slate-400">
            {deviceIdentity.deviceName}
          </span>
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

      {/* Compact Sign-In Window */}
      <div className="relative z-10 flex-1 flex items-center justify-center p-4">
        <div
          className={`w-full ${
            mode === 'register' ? 'max-w-lg' : 'max-w-md'
          } rounded-2xl overflow-hidden shadow-xl border border-slate-300/80 dark:border-slate-800 bg-white dark:bg-slate-900 transition-all`}
        >
          <div className="bg-gradient-to-r from-[#0f172a] via-[#13203d] to-[#1e3a8a] text-white px-5 py-3 flex items-center justify-between">
            <span className="text-xs font-bold tracking-wide flex items-center gap-2">
              {mode === 'signin' ? (
                <>
                  <Lock className="h-3.5 w-3.5 text-sky-300" /> Open a Company — Enter Password
                </>
              ) : mode === 'forgot' ? (
                <>
                  <KeyRound className="h-3.5 w-3.5 text-sky-300" /> Reset Account Password
                </>
              ) : (
                <>
                  <UserPlus className="h-3.5 w-3.5 text-sky-300" /> Create User Account &amp; Business
                </>
              )}
            </span>
            <span className="text-[10px] font-semibold uppercase tracking-wider text-blue-200">
              Secure Access
            </span>
          </div>

          <div>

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
                    <BrandLogo compact className="!h-12 !w-12 rounded-xl shadow-sm mt-1" />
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
                        Automatically opens your assigned company workspace and role permissions (works offline too).
                      </p>
                    </div>
                  </div>

                  {availableDatabases.length > 0 && (
                    <div className="pt-1">
                      <label
                        htmlFor="login-company-fy"
                        className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1"
                      >
                        <CalendarDays className="h-3.5 w-3.5 text-blue-600" />
                        Company &amp; Financial Year Database
                      </label>
                      <select
                        id="login-company-fy"
                        value={selectedCompanyId}
                        onChange={(e) => setSelectedCompanyId(e.target.value)}
                        className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-medium"
                      >
                        <option value="">CURRENT FINANCIAL YEAR (Automatic Default)</option>
                        {availableDatabases.map((db) => (
                          <option key={db.id} value={db.id}>
                            {db.databaseName || db.name}
                            {db.isCurrentFiscalYear
                              ? ' — CURRENT FINANCIAL YEAR'
                              : db.fiscalYear
                                ? ` (FY ${db.fiscalYear})`
                                : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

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
                  <div className="pt-2 text-center text-[10px] text-slate-500">
                    By signing in, you agree to the{' '}
                    <Link href="/terms" className="text-blue-600 hover:underline font-semibold">
                      263 Smart Books Terms &amp; Conditions
                    </Link>
                    .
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
                      By registering, you agree to our{' '}
                      <Link href="/terms" className="text-blue-600 hover:underline font-semibold">
                        Terms &amp; Conditions
                      </Link>
                      . Admins can add staff under Setup → Users.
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
  );
}
