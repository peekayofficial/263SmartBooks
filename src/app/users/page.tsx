'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus, ShieldCheck } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { ALL_PERMISSION_KEYS, ROLE_LABELS, type PermissionSet } from '@/lib/permissions';
import type { UserRole } from '@prisma/client';

interface UserRow {
  id: string;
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
  const [editingUser, setEditingUser] = useState<UserRow | null>(null);
  const [newUser, setNewUser] = useState({ name: '', email: '', password: 'Password123!', role: 'SALESPERSON' as UserRole, salesCode: '' });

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
      notify(d.error ?? 'Failed to add user', 'error');
      return;
    }
    notify(`User ${d.user.email} created.`);
    setNewUser({ name: '', email: '', password: 'Password123!', role: 'SALESPERSON', salesCode: '' });
    await loadData();
  };

  const handleSavePermissions = async () => {
    if (!editingUser) return;
    const res = await fetch('/api/users', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: editingUser.id,
        role: editingUser.role,
        permissions: editingUser.permissions,
        isActive: editingUser.isActive,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to update permissions', 'error');
      return;
    }
    notify(`Permissions updated for ${editingUser.name}.`);
    setEditingUser(null);
    await loadData();
  };

  return (
    <AppShell
      title="Users, Roles & Security Audit Trail"
      subtitle="9 role profiles, granular permission controls & immutable financial audit logging"
    >
      <div className="flex gap-2 mb-5">
        <button
          type="button"
          onClick={() => setTab('users')}
          className={`px-3 py-1.5 rounded-md text-xs font-semibold ${tab === 'users' ? 'bg-slate-900 text-white dark:bg-blue-600' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800'}`}
        >
          Users & Permissions
        </button>
        <button
          type="button"
          onClick={() => setTab('audit')}
          className={`px-3 py-1.5 rounded-md text-xs font-semibold ${tab === 'audit' ? 'bg-slate-900 text-white dark:bg-blue-600' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800'}`}
        >
          Audit Log ({logs.length})
        </button>
      </div>

      {tab === 'users' && (
        <div className="space-y-5">
          <form onSubmit={handleCreateUser} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs">
            <input required placeholder="Full Name" value={newUser.name} onChange={(e) => setNewUser({ ...newUser, name: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input required type="email" placeholder="Work Email" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value as UserRole })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
              {Object.entries(ROLE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <input placeholder="Sales Code (Optional)" value={newUser.salesCode} onChange={(e) => setNewUser({ ...newUser, salesCode: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <button type="submit" className="inline-flex items-center justify-center gap-1 px-4 py-2 rounded bg-blue-600 text-white font-semibold">
              <Plus className="h-3.5 w-3.5" /> Add User
            </button>
          </form>

          {editingUser && (
            <div className="bg-white dark:bg-slate-900 border-2 border-blue-600/30 rounded-lg p-5 text-xs space-y-4">
              <div className="flex justify-between items-center">
                <div className="font-bold text-sm flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-blue-600" /> Edit Permissions: {editingUser.name}
                </div>
                <button type="button" onClick={() => setEditingUser(null)} className="text-slate-500">Close</button>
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
              <button type="button" onClick={() => void handleSavePermissions()} className="px-4 py-2 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold">
                Save User Permissions
              </button>
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr><th className="p-3">User</th><th className="p-3">Email</th><th className="p-3">Role</th><th className="p-3">Status</th><th className="p-3 text-right">Permissions</th></tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-3 font-semibold">{u.name}</td>
                    <td className="p-3 font-mono-num text-slate-500">{u.email}</td>
                    <td className="p-3">{ROLE_LABELS[u.role] ?? u.role}</td>
                    <td className="p-3">{u.isActive ? <span className="text-emerald-600 font-semibold">Active</span> : 'Disabled'}</td>
                    <td className="p-3 text-right">
                      <button type="button" onClick={() => setEditingUser(u)} className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 font-semibold">
                        Configure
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
                <tr><th className="p-3">Timestamp</th><th className="p-3">User</th><th className="p-3">Action</th><th className="p-3">Entity</th><th className="p-3">Reference</th></tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-3 font-mono-num text-slate-500">{new Date(l.createdAt).toLocaleString()}</td>
                    <td className="p-3 font-semibold">{l.userName}</td>
                    <td className="p-3"><span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono-num text-[11px]">{l.action}</span></td>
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
