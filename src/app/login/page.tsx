'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, KeyRound, Mail, UserPlus, Eye, EyeOff, X } from 'lucide-react';
import { useApp } from '@/components/AppContext';

interface LookupCompany {
  id: string;
  name: string;
  tradingName: string | null;
  city: string | null;
  country: string | null;
  phone: string | null;
  baseCurrencyCode: string;
}

interface RememberedProfile {
  identifier: string;
  displayName: string;
  companyId: string;
  companyName: string;
  city?: string | null;
  baseCurrencyCode?: string;
}

const STORAGE_KEY = 'sb263_remembered_profiles';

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
  const { session, refreshSession, notify } = useApp();
  const [mode, setMode] = useState<'signin' | 'register' | 'forgot'>('signin');
  const [identifier, setIdentifier] = useState('');
  const [companyQuery, setCompanyQuery] = useState('');
  const [selectedCompanyId, setSelectedCompanyId] = useState('');
  const [matchedUserLabel, setMatchedUserLabel] = useState<string | null>(null);
  const [matchedCompanies, setMatchedCompanies] = useState<LookupCompany[]>([]);
  const [rememberDevice, setRememberDevice] = useState(true);
  const [savedProfiles, setSavedProfiles] = useState<RememberedProfile[]>([]);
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

  const [manualUserEdited, setManualUserEdited] = useState({ fullName: false, username: false });
  const [regForm, setRegForm] = useState({
    email: '',
    fullName: '',
    username: '',
    companyName: '',
    companyPhone: '',
    companyCity: '',
    companyAddress: '',
    companyTaxNumber: '',
    companyVatNumber: '',
    password: '',
    confirmPassword: '',
    baseCurrencyCode: 'USD' as 'USD' | 'ZIG' | 'ZAR' | 'GBP' | 'EUR',
  });

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active || typeof window === 'undefined') return;
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) setSavedProfiles(JSON.parse(raw));
      } catch {}
    });
    return () => {
      active = false;
    };
  }, []);

  // Live autofill of Company Details & Name when Email / Gmail or Company Name is entered
  useEffect(() => {
    if (mode !== 'signin') return;
    const trimmedId = identifier.trim();
    const trimmedComp = companyQuery.trim();
    if (trimmedId.length < 3 && trimmedComp.length < 2) {
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const qs = new URLSearchParams();
        if (trimmedId.length >= 3) qs.set('identifier', trimmedId);
        if (trimmedComp.length >= 2) qs.set('company', trimmedComp);
        const res = await fetch(`/api/auth/lookup?${qs.toString()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (data.found && Array.isArray(data.companies)) {
          setMatchedCompanies(data.companies);
          setMatchedUserLabel(data.displayName ?? null);
          if (data.companies.length > 0 && !selectedCompanyId) {
            setSelectedCompanyId(data.companies[0].id);
            if (!trimmedComp) {
              setCompanyQuery(data.companies[0].tradingName || data.companies[0].name);
            }
          }
        } else {
          setMatchedCompanies([]);
          setMatchedUserLabel(null);
        }
      } catch {}
    }, 260);

    return () => clearTimeout(timer);
  }, [identifier, companyQuery, mode, selectedCompanyId]);

  const handleIdentifierChange = (val: string) => {
    setIdentifier(val);
    setSelectedCompanyId('');
    if (!val.trim() && !companyQuery.trim()) {
      setMatchedCompanies([]);
      setMatchedUserLabel(null);
    }
  };

  const applySavedProfile = (p: RememberedProfile) => {
    setIdentifier(p.identifier);
    setCompanyQuery(p.companyName);
    setSelectedCompanyId(p.companyId);
    setMatchedUserLabel(p.displayName);
    setMatchedCompanies([
      {
        id: p.companyId,
        name: p.companyName,
        tradingName: p.companyName,
        city: p.city ?? null,
        country: null,
        phone: null,
        baseCurrencyCode: p.baseCurrencyCode ?? 'USD',
      },
    ]);
  };

  const removeSavedProfile = (identifierToRemove: string, compId: string) => {
    const next = savedProfiles.filter(
      (p) => !(p.identifier === identifierToRemove && p.companyId === compId)
    );
    setSavedProfiles(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {}
  };

  const persistRememberedProfile = (data: {
    user: { email: string; username?: string | null; name: string };
    companyId: string;
    companyName: string;
    company?: { city?: string | null; baseCurrencyCode?: string };
  }) => {
    if (!rememberDevice) return;
    const entry: RememberedProfile = {
      identifier: identifier.includes('@') ? data.user.email : data.user.username || data.user.email,
      displayName: data.user.name,
      companyId: data.companyId,
      companyName: data.companyName,
      city: data.company?.city ?? null,
      baseCurrencyCode: data.company?.baseCurrencyCode ?? 'USD',
    };
    const next = [
      entry,
      ...savedProfiles.filter(
        (p) => !(p.identifier === entry.identifier && p.companyId === entry.companyId)
      ),
    ].slice(0, 5);
    setSavedProfiles(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {}
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier,
          password,
          companyId: selectedCompanyId || undefined,
          companyName: companyQuery.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Sign in failed');
        return;
      }
      persistRememberedProfile(data);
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
          companyTaxNumber: regForm.companyTaxNumber || undefined,
          companyVatNumber: regForm.companyVatNumber || undefined,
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
      persistRememberedProfile(data);
      await refreshSession();
      notify(`Created company "${data.companyName}" & signed in as ${data.user.username}`);
      router.push('/');
    } catch {
      setError('Unable to reach server.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeCompany = matchedCompanies.find((c) => c.id === selectedCompanyId) ?? matchedCompanies[0];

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
                ? 'Open a Company — Email / Gmail, Username & Password'
                : mode === 'forgot'
                  ? 'Reset Account Password'
                  : 'Create User Account & Business Workspace'}
            </span>
            {mode === 'signin' ? (
              <KeyRound className="h-4 w-4 text-blue-400" />
            ) : (
              <UserPlus className="h-4 w-4 text-blue-400" />
            )}
          </div>

          {/* Active Session Banner so already-logged-in users are never forced to re-login */}
          {session && (
            <div className="px-5 py-3 bg-emerald-50 dark:bg-emerald-950/30 border-b border-emerald-200 dark:border-emerald-900 flex flex-wrap items-center justify-between gap-2 text-xs">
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
                  className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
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
                  className="px-2.5 py-1 rounded border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-semibold"
                >
                  Switch / Log Out
                </button>
              </div>
            </div>
          )}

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
            <form onSubmit={handleSignIn} autoComplete="on" className="p-6 space-y-4">
              {error && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              {/* Quick Fill from Remembered Device Logins (no passwords stored) */}
              {savedProfiles.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500">
                    Quick Fill (Saved on This Device — Password Still Required)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {savedProfiles.map((p) => (
                      <div
                        key={`${p.identifier}-${p.companyId}`}
                        className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-[11px] overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => applySavedProfile(p)}
                          className="px-2.5 py-1 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-left"
                        >
                          <span className="font-semibold text-blue-700 dark:text-blue-300">
                            {p.identifier}
                          </span>
                          <span className="text-slate-400 mx-1">•</span>
                          <span className="text-slate-600 dark:text-slate-300">{p.companyName}</span>
                        </button>
                        <button
                          type="button"
                          aria-label="Remove saved quick login"
                          onClick={() => removeSavedProfile(p.identifier, p.companyId)}
                          className="px-1.5 py-1 text-slate-400 hover:text-red-600"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-start gap-4">
                <div className="h-11 w-11 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center font-bold text-white text-sm shrink-0 shadow-sm mt-1">
                  263
                </div>
                <div className="flex-1 space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Email / Gmail or Username
                    </label>
                    <div className="relative">
                      <Mail className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="login-identifier"
                        name="username"
                        type="text"
                        required
                        autoComplete="username"
                        placeholder="you@gmail.com or username"
                        value={identifier}
                        onChange={(e) => handleIdentifierChange(e.target.value)}
                        className="w-full pl-8 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Company Details (Auto-Detected or Enter Company Name)
                    </label>
                    <div className="relative">
                      <Building2 className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      {matchedCompanies.length > 1 ? (
                        <select
                          value={selectedCompanyId}
                          onChange={(e) => {
                            const cid = e.target.value;
                            setSelectedCompanyId(cid);
                            const found = matchedCompanies.find((c) => c.id === cid);
                            if (found) setCompanyQuery(found.tradingName || found.name);
                          }}
                          className="w-full pl-8 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
                        >
                          {matchedCompanies.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.tradingName || c.name} ({c.baseCurrencyCode}
                              {c.city ? ` • ${c.city}` : ''})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          name="organization"
                          type="text"
                          autoComplete="organization"
                          placeholder="Company name (auto-fills from your Gmail/email)"
                          value={companyQuery}
                          onChange={(e) => {
                            setCompanyQuery(e.target.value);
                            setSelectedCompanyId('');
                          }}
                          className="w-full pl-8 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      )}
                    </div>
                  </div>

                  {activeCompany && (
                    <div className="px-3 py-2 rounded-lg bg-blue-50/80 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 text-[11px] flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-900 dark:text-white">
                          {activeCompany.tradingName || activeCompany.name}
                        </span>
                        {matchedUserLabel && (
                          <span className="text-slate-600 dark:text-slate-300 ml-1.5">
                            ({matchedUserLabel})
                          </span>
                        )}
                        <div className="text-[10px] text-slate-500">
                          {[activeCompany.city, activeCompany.country, activeCompany.phone]
                            .filter(Boolean)
                            .join(' • ') || 'Active Business Workspace'}
                        </div>
                      </div>
                      <span className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-blue-200 dark:border-slate-700 font-mono-num font-bold text-blue-700 dark:text-blue-300">
                        {activeCompany.baseCurrencyCode}
                      </span>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Please Enter your Password
                    </label>
                    <div className="relative">
                      <input
                        id="login-password"
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        placeholder="Enter password"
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

                  <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rememberDevice}
                      onChange={(e) => setRememberDevice(e.target.checked)}
                    />
                    Remember email &amp; company on this device for quick login
                  </label>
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
  );
}
