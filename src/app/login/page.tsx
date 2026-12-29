'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Moon,
  Send,
  Sparkles,
  Store,
  Sun,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useApp } from '@/components/AppContext';
import { BrandLogo } from '@/components/BrandLogo';
import { PwaInstallControl } from '@/components/PwaInstallControl';
import {
  getOrCreateDeviceIdentitySync,
  pullOfflineSnapshot,
  saveOfflineUserCredentials,
  verifyOfflineLogin,
} from '@/lib/offline/sync-client';

function evaluatePasswordStrength(pwd: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  valid: boolean;
  hint: string;
} {
  if (!pwd) return { score: 0, label: '', valid: false, hint: 'At least 8 characters' };
  const hasLen = pwd.length >= 8;
  const hasUpper = /[A-Z]/.test(pwd);
  const hasLower = /[a-z]/.test(pwd);
  const hasDigit = /\d/.test(pwd);
  const hasSpecial = /[^A-Za-z0-9]/.test(pwd);
  const passed = [hasLen, hasUpper, hasLower, hasDigit, hasSpecial].filter(Boolean).length;
  const valid = hasLen && hasUpper && hasLower && hasDigit && hasSpecial;

  if (passed <= 2) return { score: 1, label: 'Weak', valid, hint: 'Add uppercase, number & symbol' };
  if (passed === 3) return { score: 2, label: 'Fair', valid, hint: 'Add a number or special character' };
  if (passed === 4) return { score: 3, label: 'Good', valid, hint: 'Almost there — meet all 4 checks' };
  return { score: 4, label: 'Strong', valid, hint: 'Strong password ready' };
}

export default function LoginPage() {
  const router = useRouter();
  const { session, darkMode, toggleDarkMode, refreshSession, notify, networkStatus, deviceIdentity } =
    useApp();

  const [mode, setMode] = useState<'signin' | 'register' | 'forgot'>('signin');
  const [regStep, setRegStep] = useState<1 | 2 | 3>(1);
  const [useJoinCode, setUseJoinCode] = useState(false);

  const [loginEmail, setLoginEmail] = useState('');
  const [showEmailLogin, setShowEmailLogin] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showRegPwd, setShowRegPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [resetForm, setResetForm] = useState({
    identifier: '',
    token: '',
    newPassword: '',
    step: 'request' as 'request' | 'confirm',
  });

  const [regForm, setRegForm] = useState({
    email: '',
    password: '',
    companyName: '',
    joinCode: '',
    baseCurrencyCode: 'USD' as 'USD' | 'ZIG' | 'ZAR' | 'GBP' | 'EUR',
    startingPlan: 'TRIAL_30D' as
      | 'TRIAL_30D'
      | 'FREE'
      | 'BASIC'
      | 'BUSINESS'
      | 'PREMIUM',
  });
  const [createdSummary, setCreatedSummary] = useState<{
    email: string;
    companyName: string;
    startingPlan?: string;
  } | null>(null);
  const [verificationState, setVerificationState] = useState<{
    dispatched: boolean;
    provider?: string;
    error?: string;
    verified?: boolean;
  } | null>(null);
  const [verifyCodeInput, setVerifyCodeInput] = useState('');
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [resendingEmail, setResendingEmail] = useState(false);

  useEffect(() => {
    // Keep lightweight online check silent so DB infrastructure names are never exposed on login UI
    fetch('/api/health', { cache: 'no-store' }).catch(() => undefined);

    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const verifyToken = sp.get('verifyToken');
    const verified = sp.get('verified');
    const verifyError = sp.get('verifyError');
    const verifiedEmail = sp.get('email');

    if (verifyToken) {
      void (async () => {
        try {
          const res = await fetch('/api/auth/verify-email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'VERIFY_TOKEN', token: verifyToken }),
          });
          const d = await res.json();
          if (res.ok && d.verified) {
            setVerificationState({ dispatched: true, verified: true });
            notify(`Email verified for ${d.email}! You can now sign in or open your shop.`);
          } else {
            setError(d.error ?? 'Email verification link is invalid or expired.');
          }
        } catch {
          setError('Unable to verify email token right now.');
        }
      })();
    } else if (verified === '1') {
      void Promise.resolve().then(() => {
        setVerificationState({ dispatched: true, verified: true });
        notify(
          verifiedEmail
            ? `Email confirmed for ${verifiedEmail}! Sign in to open your shop.`
            : 'Email address confirmed!'
        );
      });
    } else if (verifyError) {
      void Promise.resolve().then(() => {
        setError('Verification link is invalid or expired. Sign in or request a new confirmation email.');
      });
    }
  }, [notify]);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const dev = getOrCreateDeviceIdentitySync();

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      try {
        const offlineUser = await verifyOfflineLogin({
          username: showEmailLogin && loginEmail.trim() ? loginEmail.trim() : undefined,
          password,
        });
        if (!offlineUser) {
          setError(
            'Offline verification failed. Sign in online at least once on this device to unlock offline access.'
          );
          return;
        }
        await refreshSession();
        notify('Opened your shop workspace in Offline Mode.', 'info');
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
          identifier: showEmailLogin && loginEmail.trim() ? loginEmail.trim() : undefined,
          password,
          deviceUid: dev.deviceUid,
          deviceName: dev.deviceName,
          platform: dev.platform,
        }),
      });
      if (res.status === 503) {
        const offlineUser = await verifyOfflineLogin({
          username: showEmailLogin && loginEmail.trim() ? loginEmail.trim() : undefined,
          password,
        });
        if (offlineUser) {
          await refreshSession();
          notify('Server unreachable — unlocked workspace in Offline Mode.', 'info');
          router.push('/');
          return;
        }
      }
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 403 && data.needsEmailVerification && data.email) {
          setCreatedSummary({
            email: data.email,
            companyName: data.companyName || 'Your Shop',
          });
          setVerificationState({
            dispatched: true,
            verified: false,
            error: data.error,
          });
          setVerifyCodeInput('');
          setMode('register');
          setRegStep(3);
        }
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
      const isPlatformAdminUser =
        data.user?.username?.toLowerCase() === 'admin' ||
        data.user?.email?.toLowerCase() === '263smartbooks@gmail.com';
      notify(
        isPlatformAdminUser
          ? 'Welcome, 263 Smartbooks Admin'
          : `Welcome back, ${data.user.name}`
      );
      router.push('/');
    } catch {
      const offlineUser = await verifyOfflineLogin({ password });
      if (offlineUser) {
        await refreshSession();
        notify('Offline Login: Opened cached shop locally.', 'info');
        router.push('/');
        return;
      }
      setError('Unable to reach server and no matching offline credential cached on this device.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStep1Continue = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!regForm.email.trim() || !regForm.email.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }
    const strength = evaluatePasswordStrength(regForm.password);
    if (!strength.valid) {
      setError(
        'Password must be at least 8 characters and include uppercase, lowercase, a number, and a special character (e.g. !@#$).'
      );
      return;
    }
    setRegStep(2);
  };

  const handleGoogleAutofill = () => {
    const emailInput = document.getElementById('reg-email') as HTMLInputElement | null;
    if (emailInput) {
      emailInput.focus();
    }
    notify('Select your saved Gmail from your browser autofill or enter your email below.', 'info');
  };

  const handleCreateShopSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (useJoinCode && regForm.joinCode.trim().length < 4) {
      setError('Enter the Shop Join Code provided by your shop owner.');
      return;
    }
    if (!useJoinCode && regForm.companyName.trim().length < 2) {
      setError('Enter your business or shop name.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: regForm.email.trim(),
          password: regForm.password,
          companyName: useJoinCode ? undefined : regForm.companyName.trim(),
          joinCode: useJoinCode ? regForm.joinCode.trim() : undefined,
          baseCurrencyCode: regForm.baseCurrencyCode,
          startingPlan: useJoinCode ? undefined : regForm.startingPlan,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Could not create shop account');
        return;
      }

      // Do NOT open workspace session until the user actually verifies their email
      setCreatedSummary({
        email: regForm.email.trim(),
        companyName: data.companyName,
      });
      setVerificationState(
        data.emailVerification
          ? {
              dispatched: Boolean(data.emailVerification.dispatched),
              provider: data.emailVerification.provider,
              error: data.emailVerification.error,
              verified: false,
            }
          : { dispatched: false, verified: false }
      );
      setVerifyCodeInput('');
      setRegStep(3);
      notify(
        data.emailVerification?.dispatched
          ? `Verification email sent to ${regForm.email.trim()}. Enter the 6-digit code or click the link to open "${data.companyName}".`
          : `Shop "${data.companyName}" created — verification required before login.`,
        data.emailVerification?.dispatched ? 'success' : 'info'
      );
    } catch {
      setError('Unable to reach server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    const email = (createdSummary?.email || regForm.email).trim();
    if (!email) return;
    setResendingEmail(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'RESEND', email }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error ?? 'Could not resend verification email.');
        return;
      }
      setVerificationState({
        dispatched: Boolean(d.dispatched),
        provider: d.provider,
        error: d.error,
        verified: Boolean(d.alreadyVerified),
      });
      notify(
        d.dispatched
          ? d.message || `Verification link & 6-digit code sent to ${email}.`
          : d.message || 'Verification code regenerated on server.',
        d.dispatched ? 'success' : 'info'
      );
    } catch {
      setError('Unable to reach server to resend verification email.');
    } finally {
      setResendingEmail(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = (createdSummary?.email || regForm.email).trim();
    const code = verifyCodeInput.trim();
    if (!email || code.length < 4) {
      setError('Enter the 6-digit verification code from your email.');
      return;
    }
    setVerifyingCode(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'VERIFY_CODE', email, code }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error ?? 'Invalid or expired verification code.');
        return;
      }
      setVerificationState((prev) => ({
        dispatched: prev?.dispatched ?? true,
        provider: prev?.provider,
        verified: true,
      }));
      const dev = getOrCreateDeviceIdentitySync();
      const meRes = await fetch('/api/auth/me', {
        cache: 'no-store',
        headers: { 'x-sb263-device-uid': dev.deviceUid },
      });
      if (meRes.ok) {
        const meJson = (await meRes.json()) as Record<string, unknown>;
        const u = meJson.user as { id?: string; username?: string | null } | undefined;
        const c = meJson.company as { id?: string } | undefined;
        if (c?.id && u?.id && regForm.password) {
          await saveOfflineUserCredentials({
            companyId: c.id,
            userId: u.id,
            username: u.username || email,
            email,
            password: regForm.password,
            sessionJson: meJson,
          });
        }
        if (c?.id) void pullOfflineSnapshot(c.id);
      }
      await refreshSession();
      notify(`Email confirmed for ${email}! Opening your shop...`);
      router.push('/');
    } catch {
      setError('Unable to verify code right now.');
    } finally {
      setVerifyingCode(false);
    }
  };

  const handleCheckVerifiedAndEnter = async () => {
    const email = (createdSummary?.email || regForm.email).trim();
    if (!email) {
      setError('Missing shop account email address.');
      return;
    }
    setVerifyingCode(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'CHECK_STATUS', email }),
      });
      const d = await res.json();
      if (!res.ok || !d.verified) {
        setError(
          d.error ??
            `Your email (${email}) is NOT verified yet. Open the confirmation email and click the verification link or enter the 6-digit code.`
        );
        return;
      }
      setVerificationState((prev) => ({
        dispatched: prev?.dispatched ?? true,
        provider: prev?.provider,
        verified: true,
      }));
      await refreshSession();
      notify(`Email confirmed for ${email}! Opening your shop...`);
      router.push('/');
    } catch {
      setError('Unable to check email verification status right now.');
    } finally {
      setVerifyingCode(false);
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
        notify(data.message ?? 'Reset request recorded. Obtain token from Administrator.');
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

  const strength = evaluatePasswordStrength(regForm.password);

  return (
    <div className="min-h-screen flex flex-col bg-[#e8ecf1] dark:bg-[#0b1120] relative overflow-hidden">
      {/* Subtle Blue Ambient Glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-40 -left-40 h-96 w-96 rounded-full bg-blue-500/15 blur-3xl" />
        <div className="absolute -bottom-40 -right-40 h-96 w-96 rounded-full bg-sky-500/15 blur-3xl" />
      </div>

      {/* Minimal Clean Header (No DB exposure) */}
      <header className="relative z-10 bg-[#0f172a] text-white px-4 sm:px-6 h-12 flex items-center justify-between border-b border-slate-800 shadow-sm">
        <div className="flex items-center gap-2.5">
          <BrandLogo />
          <span className="text-xs text-blue-200 hidden sm:inline">• 263 Smart Books</span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
              networkStatus === 'OFFLINE'
                ? 'bg-amber-500/20 border-amber-400/40 text-amber-300'
                : 'bg-blue-500/20 border-blue-400/40 text-blue-200'
            }`}
          >
            {networkStatus === 'OFFLINE' ? <WifiOff className="h-3 w-3" /> : <Wifi className="h-3 w-3" />}
            {networkStatus === 'OFFLINE' ? 'OFFLINE' : 'ONLINE'}
          </span>
          <span className="hidden md:inline text-[10px] text-slate-400">{deviceIdentity.deviceName}</span>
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

      {/* Main Centered Auth Card */}
      <div className="relative z-10 flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl overflow-hidden shadow-xl border border-slate-300/80 dark:border-slate-800 bg-white dark:bg-slate-900">
          {/* Active Session Banner if user already signed in */}
          {session && regStep !== 3 && (
            <div className="px-5 py-3 bg-blue-50 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-bold text-blue-900 dark:text-blue-200">
                  Signed in as {session.user.name}
                </span>
                <span className="text-blue-700 dark:text-blue-300 ml-1">
                  ({session.company.tradingName || session.company.name})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => router.push('/')}
                  className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold"
                >
                  Open Shop →
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await fetch('/api/auth/logout', { method: 'POST' });
                    await refreshSession();
                    notify('Signed out.');
                  }}
                  className="px-2.5 py-1 rounded-lg border border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 font-semibold"
                >
                  Switch
                </button>
              </div>
            </div>
          )}

          {/* Decor Gradient Header Bar + Segmented Sign In / Create your shop Bar */}
          <div className="bg-gradient-to-r from-[#0b1736] via-[#122b66] to-[#1d4ed8] px-4 pt-3.5 pb-3 text-white border-b border-blue-900/50">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-9 w-9 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0 shadow-xs">
                  <BrandLogo compact className="!h-7 !w-7 rounded-lg" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-extrabold tracking-tight text-white truncate">
                    263 Smartbooks
                  </div>
                  <div className="text-[11px] text-blue-100/85 truncate">
                    263 Accounts &amp; POS Suite
                  </div>
                </div>
              </div>
              <span className="shrink-0 px-2.5 py-0.5 rounded-full bg-white/12 border border-white/20 text-[10px] font-bold text-blue-100">
                {mode === 'register' ? `New Shop · Step ${regStep}/3` : mode === 'forgot' ? 'Reset Access' : 'Workspace Access'}
              </span>
            </div>

            {mode !== 'forgot' && !(mode === 'register' && regStep === 3) && (
              <div className="mt-3 grid grid-cols-2 p-1 gap-1.5 rounded-2xl bg-white/95 dark:bg-slate-900/95 border border-blue-200/70 dark:border-slate-700 shadow-sm">
                <button
                  type="button"
                  onClick={() => {
                    setMode('signin');
                    setError(null);
                  }}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                    mode === 'signin'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs ring-1 ring-slate-200 dark:ring-slate-600'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setRegStep(1);
                    setError(null);
                  }}
                  className={`py-2 px-3 rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 ${
                    mode === 'register'
                      ? 'bg-gradient-to-r from-[#1e40af] to-[#2563eb] text-white shadow-sm ring-1 ring-blue-300/60'
                      : 'bg-[#e3ecff] hover:bg-[#d5e3ff] text-[#1d4ed8] dark:bg-blue-950/60 dark:hover:bg-blue-900/60 dark:text-blue-200 border border-blue-300/80 dark:border-blue-700'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  <span>Create your shop</span>
                </button>
              </div>
            )}
          </div>

          {/* SIGN IN (Clean Password-Only Entry — Company/FY/Databases hidden) */}
          {mode === 'signin' && (
            <form onSubmit={handleSignIn} autoComplete="off" className="p-6 sm:p-7 space-y-5">
              <div className="flex items-center gap-3">
                <BrandLogo compact className="!h-11 !w-11 rounded-xl shadow-xs" />
                <div>
                  <h1 className="text-lg font-extrabold text-slate-900 dark:text-white leading-tight">
                    Sign in to 263smartbooks
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Enter your password to open your workspace
                  </p>
                </div>
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="login-password"
                    className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300"
                  >
                    <Lock className="h-3.5 w-3.5 text-blue-600" /> Password
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowEmailLogin((v) => !v)}
                    className="text-[11px] font-bold text-blue-600 hover:underline"
                  >
                    {showEmailLogin ? 'Use Password Only' : 'Sign in with Shop Email + Password'}
                  </button>
                </div>

                {showEmailLogin && (
                  <div className="mb-2.5">
                    <input
                      id="login-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      placeholder="Shop account email (e.g. you@example.com)"
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                )}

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
                    className="w-full px-3.5 py-2.5 pr-10 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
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
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#0f172a] hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-sm font-bold shadow-md disabled:opacity-60 transition-all"
              >
                {submitting ? 'Opening...' : 'Sign In'}
                <ArrowRight className="h-4 w-4" />
              </button>

              {/* Highlighted Create Your Shop Callout */}
              <div className="p-3.5 rounded-xl bg-gradient-to-r from-blue-50 to-sky-50 dark:from-blue-950/50 dark:to-slate-900 border-2 border-blue-400/70 dark:border-blue-600/70 flex items-center justify-between gap-3">
                <div className="text-xs">
                  <div className="font-extrabold text-blue-900 dark:text-blue-100">
                    New business or shop?
                  </div>
                  <div className="text-[11px] text-blue-700 dark:text-blue-300">
                    Free to start · 30-day Premium trial
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setRegStep(1);
                    setError(null);
                  }}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-xs font-extrabold shadow-sm"
                >
                  Create your shop <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode('forgot');
                    setError(null);
                  }}
                  className="text-slate-500 hover:text-blue-600 hover:underline"
                >
                  Forgot password?
                </button>
                <Link href="/terms" className="text-[11px] text-blue-600 hover:underline font-semibold">
                  Terms &amp; Conditions
                </Link>
              </div>
            </form>
          )}

          {/* CREATE YOUR SHOP — Clean 3-Step Flow (Inspired by screenshots, Blue theme, Go Back enabled) */}
          {mode === 'register' && (
            <div className="p-6 sm:p-7 space-y-5">
              {/* Top Step Brand Header + Always-Visible Go Back */}
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    if (regStep === 1) {
                      setMode('signin');
                    } else if (regStep === 2) {
                      setRegStep(1);
                    } else {
                      setRegStep(2);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 transition-colors"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>{regStep === 1 ? 'Back to Sign In' : 'Go Back'}</span>
                </button>
                <span className="px-2.5 py-0.5 rounded-full bg-blue-100 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 text-[10px] font-bold">
                  Step {regStep} of 3
                </span>
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}

              {/* STEP 1: Create your shop (Email + Password Strength) */}
              {regStep === 1 && (
                <form onSubmit={handleStep1Continue} autoComplete="on" className="space-y-4">
                  <div>
                    <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      Create your shop
                    </h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Free to start · Includes 30-day free Premium trial.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleGoogleAutofill}
                    className="w-full py-2.5 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/60 text-xs font-bold flex items-center justify-center gap-2 transition-colors"
                  >
                    <span className="h-4 w-4 rounded-full bg-blue-600 text-white text-[10px] font-black flex items-center justify-center">
                      G
                    </span>
                    Sign up with Google / Autofill Email
                  </button>

                  <div className="flex items-center gap-3 text-[11px] text-slate-400">
                    <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
                    <span>or sign up with email</span>
                    <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
                  </div>

                  <div>
                    <label htmlFor="reg-email" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Email
                    </label>
                    <input
                      id="reg-email"
                      name="email"
                      type="email"
                      required
                      autoComplete="email"
                      placeholder="you@example.com"
                      value={regForm.email}
                      onChange={(e) => setRegForm({ ...regForm, email: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div>
                    <label htmlFor="reg-pwd" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Password
                    </label>
                    <div className="relative">
                      <input
                        id="reg-pwd"
                        name="new-password"
                        type={showRegPwd ? 'text' : 'password'}
                        required
                        minLength={8}
                        autoComplete="new-password"
                        placeholder="At least 8 characters (A-z, 0-9, !@#)"
                        value={regForm.password}
                        onChange={(e) => setRegForm({ ...regForm, password: e.target.value })}
                        className="w-full px-3.5 py-2.5 pr-10 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRegPwd((v) => !v)}
                        aria-label={showRegPwd ? 'Hide password' : 'Show password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        tabIndex={-1}
                      >
                        {showRegPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    {/* 4-segment Password Strength Meter */}
                    <div className="grid grid-cols-4 gap-1.5 mt-2">
                      {[1, 2, 3, 4].map((bar) => (
                        <div
                          key={bar}
                          className={`h-1 rounded-full transition-colors ${
                            strength.score >= bar
                              ? strength.score === 4
                                ? 'bg-blue-600'
                                : strength.score >= 3
                                  ? 'bg-sky-500'
                                  : strength.score === 2
                                    ? 'bg-amber-500'
                                    : 'bg-rose-500'
                              : 'bg-slate-200 dark:bg-slate-800'
                          }`}
                        />
                      ))}
                    </div>
                    <div className="flex items-center justify-between text-[11px] mt-1">
                      <span className="text-slate-500">
                        {strength.label ? `Password strength: ${strength.label}` : strength.hint}
                      </span>
                      {strength.label && !strength.valid && (
                        <span className="text-amber-600 font-medium">{strength.hint}</span>
                      )}
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold shadow-md transition-colors"
                  >
                    Create account
                  </button>

                  <p className="text-center text-[11px] text-slate-500">
                    By creating an account you agree to the{' '}
                    <Link href="/terms" className="text-blue-600 underline font-semibold">
                      Terms and Conditions
                    </Link>
                    .
                  </p>

                  <div className="text-center text-xs text-slate-600 dark:text-slate-400">
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setMode('signin');
                        setError(null);
                      }}
                      className="font-bold text-blue-600 hover:underline"
                    >
                      Sign in
                    </button>
                  </div>
                </form>
              )}

              {/* STEP 2: What's your shop called? (or Join existing shop with a code) */}
              {regStep === 2 && (
                <form onSubmit={handleCreateShopSubmit} className="space-y-4">
                  <div>
                    <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      {useJoinCode ? 'Enter your shop code' : "What's your shop called?"}
                    </h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {useJoinCode
                        ? 'Ask your shop owner or manager for their Shop Hub join code.'
                        : 'You can change it later in Shop Hub.'}
                    </p>
                  </div>

                  {!useJoinCode ? (
                    <>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Business name
                        </label>
                        <input
                          required
                          autoFocus
                          placeholder="e.g. Acme Trading"
                          value={regForm.companyName}
                          onChange={(e) => setRegForm({ ...regForm, companyName: e.target.value })}
                          className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Your main money
                        </label>
                        <select
                          value={regForm.baseCurrencyCode}
                          onChange={(e) =>
                            setRegForm({
                              ...regForm,
                              baseCurrencyCode: e.target.value as typeof regForm.baseCurrencyCode,
                            })
                          }
                          className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold"
                        >
                          <option value="USD">US Dollar (USD)</option>
                          <option value="ZIG">Zimbabwe Gold (ZiG)</option>
                          <option value="ZAR">South African Rand (ZAR)</option>
                          <option value="GBP">British Pound (GBP)</option>
                          <option value="EUR">Euro (EUR)</option>
                        </select>
                        <p className="text-[11px] text-slate-500 mt-1">
                          You can add more currencies later.
                        </p>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Choose starting plan
                        </label>
                        <select
                          value={regForm.startingPlan}
                          onChange={(e) =>
                            setRegForm({
                              ...regForm,
                              startingPlan: e.target.value as typeof regForm.startingPlan,
                            })
                          }
                          className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-blue-400 dark:border-blue-700 bg-blue-50/50 dark:bg-slate-800 font-bold"
                        >
                          <option value="TRIAL_30D">
                            30-Day Free Premium Trial (Recommended — Full Access)
                          </option>
                          <option value="FREE">Free Plan ($0 — 10 items, 1 user)</option>
                          <option value="BASIC">Basic Plan ($1.50/mo or $18/yr — after 30d trial or PIN)</option>
                          <option value="BUSINESS">Business Plan ($4.50/mo or $45/yr — after 30d trial or PIN)</option>
                          <option value="PREMIUM">Premium Plan ($9.50/mo or $95/yr — Unlimited)</option>
                        </select>
                        <p className="text-[11px] text-slate-500 mt-1">
                          Start free on the 30-day Premium trial or pick your plan anytime; paid PIN days stack after your trial ends.
                        </p>
                      </div>
                    </>
                  ) : (
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Shop Join Code
                      </label>
                      <input
                        required
                        autoFocus
                        placeholder="e.g. PRIN-ERWN"
                        value={regForm.joinCode}
                        onChange={(e) =>
                          setRegForm({ ...regForm, joinCode: e.target.value.toUpperCase() })
                        }
                        className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono-num font-bold uppercase text-center tracking-wider"
                      />
                    </div>
                  )}

                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setRegStep(1);
                        setError(null);
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold shrink-0"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" /> Back
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="flex-1 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold shadow-md disabled:opacity-60 transition-colors"
                    >
                      {submitting
                        ? 'Setting up...'
                        : useJoinCode
                          ? 'Join this shop'
                          : 'Create my shop'}
                    </button>
                  </div>

                  <div className="text-center text-xs text-slate-500 space-y-2 pt-1">
                    <div>
                      Signing up as <strong className="text-slate-800 dark:text-slate-200">{regForm.email}</strong>.{' '}
                      <button
                        type="button"
                        onClick={() => setRegStep(1)}
                        className="text-blue-600 font-bold hover:underline"
                      >
                        Change
                      </button>
                    </div>
                    <div>
                      <span className="text-slate-400">
                        {useJoinCode ? 'Starting your own business?' : "Working in someone else's shop?"}
                      </span>{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setUseJoinCode((v) => !v);
                          setError(null);
                        }}
                        className="block mx-auto mt-0.5 text-blue-600 font-bold hover:underline"
                      >
                        {useJoinCode ? 'Create a new shop instead' : 'Join with a code'}
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {/* STEP 3: Confirm your email / Enter Shop */}
              {regStep === 3 && (
                <div className="space-y-4 text-center">
                  <div className="h-12 w-12 rounded-2xl bg-blue-50 dark:bg-blue-950/70 text-blue-600 flex items-center justify-center mx-auto">
                    <Mail className="h-6 w-6" />
                  </div>
                  <div>
                    <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      {verificationState?.verified ? 'Email verified!' : 'Confirm your email'}
                    </h1>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                      Shop <strong>{createdSummary?.companyName}</strong> is ready under{' '}
                      <strong>{createdSummary?.email || regForm.email}</strong>.
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Confirming your email keeps your shop recoverable if you forget your password.
                    </p>
                  </div>

                  <div
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[11px] font-bold ${
                      verificationState?.verified
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                        : verificationState?.dispatched
                          ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                          : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {verificationState?.verified
                        ? `Verified ${createdSummary?.email || regForm.email}`
                        : verificationState?.dispatched
                          ? `Verification link & 6-digit code emailed to ${createdSummary?.email || regForm.email}`
                          : verificationState?.error ||
                            `Could not send external email to ${createdSummary?.email || regForm.email} — ask Admin to enable Gmail SMTP / Resend in Settings.`}
                    </span>
                  </div>

                  {!verificationState?.verified && (
                    <form onSubmit={handleVerifyCode} className="flex items-center gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="Enter 6-digit code"
                        value={verifyCodeInput}
                        onChange={(e) => setVerifyCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        className="flex-1 px-3 py-2 text-center tracking-[0.25em] font-mono-num font-bold text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <button
                        type="submit"
                        disabled={verifyingCode || verifyCodeInput.length < 4}
                        className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold shrink-0"
                      >
                        {verifyingCode ? 'Checking...' : 'Verify Code'}
                      </button>
                    </form>
                  )}

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-left text-xs overflow-hidden">
                    <button
                      type="button"
                      disabled={resendingEmail || Boolean(verificationState?.verified)}
                      onClick={() => void handleResendVerification()}
                      className="w-full px-3.5 py-2.5 flex items-center gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 font-semibold disabled:opacity-50"
                    >
                      <Send className="h-4 w-4 text-blue-600" />
                      <span>
                        {resendingEmail ? 'Sending verification email...' : 'Send confirmation email again'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('signin');
                        setError(null);
                      }}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/60 font-semibold"
                    >
                      <span className="flex items-center gap-2.5">
                        <Store className="h-4 w-4 text-blue-600" />
                        <span>Back to Sign In</span>
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={verifyingCode}
                    onClick={() => void handleCheckVerifiedAndEnter()}
                    className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-bold shadow-md"
                  >
                    {verifyingCode
                      ? 'Checking Verification...'
                      : verificationState?.verified
                        ? 'Open My Shop →'
                        : "I've Clicked the Email Link — Open Shop"}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* PASSWORD RESET FLOW */}
          {mode === 'forgot' && (
            <form onSubmit={handlePasswordReset} className="p-6 space-y-3 text-xs">
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
                  <KeyRound className="h-4 w-4 text-blue-600" />
                  Reset Account Password
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMode('signin');
                    setError(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> Go Back
                </button>
              </div>

              {error && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}

              {resetForm.step === 'request' ? (
                <>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Email or Username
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
                      className="text-blue-600 hover:underline font-semibold"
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
                      New Strong Password (8+ chars, A-z, 0-9, !@#)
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
                      onClick={() => setResetForm({ identifier: '', token: '', newPassword: '', step: 'request' })}
                      className="text-slate-500 hover:underline"
                    >
                      ← Back
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="px-4 py-2 rounded-lg bg-blue-600 text-white font-bold"
                    >
                      {submitting ? 'Saving...' : 'Confirm Password'}
                    </button>
                  </div>
                </>
              )}

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setMode('signin')}
                  className="text-slate-500 hover:text-blue-600 hover:underline"
                >
                  ← Back to Sign In
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
