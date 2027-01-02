'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Copy,
  History,
  KeyRound,
  Lock,
  Power,
  RefreshCw,
  Search,
  ShieldAlert,
  Unlock,
  UserPlus,
  X,
} from 'lucide-react';
import { useApp } from '@/components/AppContext';

interface CentralCompanySummary {
  id: string;
  name: string;
  legalName: string;
  isSuspended: boolean;
  fiscalYear: number;
}

interface CentralUserRow {
  id: string;
  username: string | null;
  email: string;
  phone: string | null;
  name: string;
  isActive: boolean;
  loginEnabled: boolean;
  isPlatformAdmin: boolean;
  failedLoginAttempts: number;
  lockedUntil: string | null;
  suspendedUntil: string | null;
  suspensionReason: string | null;
  passwordChangedAt: string | null;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  activeSessionsCount: number;
  companyAccess: Array<{
    membershipId: string;
    companyId: string;
    companyName: string;
    role: string;
    branchAccessMode: string;
  }>;
}

interface CentralMetrics {
  totalCompanies: number;
  totalUsers: number;
  activeUsers: number;
  suspendedUsers: number;
  lockedAccounts: number;
  passwordResetRequests: number;
  activeSessionsCount: number;
}

interface AuditItem {
  id: string;
  actorName: string;
  actorRole: string;
  targetUsername: string | null;
  companyName: string | null;
  action: string;
  result: string;
  ipAddress: string | null;
  createdAt: string;
}

export function CentralAdminUserDirectory({ onMutated }: { onMutated?: () => void }) {
  const { notify } = useApp();
  const [scope, setScope] = useState<'SUPER_ADMIN_PLATFORM' | 'COMPANY_ADMIN'>('COMPANY_ADMIN');
  const [metrics, setMetrics] = useState<CentralMetrics | null>(null);
  const [companies, setCompanies] = useState<CentralCompanySummary[]>([]);
  const [users, setUsers] = useState<CentralUserRow[]>([]);
  const [recentActions, setRecentActions] = useState<AuditItem[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(false);

  // One-time temporary password reveal modal (never persisted on screen or API later)
  const [tempReveal, setTempReveal] = useState<{
    username: string;
    tempPassword?: string;
    resetUrl?: string;
  } | null>(null);

  // Security history inspection modal
  const [historyData, setHistoryData] = useState<{
    user: { id: string; name: string; username: string | null; email: string };
    auditLogs: AuditItem[];
    loginAttempts: Array<{
      id: string;
      success: boolean;
      failureReason: string | null;
      ipAddress: string | null;
      createdAt: string;
    }>;
    resetHistory: Array<{
      id: string;
      deliveryMethod: string | null;
      expiresAt: string;
      usedAt: string | null;
      createdAt: string;
    }>;
    passwordChangeHistory: Array<{
      id: string;
      algorithm: string;
      changeReason: string | null;
      createdAt: string;
    }>;
  } | null>(null);

  // Create user inline form
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: '',
    username: '',
    email: '',
    phone: '',
    companyId: '',
    role: 'SALESPERSON',
    generateTempPassword: true,
    password: '',
  });

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (searchQ.trim()) qs.set('q', searchQ.trim());
      if (selectedCompanyId) qs.set('companyId', selectedCompanyId);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);

      const res = await fetch(`/api/admin/users?${qs.toString()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const d = await res.json();
      setScope(d.scope);
      setMetrics(d.metrics);
      setCompanies(d.companies ?? []);
      setUsers(d.users ?? []);
      setRecentActions(d.recentAdminActions ?? []);
      if (!createForm.companyId && d.companies?.[0]?.id) {
        setCreateForm((prev) => ({ ...prev, companyId: d.companies[0].id }));
      }
    } finally {
      setLoading(false);
    }
  }, [searchQ, selectedCompanyId, statusFilter, createForm.companyId]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadDirectory();
    });
    return () => {
      active = false;
    };
  }, [loadDirectory]);

  const callUserEndpoint = async (
    userId: string,
    pathSuffix: string,
    body?: Record<string, unknown>,
    method: 'POST' | 'PATCH' | 'GET' = 'POST'
  ) => {
    const res = await fetch(`/api/admin/users/${userId}${pathSuffix}`, {
      method,
      headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Security action failed', 'error');
      return null;
    }
    return d;
  };

  const handleResetPassword = async (u: CentralUserRow, mode: 'TEMP_PASSWORD' | 'RESET_LINK') => {
    const d = await callUserEndpoint(u.id, '/reset-password', {
      mode,
      forceChangeOnLogin: true,
      revokeSessions: true,
      sendEmail: mode === 'RESET_LINK',
    });
    if (!d) return;
    if (d.temporaryPasswordOnce || d.resetUrlOnce) {
      setTempReveal({
        username: u.username ?? u.email,
        tempPassword: d.temporaryPasswordOnce,
        resetUrl: d.resetUrlOnce,
      });
    }
    notify(`Password reset issued for ${u.name}. Active sessions revoked.`);
    await loadDirectory();
    onMutated?.();
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: createForm.name,
        username: createForm.username,
        email: createForm.email || null,
        phone: createForm.phone || null,
        companyId: createForm.companyId || undefined,
        role: createForm.role,
        generateTempPassword: createForm.generateTempPassword,
        password: createForm.generateTempPassword ? undefined : createForm.password,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to create user', 'error');
      return;
    }
    if (d.temporaryPasswordOnce) {
      setTempReveal({
        username: d.user.username ?? d.user.email,
        tempPassword: d.temporaryPasswordOnce,
      });
    }
    notify(`Created user ${d.user.name} safely.`);
    setShowCreate(false);
    setCreateForm((p) => ({ ...p, name: '', username: '', email: '', phone: '', password: '' }));
    await loadDirectory();
    onMutated?.();
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-bold text-sm flex items-center gap-2 text-slate-900 dark:text-white">
              <KeyRound className="h-4 w-4 text-blue-600" />
              <span>
                Central Administrator Password &amp; User Control (
                {scope === 'SUPER_ADMIN_PLATFORM' ? 'Platform Super Admin' : 'Company Admin Scope'})
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Argon2id hashing, single-use temporary passwords, session revocation, password history &amp; audit logging.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold"
            >
              <UserPlus className="h-3.5 w-3.5" /> New User
            </button>
            <button
              type="button"
              onClick={() => void loadDirectory()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>

        {metrics && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {[
              { label: 'Companies', val: metrics.totalCompanies },
              { label: 'Total Users', val: metrics.totalUsers },
              { label: 'Active Users', val: metrics.activeUsers },
              { label: 'Suspended', val: metrics.suspendedUsers },
              { label: 'Locked', val: metrics.lockedAccounts },
              { label: 'Reset Tokens', val: metrics.passwordResetRequests },
            ].map((m) => (
              <div
                key={m.label}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-2.5"
              >
                <div className="text-[10px] text-slate-500 uppercase font-semibold">{m.label}</div>
                <div className="text-base font-bold font-mono-num text-slate-900 dark:text-white">
                  {m.val}
                </div>
              </div>
            ))}
          </div>
        )}

        {showCreate && (
          <form
            onSubmit={handleCreateUser}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 p-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/40 dark:bg-blue-950/20"
          >
            <input
              required
              placeholder="Full Name *"
              value={createForm.name}
              onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
              className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <input
              required
              placeholder="Username *"
              value={createForm.username}
              onChange={(e) => setCreateForm({ ...createForm, username: e.target.value })}
              className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <input
              type="email"
              placeholder="Email (optional)"
              value={createForm.email}
              onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })}
              className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <input
              placeholder="Phone (optional)"
              value={createForm.phone}
              onChange={(e) => setCreateForm({ ...createForm, phone: e.target.value })}
              className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            {scope === 'SUPER_ADMIN_PLATFORM' && (
              <select
                value={createForm.companyId}
                onChange={(e) => setCreateForm({ ...createForm, companyId: e.target.value })}
                className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
            <select
              value={createForm.role}
              onChange={(e) => setCreateForm({ ...createForm, role: e.target.value })}
              className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="SALESPERSON">Salesperson</option>
              <option value="CASHIER">Cashier</option>
              <option value="ACCOUNTANT">Accountant</option>
              <option value="FINANCE_MANAGER">Finance Manager</option>
              <option value="BUSINESS_OWNER">Business Owner</option>
              <option value="SYSTEM_ADMIN">Company Admin</option>
            </select>
            <label className="flex items-center gap-2 font-semibold px-2">
              <input
                type="checkbox"
                checked={createForm.generateTempPassword}
                onChange={(e) =>
                  setCreateForm({ ...createForm, generateTempPassword: e.target.checked })
                }
              />
              Auto Temp Password (Change on Login)
            </label>
            {!createForm.generateTempPassword && (
              <input
                type="password"
                required
                placeholder="Strong Password *"
                value={createForm.password}
                onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
                className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            )}
            <div className="flex items-center gap-2">
              <button type="submit" className="px-3 py-1.5 rounded bg-blue-600 text-white font-bold">
                Create Account
              </button>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="Search by username, email, phone, or company..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          {scope === 'SUPER_ADMIN_PLATFORM' && (
            <select
              value={selectedCompanyId}
              onChange={(e) => setSelectedCompanyId(e.target.value)}
              aria-label="Filter by Company"
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
            >
              <option value="">All Registered Companies ({companies.length})</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by Status"
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="SUSPENDED">Suspended</option>
            <option value="LOCKED">Locked</option>
            <option value="INACTIVE">Deactivated</option>
            <option value="RESET_REQUIRED">Force Reset Pending</option>
          </select>
        </div>

        <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
              <tr>
                <th className="p-2.5">User / Contact</th>
                <th className="p-2.5">Company Access &amp; Role</th>
                <th className="p-2.5">Security State</th>
                <th className="p-2.5">Sessions</th>
                <th className="p-2.5 text-right">Admin Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const isLocked = Boolean(u.lockedUntil && new Date(u.lockedUntil) > new Date());
                const isSuspended = Boolean(
                  u.suspendedUntil && new Date(u.suspendedUntil) > new Date()
                );
                return (
                  <tr
                    key={u.id}
                    className="border-b last:border-b-0 border-slate-100 dark:border-slate-800"
                  >
                    <td className="p-2.5">
                      <div className="font-bold text-slate-900 dark:text-white">
                        {u.name} {u.isPlatformAdmin && <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">SUPER ADMIN</span>}
                      </div>
                      <div className="text-[11px] font-mono-num text-slate-500">
                        @{u.username ?? '—'} · {u.email}
                        {u.phone ? ` · ${u.phone}` : ''}
                      </div>
                    </td>
                    <td className="p-2.5">
                      <div className="flex flex-wrap gap-1">
                        {u.companyAccess.map((ca) => (
                          <span
                            key={ca.membershipId}
                            className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold"
                          >
                            {ca.companyName} ({ca.role})
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="p-2.5 space-x-1">
                      {!u.isActive || !u.loginEnabled ? (
                        <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-700 font-semibold">
                          Deactivated
                        </span>
                      ) : isLocked ? (
                        <span className="px-2 py-0.5 rounded bg-red-100 text-red-700 font-semibold">
                          Locked
                        </span>
                      ) : isSuspended ? (
                        <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                          Suspended
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 font-semibold">
                          Active
                        </span>
                      )}
                      {u.mustChangePassword && (
                        <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 text-[10px] font-semibold">
                          Pwd Reset Req
                        </span>
                      )}
                    </td>
                    <td className="p-2.5 font-mono-num">{u.activeSessionsCount} active</td>
                    <td className="p-2.5 text-right space-x-1 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void handleResetPassword(u, 'TEMP_PASSWORD')}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-blue-600 text-white font-semibold"
                        title="Generate one-time temporary password & force change on next login"
                      >
                        <KeyRound className="h-3 w-3" /> Temp Reset
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const d = await callUserEndpoint(u.id, '/force-password-change', {
                            revokeSessions: true,
                          });
                          if (d) {
                            notify(`Forced password change on next login for ${u.name}.`);
                            await loadDirectory();
                          }
                        }}
                        className="px-2 py-1 rounded border border-indigo-300 text-indigo-700 dark:text-indigo-300 font-semibold"
                      >
                        Force Change
                      </button>
                      {u.activeSessionsCount > 0 && (
                        <button
                          type="button"
                          onClick={async () => {
                            const d = await callUserEndpoint(u.id, '/revoke-sessions', {
                              reason: 'Terminated from Central Security Dashboard',
                            });
                            if (d) {
                              notify(`Revoked ${d.sessionsRevoked} session(s) for ${u.name}.`);
                              await loadDirectory();
                              onMutated?.();
                            }
                          }}
                          className="px-2 py-1 rounded bg-rose-600 text-white font-semibold"
                        >
                          Revoke
                        </button>
                      )}
                      {u.isActive && u.loginEnabled && !isSuspended && !isLocked ? (
                        <button
                          type="button"
                          onClick={async () => {
                            const d = await callUserEndpoint(u.id, '/deactivate', {
                              reason: 'Deactivated by administrator',
                            });
                            if (d) {
                              notify(`Deactivated ${u.name} & terminated active sessions.`);
                              await loadDirectory();
                              onMutated?.();
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-300 text-amber-700 font-semibold"
                        >
                          <Lock className="h-3 w-3" /> Deactivate
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            const d = await callUserEndpoint(u.id, '/activate');
                            if (d) {
                              notify(`Activated & unlocked ${u.name}.`);
                              await loadDirectory();
                              onMutated?.();
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-600 text-white font-semibold"
                        >
                          <Unlock className="h-3 w-3" /> Activate
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          const d = await callUserEndpoint(u.id, '/security-history', undefined, 'GET');
                          if (d) setHistoryData(d);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 font-semibold"
                      >
                        <History className="h-3 w-3" /> History
                      </button>
                    </td>
                  </tr>
                );
              })}
              {users.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-4 text-center text-slate-500">
                    No matching accounts found in this scope.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {recentActions.length > 0 && (
          <div className="border-t border-slate-200 dark:border-slate-800 pt-3">
            <div className="font-bold text-slate-700 dark:text-slate-200 mb-2 flex items-center gap-1.5">
              <ShieldAlert className="h-3.5 w-3.5 text-blue-600" />
              <span>Recent Central Security Actions ({recentActions.length})</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
              {recentActions.slice(0, 6).map((a) => (
                <div
                  key={a.id}
                  className="flex items-center justify-between px-2.5 py-1.5 rounded bg-slate-50 dark:bg-slate-800/50 text-[11px]"
                >
                  <span>
                    <strong>{a.actorName}</strong> · <span className="font-mono-num">{a.action}</span>{' '}
                    {a.targetUsername ? `→ ${a.targetUsername}` : ''}
                  </span>
                  <span className="font-mono-num text-slate-500">
                    {new Date(a.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* One-time Temporary Password Display Modal */}
      {tempReveal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 shadow-xl overflow-hidden">
            <div className="px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between font-bold">
              <span>One-Time Temporary Credentials (@{tempReveal.username})</span>
              <button type="button" onClick={() => setTempReveal(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-amber-700 dark:text-amber-300 font-semibold">
                Copy and deliver this credential securely now. Existing passwords are never stored in plaintext and this temporary password will not be displayed again.
              </p>
              {tempReveal.tempPassword && (
                <div className="flex items-center gap-2 p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono-num text-sm font-bold">
                  <span className="flex-1 select-all">{tempReveal.tempPassword}</span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(tempReveal.tempPassword || '');
                      notify('Temporary password copied.');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 text-white text-xs"
                  >
                    <Copy className="h-3.5 w-3.5" /> Copy
                  </button>
                </div>
              )}
              {tempReveal.resetUrl && (
                <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 break-all font-mono-num text-[11px]">
                  {tempReveal.resetUrl}
                </div>
              )}
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setTempReveal(null)}
                  className="px-4 py-1.5 rounded-lg bg-[#0f172a] text-white font-bold"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* User Security History Drawer/Modal */}
      {historyData && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 shadow-xl">
            <div className="px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between font-bold sticky top-0">
              <span>
                Security History — {historyData.user.name} (@{historyData.user.username ?? historyData.user.email})
              </span>
              <button type="button" onClick={() => setHistoryData(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 space-y-4">
              <div>
                <div className="font-bold mb-1 flex items-center gap-1.5">
                  <Power className="h-3.5 w-3.5 text-blue-600" /> Password &amp; Reset History
                </div>
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                  {historyData.passwordChangeHistory.map((p) => (
                    <div key={p.id} className="px-3 py-1.5 flex justify-between">
                      <span>
                        <strong>{p.changeReason || 'PASSWORD_SET'}</strong> ({p.algorithm})
                      </span>
                      <span className="font-mono-num text-slate-500">
                        {new Date(p.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                  {historyData.passwordChangeHistory.length === 0 && (
                    <div className="px-3 py-2 text-slate-500">No password history events yet.</div>
                  )}
                </div>
              </div>

              <div>
                <div className="font-bold mb-1">Recent Login Attempts</div>
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                  {historyData.loginAttempts.slice(0, 10).map((la) => (
                    <div key={la.id} className="px-3 py-1.5 flex justify-between">
                      <span>
                        <strong className={la.success ? 'text-emerald-600' : 'text-rose-600'}>
                          {la.success ? 'SUCCESS' : 'FAILED'}
                        </strong>{' '}
                        {la.failureReason ? `(${la.failureReason})` : ''} · IP: {la.ipAddress ?? '—'}
                      </span>
                      <span className="font-mono-num text-slate-500">
                        {new Date(la.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                  {historyData.loginAttempts.length === 0 && (
                    <div className="px-3 py-2 text-slate-500">No recorded login attempts.</div>
                  )}
                </div>
              </div>

              <div>
                <div className="font-bold mb-1">Security Audit Trail</div>
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                  {historyData.auditLogs.slice(0, 12).map((al) => (
                    <div key={al.id} className="px-3 py-1.5 flex justify-between">
                      <span>
                        <strong>{al.action}</strong> by {al.actorName} ({al.result})
                      </span>
                      <span className="font-mono-num text-slate-500">
                        {new Date(al.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                  {historyData.auditLogs.length === 0 && (
                    <div className="px-3 py-2 text-slate-500">No security audit logs yet.</div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
