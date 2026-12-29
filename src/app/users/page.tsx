'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Plus, ShieldCheck } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { ALL_PERMISSION_KEYS, ROLE_LABELS, type PermissionSet } from '@/lib/permissions';
import type { UserRole } from '@prisma/client';

interface UserRow {
  id: string;
  username: string | null;
  email: string;
  name: string;
  salesCode: string | null;
  isActive: boolean;
  role: UserRole;
  permissions: PermissionSet;
}

interface AuditRow {
  id: string;
  userName: string;
  action: string;
  entityType: string;
  reference: string | null;
  createdAt: string;
}

export default function UsersAndAuditPage() {
  const { notify } = useApp();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [tab, setTab] = useState<'users' | 'audit'>('users');
  const [q, setQ] = useState('');
  const [editingUser, setEditingUser] = useState<(UserRow & { newPassword?: string }) | null>(null);
  const [showCreatePwd, setShowCreatePwd] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newUser, setNewUser] = useState({
    name: '',
    username: '',
    email: '',
    password: '',
    role: 'SALESPERSON' as UserRole,
    salesCode: '',
  });

  const loadData = useCallback(async () => {
    const [uRes, lRes] = await Promise.all([
      fetch('/api/users', { cache: 'no-store' }),
      fetch(`/api/audit-logs?q=${encodeURIComponent(q)}`, { cache: 'no-store' }),
    ]);
    if (uRes.ok) setUsers((await uRes.json()).users ?? []);
    if (lRes.ok) setLogs((await lRes.json()).logs ?? []);
  }, [q]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newUser),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to create user account', 'error');
      return;
    }
    notify(`Created user @${d.user.username ?? d.user.email}.`);
    setNewUser({
      name: '',
      username: '',
      email: '',
      password: '',
      role: 'SALESPERSON',
      salesCode: '',
    });
    setShowCreateForm(false);
    await loadData();
  };

  const handleSaveUser = async () => {
    if (!editingUser) return;
    const payload: Record<string, unknown> = {
      userId: editingUser.id,
      name: editingUser.name,
      username: editingUser.username || undefined,
      salesCode: editingUser.salesCode,
      role: editingUser.role,
      permissions: editingUser.permissions,
      isActive: editingUser.isActive,
    };
    if (editingUser.newPassword && editingUser.newPassword.trim().length > 0) {
      payload.newPassword = editingUser.newPassword.trim();
    }
    const res = await fetch('/api/users', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to update user', 'error');
      return;
    }
    notify(`Updated account & permissions for ${editingUser.name}.`);
    setEditingUser(null);
    await loadData();
  };

  return (
    <AppShell
      title="Users, Usernames, Passwords & Audit Trail"
      subtitle="Create operator user accounts with usernames & passwords, manage 9 role profiles, and review security logs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 shadow-sm">
        <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
          <span>View:</span>
          <select
            value={tab}
            onChange={(e) => setTab(e.target.value as 'users' | 'audit')}
            aria-label="Users Section View"
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="users">User Accounts &amp; Passwords</option>
            <option value="audit">Audit Log ({logs.length})</option>
          </select>
        </label>
        {tab === 'users' && (
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{showCreateForm ? 'Hide Create User Form' : 'Create User Account'}</span>
          </button>
        )}
      </div>

      {tab === 'users' && (
        <div className="space-y-5">
          {/* Collapsible Create User Account Form (Hidden by default to keep screen clean) */}
          {showCreateForm && (
            <form
              onSubmit={handleCreateUser}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-sm"
            >
              <div className="px-4 py-2.5 bg-[#0f172a] text-white text-xs font-bold uppercase tracking-wider flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <Plus className="h-3.5 w-3.5 text-blue-400" /> Create User Account (Username &amp; Password)
                </span>
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[11px] font-semibold normal-case"
                >
                  Hide
                </button>
              </div>
              <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 text-xs items-end">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Full Name
                  </label>
                  <input
                    required
                    placeholder="e.g. Tatenda Moyo"
                    value={newUser.name}
                    onChange={(e) => setNewUser({ ...newUser, name: e.target.value })}
                    className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Username
                  </label>
                  <input
                    required
                    placeholder="e.g. tatenda"
                    value={newUser.username}
                    onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
                    className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Work Email
                  </label>
                  <input
                    required
                    type="email"
                    placeholder="user@company.co.zw"
                    value={newUser.email}
                    onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                    className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Password (min 8 + A-Z, a-z, 0-9, !@#)
                  </label>
                  <div className="relative">
                    <input
                      required
                      minLength={6}
                      type={showCreatePwd ? 'text' : 'password'}
                      placeholder="Set password"
                      value={newUser.password}
                      onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                      className="w-full px-2.5 py-2 pr-8 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCreatePwd((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400"
                      tabIndex={-1}
                    >
                      {showCreatePwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Role Profile
                  </label>
                  <select
                    value={newUser.role}
                    onChange={(e) => setNewUser({ ...newUser, role: e.target.value as UserRole })}
                    className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    {Object.entries(ROLE_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Sales Code (POS Slot)
                  </label>
                  <input
                    list="sales-slot-codes"
                    placeholder="SALES1..SALES20"
                    value={newUser.salesCode}
                    onChange={(e) => setNewUser({ ...newUser, salesCode: e.target.value })}
                    className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  />
                  <datalist id="sales-slot-codes">
                    {Array.from({ length: 20 }, (_, i) => (
                      <option key={i} value={`SALES${i + 1}`}>
                        Sales {i + 1}
                      </option>
                    ))}
                  </datalist>
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1 px-4 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-semibold hover:from-blue-700 hover:to-indigo-700"
                >
                  <Plus className="h-3.5 w-3.5" /> Create User
                </button>
              </div>
            </form>
          )}

          {editingUser && (
            <div className="bg-white dark:bg-slate-900 border-2 border-blue-600/30 rounded-xl p-5 text-xs space-y-4">
              <div className="flex justify-between items-center">
                <div className="font-bold text-sm flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-blue-600" /> Edit Account, Password &amp; Permissions: {editingUser.name}
                </div>
                <button type="button" onClick={() => setEditingUser(null)} className="text-slate-500 font-semibold">
                  Close
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Full Name</label>
                  <input
                    value={editingUser.name}
                    onChange={(e) => setEditingUser({ ...editingUser, name: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Username</label>
                  <input
                    value={editingUser.username ?? ''}
                    onChange={(e) => setEditingUser({ ...editingUser, username: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Role</label>
                  <select
                    value={editingUser.role}
                    onChange={(e) => setEditingUser({ ...editingUser, role: e.target.value as UserRole })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    {Object.entries(ROLE_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Reset Password (Optional)</label>
                  <input
                    type="password"
                    placeholder="Leave blank to keep current"
                    value={editingUser.newPassword ?? ''}
                    onChange={(e) => setEditingUser({ ...editingUser, newPassword: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div className="flex items-end pb-1">
                  <label className="flex items-center gap-2 font-semibold">
                    <input
                      type="checkbox"
                      checked={editingUser.isActive}
                      onChange={(e) => setEditingUser({ ...editingUser, isActive: e.target.checked })}
                    />
                    Account Active
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                {ALL_PERMISSION_KEYS.map((key) => (
                  <label key={key} className="flex items-center gap-2 p-2 rounded border border-slate-200 dark:border-slate-800">
                    <input
                      type="checkbox"
                      checked={editingUser.permissions[key]}
                      onChange={(e) =>
                        setEditingUser({
                          ...editingUser,
                          permissions: { ...editingUser.permissions, [key]: e.target.checked },
                        })
                      }
                    />
                    <span className="truncate">{key.replace(/^can/, '')}</span>
                  </label>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void handleSaveUser()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold"
              >
                <KeyRound className="h-3.5 w-3.5" /> Save Account &amp; Permissions
              </button>
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr>
                  <th className="p-3">Full Name</th>
                  <th className="p-3">Username</th>
                  <th className="p-3">Email</th>
                  <th className="p-3">Role</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Account &amp; Password</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-3 font-semibold">{u.name}</td>
                    <td className="p-3 font-mono-num font-bold text-blue-600 dark:text-blue-400">
                      {u.username ?? '—'}
                    </td>
                    <td className="p-3 font-mono-num text-slate-500">{u.email}</td>
                    <td className="p-3">{ROLE_LABELS[u.role] ?? u.role}</td>
                    <td className="p-3">
                      {u.isActive ? (
                        <span className="text-emerald-600 font-semibold">Active</span>
                      ) : (
                        <span className="text-red-500 font-semibold">Disabled</span>
                      )}
                    </td>
                    <td className="p-3 text-right">
                      <button
                        type="button"
                        onClick={() => setEditingUser({ ...u, newPassword: '' })}
                        className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        Edit / Reset Password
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
        <div className="space-y-3">
          <input
            placeholder="Filter audit log by action, user, reference..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="w-full sm:w-80 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs"
          />
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr>
                  <th className="p-3">Timestamp</th>
                  <th className="p-3">User</th>
                  <th className="p-3">Action</th>
                  <th className="p-3">Entity</th>
                  <th className="p-3">Reference</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-3 font-mono-num text-slate-500">{new Date(l.createdAt).toLocaleString()}</td>
                    <td className="p-3 font-semibold">{l.userName}</td>
                    <td className="p-3">
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono-num text-[11px]">
                        {l.action}
                      </span>
                    </td>
                    <td className="p-3">{l.entityType}</td>
                    <td className="p-3 font-mono-num">{l.reference ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </AppShell>
  );
}
