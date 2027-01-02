'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Lock,
  Unlock,
  CheckCircle2,
  XCircle,
  HardDriveDownload,
  RotateCcw,
  Save,
  Plus,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { CentralAdminUserDirectory } from '@/components/CentralAdminUserDirectory';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';

type SecurityTab = 'overview' | 'users' | 'roles' | 'approvals' | 'audit' | 'backups' | 'notifications';

interface OverviewMetrics {
  totalUsers: number;
  activeUsers: number;
  inactiveUsers: number;
  lockedAccounts: number;
  suspendedAccounts: number;
  currentlyLoggedIn: number;
  failedLogins24h: number;
  pendingApprovals: number;
}

interface SessionRow {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  lastActivityAt: string;
  expiresAt: string;
  revokedAt: string | null;
  user: { id: string; username: string | null; name: string; email: string };
}

interface SecurityPolicy {
  sessionTimeoutMinutes: number;
  maxLoginAttempts: number;
  lockoutMinutes: number;
  autoDailyBackup: boolean;
  requireStrongPasswords: boolean;
  enforceSingleSession: boolean;
  maxSalespersonDiscountPct: number;
  stockAdjustApprovalLimitBase: number;
}

interface ApprovalRuleRow {
  id: string;
  actionType: string;
  module: string;
  label: string;
  enabled: boolean;
  thresholdBase: number;
  maxDiscountPct: number | null;
  preventSelfApproval: boolean;
}

interface ApprovalRequestRow {
  id: string;
  module: string;
  actionType: string;
  reference: string | null;
  amountBase: number;
  summary: string;
  status: string;
  requestedByName: string;
  requestedAt: string;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
}

interface BackupRow {
  id: string;
  version: number;
  label: string;
  backupType: string;
  checksumSha256: string;
  sizeBytes: number;
  createdByName: string | null;
  createdAt: string;
  restoredAt: string | null;
}

interface ErrorLogRow {
  id: string;
  route: string;
  severity: string;
  message: string;
  ipAddress: string | null;
  createdAt: string;
}

export default function SecurityCenterPage() {
  const { session, notify } = useApp();
  const [tab, setTab] = useState<SecurityTab>('overview');
  const [metrics, setMetrics] = useState<OverviewMetrics | null>(null);
  const [activeSessions, setActiveSessions] = useState<SessionRow[]>([]);
  const [policy, setPolicy] = useState<SecurityPolicy | null>(null);

  const [users, setUsers] = useState<
    {
      id: string;
      username: string | null;
      email: string;
      name: string;
      role: string;
      isActive: boolean;
      lockedUntil: string | null;
      suspendedUntil: string | null;
      branchAccessMode: string;
      allowedBranchIds: string[];
      maxDiscountPct: number;
    }[]
  >([]);
  const [branches, setBranches] = useState<{ id: string; code: string; name: string }[]>([]);

  const [modules, setModules] = useState<{ key: string; label: string }[]>([]);
  const [operations, setOperations] = useState<{ key: string; label: string }[]>([]);
  const [customRoles, setCustomRoles] = useState<
    { id: string; name: string; baseRole: string; moduleMatrix: Record<string, Record<string, boolean>> }[]
  >([]);
  const [builtInRoles, setBuiltInRoles] = useState<
    { id: string; name: string; baseRole: string; moduleMatrix: Record<string, Record<string, boolean>> }[]
  >([]);
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleBase, setNewRoleBase] = useState('ACCOUNTANT');
  const [editingMatrix, setEditingMatrix] = useState<Record<string, Record<string, boolean>> | null>(null);
  const [selectedCustomRoleId, setSelectedCustomRoleId] = useState<string>('');

  const [rules, setRules] = useState<ApprovalRuleRow[]>([]);
  const [requests, setRequests] = useState<ApprovalRequestRow[]>([]);

  const [auditLogs, setAuditLogs] = useState<
    {
      id: string;
      username: string | null;
      userName: string;
      ipAddress: string | null;
      module: string | null;
      action: string;
      entityType: string;
      reference: string | null;
      createdAt: string;
    }[]
  >([]);
  const [auditFilter, setAuditFilter] = useState({ q: '', module: '', date: '' });

  const [backups, setBackups] = useState<BackupRow[]>([]);
  const [errorLogs, setErrorLogs] = useState<ErrorLogRow[]>([]);
  const [backupLabel, setBackupLabel] = useState('');

  const [notifSetting, setNotifSetting] = useState({
    enableLowStock: true,
    enableOutOfStock: true,
    enableShiftVariance: true,
    enableUnclosedShift: true,
    enableApprovals: true,
    enableRefundsVoids: true,
    enableStockAdjustments: true,
    enableSystemErrors: true,
    enableDailySummaryEmail: false,
    unusualSaleThresholdBase: 2500,
    dailyEmailRecipients: '',
  });
  const [emailConfigured, setEmailConfigured] = useState(false);

  const loadAll = useCallback(async () => {
    const [ovRes, uRes, rRes, apRes, alRes, bkRes, nRes] = await Promise.all([
      fetch('/api/security/overview', { cache: 'no-store' }),
      fetch('/api/users', { cache: 'no-store' }),
      fetch('/api/security/roles', { cache: 'no-store' }),
      fetch('/api/security/approvals', { cache: 'no-store' }),
      fetch(
        `/api/audit-logs?q=${encodeURIComponent(auditFilter.q)}&module=${encodeURIComponent(auditFilter.module)}&date=${encodeURIComponent(auditFilter.date)}`,
        { cache: 'no-store' }
      ),
      fetch('/api/security/backups', { cache: 'no-store' }),
      fetch('/api/notifications?evaluate=false', { cache: 'no-store' }),
    ]);

    if (ovRes.ok) {
      const ov = await ovRes.json();
      setMetrics(ov.metrics);
      setActiveSessions(ov.activeSessions ?? []);
      setPolicy(ov.securitySettings);
      setBranches(ov.branches ?? []);
    }
    if (uRes.ok) {
      setUsers((await uRes.json()).users ?? []);
    }
    if (rRes.ok) {
      const rd = await rRes.json();
      setModules(rd.modules ?? []);
      setOperations(rd.operations ?? []);
      setBuiltInRoles(rd.builtInRoles ?? []);
      setCustomRoles(rd.customRoles ?? []);
      if (rd.customRoles?.[0] && !selectedCustomRoleId) {
        setSelectedCustomRoleId(rd.customRoles[0].id);
        setEditingMatrix(rd.customRoles[0].moduleMatrix);
      } else if (rd.builtInRoles?.[0] && !editingMatrix) {
        setEditingMatrix(rd.builtInRoles[0].moduleMatrix);
      }
    }
    if (apRes.ok) {
      const ap = await apRes.json();
      setRules(ap.rules ?? []);
      setRequests(ap.requests ?? []);
    }
    if (alRes.ok) {
      setAuditLogs((await alRes.json()).logs ?? []);
    }
    if (bkRes.ok) {
      const bk = await bkRes.json();
      setBackups(bk.backups ?? []);
      setErrorLogs(bk.errorLogs ?? []);
    }
    if (nRes.ok) {
      const nd = await nRes.json();
      if (nd.setting) {
        setNotifSetting({
          enableLowStock: Boolean(nd.setting.enableLowStock),
          enableOutOfStock: Boolean(nd.setting.enableOutOfStock),
          enableShiftVariance: Boolean(nd.setting.enableShiftVariance),
          enableUnclosedShift: Boolean(nd.setting.enableUnclosedShift),
          enableApprovals: Boolean(nd.setting.enableApprovals),
          enableRefundsVoids: Boolean(nd.setting.enableRefundsVoids),
          enableStockAdjustments: Boolean(nd.setting.enableStockAdjustments),
          enableSystemErrors: Boolean(nd.setting.enableSystemErrors),
          enableDailySummaryEmail: Boolean(nd.setting.enableDailySummaryEmail),
          unusualSaleThresholdBase: Number(nd.setting.unusualSaleThresholdBase ?? 2500),
          dailyEmailRecipients: nd.setting.dailyEmailRecipients ?? '',
        });
      }
      setEmailConfigured(Boolean(nd.emailServiceConfigured));
    }
  }, [auditFilter.q, auditFilter.module, auditFilter.date, selectedCustomRoleId, editingMatrix]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadAll();
    });
    return () => {
      active = false;
    };
  }, [loadAll]);

  const savePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!policy) return;
    const res = await fetch('/api/security/overview', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(policy),
    });
    if (res.ok) {
      notify('Security policy saved.');
    } else {
      const d = await res.json();
      notify(d.error ?? 'Failed to save security policy', 'error');
    }
  };

  const revokeSession = async (sessionId: string) => {
    const res = await fetch('/api/security/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'REVOKE_SESSION', sessionId }),
    });
    if (res.ok) {
      notify('User session terminated.');
      await loadAll();
    }
  };

  const quickUserAction = async (userId: string, patch: Record<string, unknown>, msg: string) => {
    const res = await fetch('/api/users', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, ...patch }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Action failed', 'error');
      return;
    }
    notify(msg);
    await loadAll();
  };

  const createCustomRole = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/security/roles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newRoleName, baseRole: newRoleBase }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to create role', 'error');
      return;
    }
    notify(`Custom role "${d.role.name}" created.`);
    setNewRoleName('');
    setSelectedCustomRoleId(d.role.id);
    await loadAll();
  };

  const saveCustomRoleMatrix = async () => {
    if (!selectedCustomRoleId || !editingMatrix) return;
    const res = await fetch('/api/security/roles', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: selectedCustomRoleId, moduleMatrix: editingMatrix }),
    });
    if (res.ok) {
      notify('Saved 26x11 permissions matrix and updated assigned users.');
      await loadAll();
    } else {
      const d = await res.json();
      notify(d.error ?? 'Failed to save role matrix', 'error');
    }
  };

  const decideApproval = async (requestId: string, decision: 'APPROVE' | 'REJECT') => {
    const res = await fetch('/api/security/approvals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, decision }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Approval decision rejected', 'error');
      return;
    }
    notify(`Request ${decision === 'APPROVE' ? 'approved & posted' : 'rejected'}.`);
    await loadAll();
  };

  const toggleRule = async (r: ApprovalRuleRow) => {
    const res = await fetch('/api/security/approvals', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: r.id,
        enabled: !r.enabled,
        thresholdBase: r.thresholdBase,
        preventSelfApproval: r.preventSelfApproval,
      }),
    });
    if (res.ok) {
      notify(`Updated ${r.actionType} workflow.`);
      await loadAll();
    }
  };

  const createBackup = async () => {
    const res = await fetch('/api/security/backups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'CREATE', label: backupLabel || undefined }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Backup creation failed', 'error');
      return;
    }
    notify(`Encrypted backup v${d.backup.version} created (AES-256-GCM + SHA-256).`);
    setBackupLabel('');
    await loadAll();
  };

  const restoreBackup = async (backupId: string) => {
    if (!window.confirm('Restore company master settings & metadata from this encrypted snapshot?')) return;
    const res = await fetch('/api/security/backups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'RESTORE', backupId }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Restore failed', 'error');
      return;
    }
    notify(`Restored backup v${d.version} cleanly.`);
    await loadAll();
  };

  const saveNotifSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/notifications', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'UPDATE_SETTINGS', ...notifSetting }),
    });
    if (res.ok) {
      notify('Notification preferences saved.');
    }
  };

  const triggerDailySummary = async () => {
    const res = await fetch('/api/notifications', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'SEND_DAILY_SUMMARY' }),
    });
    const d = await res.json();
    if (res.ok) {
      notify(d.emailStatus || 'Daily sales summary generated.');
    }
  };

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';

  return (
    <AppShell
      title="Enterprise Security, Approvals & Backup Control"
      subtitle="Role-based access matrix, segregation of duties, active sessions, immutable audit log, notifications & encrypted backups"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 shadow-sm">
        <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
          <span>Security Section:</span>
          <select
            value={tab}
            onChange={(e) =>
              setTab(
                e.target.value as
                  | 'overview'
                  | 'users'
                  | 'roles'
                  | 'approvals'
                  | 'audit'
                  | 'backups'
                  | 'notifications'
              )
            }
            aria-label="Security Section"
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="overview">Security Dashboard</option>
            <option value="users">Users &amp; Sessions</option>
            <option value="roles">26×11 Roles Matrix</option>
            <option value="approvals">Approvals ({metrics?.pendingApprovals ?? 0})</option>
            <option value="audit">Immutable Audit Trail</option>
            <option value="backups">Encrypted Backups &amp; Health</option>
            <option value="notifications">Notification Rules</option>
          </select>
        </label>
      </div>

      {tab === 'overview' && metrics && policy && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            {[
              { label: 'Total Users', val: metrics.totalUsers },
              { label: 'Active Users', val: metrics.activeUsers },
              { label: 'Locked / Suspended', val: `${metrics.lockedAccounts} / ${metrics.suspendedAccounts}` },
              { label: 'Logged-In Sessions', val: metrics.currentlyLoggedIn },
              { label: 'Failed Logins (24h)', val: metrics.failedLogins24h },
              { label: 'Pending Approvals', val: metrics.pendingApprovals },
              { label: 'Inactive Users', val: metrics.inactiveUsers },
              { label: 'Branches Enforced', val: branches.length },
            ].map((k) => (
              <div key={k.label} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
                <div className="text-[11px] text-slate-500">{k.label}</div>
                <div className="text-lg font-bold font-mono-num mt-0.5">{k.val}</div>
              </div>
            ))}
          </div>

          <form onSubmit={savePolicy} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs">
            <div className="font-bold text-sm">Enterprise Security Policy Controls</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-4">
              <div>
                <label className="block font-semibold mb-1">Inactivity Auto-Logout (Min)</label>
                <input
                  type="number"
                  min={5}
                  value={policy.sessionTimeoutMinutes}
                  onChange={(e) => setPolicy({ ...policy, sessionTimeoutMinutes: Number(e.target.value) })}
                  className="w-full px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Max Failed Logins</label>
                <input
                  type="number"
                  min={3}
                  value={policy.maxLoginAttempts}
                  onChange={(e) => setPolicy({ ...policy, maxLoginAttempts: Number(e.target.value) })}
                  className="w-full px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Account Lockout (Min)</label>
                <input
                  type="number"
                  min={1}
                  value={policy.lockoutMinutes}
                  onChange={(e) => setPolicy({ ...policy, lockoutMinutes: Number(e.target.value) })}
                  className="w-full px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Default Max Discount %</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={policy.maxSalespersonDiscountPct}
                  onChange={(e) => setPolicy({ ...policy, maxSalespersonDiscountPct: Number(e.target.value) })}
                  className="w-full px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-5 pt-1">
              <label className="flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={policy.requireStrongPasswords} onChange={(e) => setPolicy({ ...policy, requireStrongPasswords: e.target.checked })} />
                Enforce Strong Passwords (8+ chars, Upper, Lower, Number, Special)
              </label>
              <label className="flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={policy.enforceSingleSession} onChange={(e) => setPolicy({ ...policy, enforceSingleSession: e.target.checked })} />
                Prevent Account Sharing (Single Active Session)
              </label>
              <label className="flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={policy.autoDailyBackup} onChange={(e) => setPolicy({ ...policy, autoDailyBackup: e.target.checked })} />
                Automated Daily Encrypted Snapshot
              </label>
            </div>
            <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0f172a] text-white font-bold">
              <Save className="h-3.5 w-3.5" /> Save Security Policy
            </button>
          </form>
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-5 text-xs">
          <CentralAdminUserDirectory onMutated={() => void loadAll()} />

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-[#0f172a] text-white font-bold">User Security &amp; Branch Controls</div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <tr>
                    <th className="p-3">User</th>
                    <th className="p-3">Role</th>
                    <th className="p-3">Branch Access</th>
                    <th className="p-3">Max Disc %</th>
                    <th className="p-3">State</th>
                    <th className="p-3 text-right">Controls</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => {
                    const isLocked = Boolean(u.lockedUntil && new Date(u.lockedUntil) > new Date());
                    const isSuspended = Boolean(u.suspendedUntil && new Date(u.suspendedUntil) > new Date());
                    return (
                      <tr key={u.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                        <td className="p-3">
                          <div className="font-bold">{u.name}</div>
                          <div className="text-[11px] font-mono-num text-slate-500">@{u.username ?? u.email}</div>
                        </td>
                        <td className="p-3">{u.role}</td>
                        <td className="p-3">
                          <select
                            value={u.branchAccessMode}
                            onChange={(e) =>
                              void quickUserAction(
                                u.id,
                                {
                                  branchAccessMode: e.target.value,
                                  allowedBranchIds:
                                    e.target.value === 'RESTRICTED' && branches[0] ? [branches[0].id] : [],
                                },
                                `Updated branch access for ${u.name}`
                              )
                            }
                            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                          >
                            <option value="ALL">All Branches</option>
                            <option value="RESTRICTED">Restricted ({branches[0]?.code ?? '1 Branch'})</option>
                          </select>
                        </td>
                        <td className="p-3 font-mono-num">{u.maxDiscountPct}%</td>
                        <td className="p-3">
                          {isLocked ? (
                            <span className="px-2 py-0.5 rounded bg-red-100 text-red-700 font-semibold">Locked</span>
                          ) : isSuspended ? (
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">Suspended</span>
                          ) : u.isActive ? (
                            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 font-semibold">Active</span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 font-semibold">Inactive</span>
                          )}
                        </td>
                        <td className="p-3 text-right space-x-1.5">
                          {isLocked && (
                            <button
                              type="button"
                              onClick={() => void quickUserAction(u.id, { unlockAccount: true }, `Unlocked ${u.name}`)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-600 text-white"
                            >
                              <Unlock className="h-3 w-3" /> Unlock
                            </button>
                          )}
                          {!isSuspended ? (
                            <button
                              type="button"
                              onClick={() =>
                                void quickUserAction(
                                  u.id,
                                  { suspendDays: 7, suspensionReason: 'Admin administrative review' },
                                  `Suspended ${u.name} for 7 days`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-300 text-amber-700"
                            >
                              <Lock className="h-3 w-3" /> Suspend
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                void quickUserAction(u.id, { suspendDays: 0 }, `Lifted suspension for ${u.name}`)
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-blue-600 text-white"
                            >
                              Unsuspend
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-[#0f172a] text-white font-bold">Active Logged-In Sessions ({activeSessions.length})</div>
            <table className="w-full">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr>
                  <th className="p-3">Operator</th>
                  <th className="p-3">IP Address</th>
                  <th className="p-3">Last Activity</th>
                  <th className="p-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {activeSessions.map((s) => (
                  <tr key={s.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-3 font-semibold">{s.user.name} (@{s.user.username ?? s.user.email})</td>
                    <td className="p-3 font-mono-num">{s.ipAddress ?? '—'}</td>
                    <td className="p-3 font-mono-num text-slate-500">{new Date(s.lastActivityAt).toLocaleString()}</td>
                    <td className="p-3 text-right">
                      <button
                        type="button"
                        onClick={() => void revokeSession(s.id)}
                        className="px-2.5 py-1 rounded bg-red-600 text-white font-semibold"
                      >
                        Terminate Session
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'roles' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-end justify-between gap-3">
            <form onSubmit={createCustomRole} className="flex flex-wrap items-end gap-2">
              <div>
                <label className="block font-semibold mb-1">New Custom Role Name</label>
                <input
                  required
                  value={newRoleName}
                  onChange={(e) => setNewRoleName(e.target.value)}
                  placeholder="e.g. Branch Supervisor"
                  className="px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Template Base</label>
                <select
                  value={newRoleBase}
                  onChange={(e) => setNewRoleBase(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {builtInRoles.map((r) => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </select>
              </div>
              <button type="submit" className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-blue-600 text-white font-semibold">
                <Plus className="h-3.5 w-3.5" /> Create Role
              </button>
            </form>

            <div className="flex items-center gap-2">
              <select
                value={selectedCustomRoleId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedCustomRoleId(id);
                  const cr = customRoles.find((r) => r.id === id);
                  if (cr) setEditingMatrix(cr.moduleMatrix);
                }}
                className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
              >
                <option value="">Select Custom Role to Edit...</option>
                {customRoles.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
              {selectedCustomRoleId && (
                <button
                  type="button"
                  onClick={() => void saveCustomRoleMatrix()}
                  className="px-3 py-1.5 rounded bg-emerald-600 text-white font-bold"
                >
                  Save 26×11 Matrix
                </button>
              )}
            </div>
          </div>

          {editingMatrix && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
              <table className="w-full text-[11px]">
                <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="p-2.5 text-left">Module (26)</th>
                    {operations.map((op) => (
                      <th key={op.key} className="p-2 text-center">{op.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {modules.map((mod) => (
                    <tr key={mod.key} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                      <td className="p-2.5 font-semibold">{mod.label}</td>
                      {operations.map((op) => (
                        <td key={op.key} className="p-2 text-center">
                          <input
                            type="checkbox"
                            disabled={!selectedCustomRoleId}
                            checked={Boolean(editingMatrix[mod.key]?.[op.key])}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setEditingMatrix((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      [mod.key]: {
                                        ...prev[mod.key],
                                        [op.key]: checked,
                                      },
                                    }
                                  : prev
                              );
                            }}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'approvals' && (
        <div className="space-y-5 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-[#0f172a] text-white font-bold">Approval Queue (Segregation of Duties Enforced)</div>
            <table className="w-full">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr>
                  <th className="p-3">Date</th>
                  <th className="p-3">Action</th>
                  <th className="p-3">Summary</th>
                  <th className="p-3">Requested By</th>
                  <th className="p-3 text-right">Amount</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Decision</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((r) => (
                  <tr key={r.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-3 font-mono-num">{new Date(r.requestedAt).toLocaleString()}</td>
                    <td className="p-3 font-bold">{r.actionType}</td>
                    <td className="p-3">{r.summary}</td>
                    <td className="p-3">{r.requestedByName}</td>
                    <td className="p-3 text-right font-mono-num font-bold">{formatMoney(r.amountBase, baseCurr)}</td>
                    <td className="p-3 font-semibold">{r.status}</td>
                    <td className="p-3 text-right space-x-1.5">
                      {r.status === 'PENDING' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void decideApproval(r.id, 'APPROVE')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold"
                          >
                            <CheckCircle2 className="h-3 w-3" /> Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => void decideApproval(r.id, 'REJECT')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-600 text-white font-semibold"
                          >
                            <XCircle className="h-3 w-3" /> Reject
                          </button>
                        </>
                      ) : (
                        <span className="text-slate-500">{r.reviewedByName ?? '—'}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-[#0f172a] text-white font-bold">Configurable Approval Rules</div>
            <table className="w-full">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr>
                  <th className="p-3">Workflow Rule</th>
                  <th className="p-3">Module</th>
                  <th className="p-3 text-right">Threshold ({baseCurr})</th>
                  <th className="p-3">No Self-Approval</th>
                  <th className="p-3 text-right">Active</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-3 font-semibold">{r.label}</td>
                    <td className="p-3 text-slate-500">{r.module}</td>
                    <td className="p-3 text-right font-mono-num">{formatMoney(r.thresholdBase, baseCurr)}</td>
                    <td className="p-3">{r.preventSelfApproval ? 'Enforced' : 'Allowed'}</td>
                    <td className="p-3 text-right">
                      <button
                        type="button"
                        onClick={() => void toggleRule(r)}
                        className={`px-2.5 py-1 rounded font-semibold ${
                          r.enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {r.enabled ? 'Enabled' : 'Disabled'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap gap-3">
            <input
              placeholder="Search user, action, reference..."
              value={auditFilter.q}
              onChange={(e) => setAuditFilter({ ...auditFilter, q: e.target.value })}
              className="flex-1 min-w-[180px] px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <input
              type="date"
              value={auditFilter.date}
              onChange={(e) => setAuditFilter({ ...auditFilter, date: e.target.value })}
              className="px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <button
              type="button"
              onClick={() => void loadAll()}
              className="px-4 py-1.5 rounded bg-[#0f172a] text-white font-semibold"
            >
              Filter Audit Log
            </button>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <table className="w-full">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr>
                  <th className="p-3">Timestamp</th>
                  <th className="p-3">User</th>
                  <th className="p-3">IP</th>
                  <th className="p-3">Module</th>
                  <th className="p-3">Action</th>
                  <th className="p-3">Reference</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.map((l) => (
                  <tr key={l.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-3 font-mono-num">{new Date(l.createdAt).toLocaleString()}</td>
                    <td className="p-3 font-semibold">{l.userName}</td>
                    <td className="p-3 font-mono-num text-slate-500">{l.ipAddress ?? '—'}</td>
                    <td className="p-3 text-slate-500">{l.module ?? l.entityType}</td>
                    <td className="p-3 font-mono-num font-bold">{l.action}</td>
                    <td className="p-3 font-mono-num">{l.reference ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'backups' && (
        <div className="space-y-5 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-bold text-sm">Encrypted Company Snapshots (AES-256-GCM + SHA-256)</div>
              <p className="text-slate-500">Versioned encrypted backups of company accounts, products, stock levels, customers, suppliers &amp; policies.</p>
            </div>
            <div className="flex items-center gap-2">
              <input
                placeholder="Backup label (optional)..."
                value={backupLabel}
                onChange={(e) => setBackupLabel(e.target.value)}
                className="px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <button
                type="button"
                onClick={() => void createBackup()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded bg-blue-600 text-white font-semibold"
              >
                <HardDriveDownload className="h-3.5 w-3.5" /> Create Backup
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <table className="w-full">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr>
                  <th className="p-3">Ver</th>
                  <th className="p-3">Label</th>
                  <th className="p-3">Checksum (SHA-256)</th>
                  <th className="p-3 text-right">Size</th>
                  <th className="p-3">Created</th>
                  <th className="p-3 text-right">Restore</th>
                </tr>
              </thead>
              <tbody>
                {backups.map((b) => (
                  <tr key={b.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-3 font-mono-num font-bold">v{b.version}</td>
                    <td className="p-3 font-semibold">{b.label}</td>
                    <td className="p-3 font-mono-num text-[10px] text-slate-500">{b.checksumSha256.slice(0, 20)}...</td>
                    <td className="p-3 text-right font-mono-num">{(b.sizeBytes / 1024).toFixed(1)} KB</td>
                    <td className="p-3 font-mono-num">{new Date(b.createdAt).toLocaleString()}</td>
                    <td className="p-3 text-right">
                      <button
                        type="button"
                        onClick={() => void restoreBackup(b.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 text-white font-semibold"
                      >
                        <RotateCcw className="h-3 w-3" /> Restore
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-[#0f172a] text-white font-bold">Security Violations &amp; System Health Log</div>
            <table className="w-full">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr>
                  <th className="p-3">Time</th>
                  <th className="p-3">Severity</th>
                  <th className="p-3">Route</th>
                  <th className="p-3">Message</th>
                  <th className="p-3">IP</th>
                </tr>
              </thead>
              <tbody>
                {errorLogs.map((el) => (
                  <tr key={el.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-3 font-mono-num">{new Date(el.createdAt).toLocaleString()}</td>
                    <td className="p-3 font-bold">{el.severity}</td>
                    <td className="p-3 font-mono-num text-slate-500">{el.route}</td>
                    <td className="p-3">{el.message}</td>
                    <td className="p-3 font-mono-num">{el.ipAddress ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'notifications' && (
        <form onSubmit={saveNotifSettings} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs max-w-3xl">
          <div className="flex items-center justify-between">
            <div>
              <div className="font-bold text-sm">Automated Alerts &amp; Daily Summary Schedule</div>
              <p className="text-slate-500">
                Email delivery status: {emailConfigured ? 'External email service configured' : 'In-app Notification Centre active (set RESEND_API_KEY in environment to email externally)'}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void triggerDailySummary()}
              className="px-3 py-1.5 rounded bg-blue-600 text-white font-semibold"
            >
              Generate Daily Summary Now
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              { key: 'enableLowStock', label: 'Low-Stock Alerts' },
              { key: 'enableOutOfStock', label: 'Out-of-Stock Alerts' },
              { key: 'enableShiftVariance', label: 'Cash Shortages & Overages' },
              { key: 'enableUnclosedShift', label: 'Unclosed Cashier Shifts (>14h)' },
              { key: 'enableApprovals', label: 'Pending Approvals & Authorisations' },
              { key: 'enableRefundsVoids', label: 'POS Refunds & Voided Receipts' },
              { key: 'enableStockAdjustments', label: 'Stock Adjustments & Write-Offs' },
              { key: 'enableDailySummaryEmail', label: 'Enable Daily Sales Summary Email' },
            ].map((item) => (
              <label key={item.key} className="flex items-center gap-2 font-semibold p-2 rounded border border-slate-100 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={Boolean(notifSetting[item.key as keyof typeof notifSetting])}
                  onChange={(e) =>
                    setNotifSetting((prev) => ({ ...prev, [item.key]: e.target.checked }))
                  }
                />
                {item.label}
              </label>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-semibold mb-1">Unusual High-Value Sale Threshold ({baseCurr})</label>
              <input
                type="number"
                value={notifSetting.unusualSaleThresholdBase}
                onChange={(e) =>
                  setNotifSetting({ ...notifSetting, unusualSaleThresholdBase: Number(e.target.value) })
                }
                className="w-full px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Daily Summary Email Recipients (comma-separated)</label>
              <input
                value={notifSetting.dailyEmailRecipients}
                onChange={(e) =>
                  setNotifSetting({ ...notifSetting, dailyEmailRecipients: e.target.value })
                }
                placeholder="owner@company.co.zw, finance@company.co.zw"
                className="w-full px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
          </div>

          <button type="submit" className="px-4 py-2 rounded-lg bg-[#0f172a] text-white font-bold">
            Save Notification Rules
          </button>
        </form>
      )}
    </AppShell>
  );
}
