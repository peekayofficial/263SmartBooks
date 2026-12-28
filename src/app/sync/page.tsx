'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  RefreshCw,
  Wifi,
  WifiOff,
  HardDriveDownload,
  Upload,
  CalendarDays,
  Laptop,
  Smartphone,
  ShieldCheck,
  ShieldOff,
  AlertTriangle,
  CheckCircle2,
  Database,
  Plus,
  BellRing,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { idbDeleteQueueItem, idbGetStorageSummary, idbListQueueItems, type OfflineQueueItem } from '@/lib/offline/db';
import { setDeviceLocalName } from '@/lib/offline/sync-client';

interface FiscalYearDb {
  id: string;
  name: string;
  databaseName: string | null;
  fiscalYear: number;
  isCurrentFiscalYear: boolean;
  createdAt: string;
}

interface DeviceRow {
  id: string;
  deviceUid: string;
  deviceName: string;
  platform: 'WINDOWS' | 'MACOS' | 'IOS' | 'ANDROID' | 'WEB';
  status: 'ACTIVE' | 'REVOKED';
  assignedUserId: string | null;
  assignedUser: { id: string; name: string; username: string | null } | null;
  allowedRolesJson: string[] | null;
  lastIpAddress: string | null;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  pendingCountReported: number;
}

interface SyncRecordRow {
  id: string;
  clientTxId: string;
  entityType: string;
  status: 'SYNCED' | 'CONFLICT' | 'FAILED' | 'RESOLVED_DISCARDED';
  serverDocNumber: string | null;
  errorMessage: string | null;
  attempts: number;
  syncedAt: string | null;
  createdAt: string;
  device: { deviceName: string; platform: string } | null;
}

interface CompanyUserOption {
  id: string;
  name: string;
  username: string | null;
  role: string;
}

export default function SyncDashboardPage() {
  const router = useRouter();
  const {
    session,
    networkStatus,
    pendingSyncCount,
    conflictCount,
    failedSyncCount,
    lastSyncAt,
    deviceIdentity,
    triggerSync,
    refreshSession,
    refreshSyncStats,
    notify,
  } = useApp();

  const [fiscalYears, setFiscalYears] = useState<FiscalYearDb[]>([]);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [serverRecords, setServerRecords] = useState<SyncRecordRow[]>([]);
  const [localQueue, setLocalQueue] = useState<OfflineQueueItem[]>([]);
  const [users, setUsers] = useState<CompanyUserOption[]>([]);
  const [localStats, setLocalStats] = useState<{
    snapshotsCount: number;
    offlineUsersCount: number;
    pendingCount: number;
    conflictCount: number;
    failedCount: number;
    syncedLocalCount: number;
    lastSyncedAt: string | null;
  } | null>(null);
  const [latestBackup, setLatestBackup] = useState<{
    version: number;
    label: string;
    checksumSha256: string;
    createdAt: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);

  const [customDeviceName, setCustomDeviceName] = useState('');
  const [showNewYearModal, setShowNewYearModal] = useState(false);
  const [newYearForm, setNewYearForm] = useState({
    newFiscalYear: 2027,
    databaseName: '',
    carryForwardBalances: true,
    setAsCurrentFiscalYear: true,
  });
  const [creatingYear, setCreatingYear] = useState(false);
  const [sendingDailyAlert, setSendingDailyAlert] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const cid = session?.company.id;
      const [localList, stats] = await Promise.all([
        idbListQueueItems(cid),
        idbGetStorageSummary(cid),
      ]);
      setLocalQueue(localList);
      setLocalStats(stats);

      if (typeof navigator !== 'undefined' && !navigator.onLine) return;

      const [syncRes, fyRes, devRes, usersRes] = await Promise.all([
        fetch(`/api/sync?deviceUid=${encodeURIComponent(deviceIdentity.deviceUid)}`, {
          cache: 'no-store',
        }),
        fetch('/api/fiscal-years', { cache: 'no-store' }),
        fetch('/api/devices', { cache: 'no-store' }),
        fetch('/api/users', { cache: 'no-store' }),
      ]);

      if (syncRes.ok) {
        const s = await syncRes.json();
        setServerRecords(s.syncRecords ?? []);
        setLatestBackup(s.latestBackup ?? null);
      }
      if (fyRes.ok) {
        const f = await fyRes.json();
        setFiscalYears(f.years ?? []);
      }
      if (devRes.ok) {
        const d = await devRes.json();
        setDevices(d.devices ?? []);
      }
      if (usersRes.ok) {
        const u = await usersRes.json();
        setUsers((u.users ?? []).map((x: CompanyUserOption) => x));
      }
    } catch {
      // Offline mode continues using local IndexedDB data
    } finally {
      setLoading(false);
    }
  }, [session, deviceIdentity.deviceUid]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      setCustomDeviceName(deviceIdentity.deviceName);
      const nextYr = (session?.company.fiscalYear ?? 2026) + 1;
      const baseSlug = (session?.company.tradingName || session?.company.name || 'Company')
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 24);
      setNewYearForm((p) => ({
        ...p,
        newFiscalYear: nextYr,
        databaseName: p.databaseName || `${baseSlug}${nextYr}`,
      }));
      void loadAll();
    });
    return () => {
      active = false;
    };
  }, [loadAll, deviceIdentity.deviceName, session?.company.fiscalYear, session?.company.name, session?.company.tradingName]);

  const registerCurrentDevice = async () => {
    const chosenName = customDeviceName.trim() || deviceIdentity.deviceName;
    setDeviceLocalName(chosenName);
    const res = await fetch('/api/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceUid: deviceIdentity.deviceUid,
        deviceName: chosenName,
        platform: deviceIdentity.platform,
        pendingCountReported: pendingSyncCount,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to register device', 'error');
      return;
    }
    notify(`Device "${d.device.deviceName}" registered for ${session?.company.databaseName || session?.company.name}.`);
    await loadAll();
  };

  const handleDeviceUpdate = async (
    deviceId: string,
    updates: {
      status?: 'ACTIVE' | 'REVOKED';
      assignedUserId?: string | null;
      allowedRoles?: string[];
    }
  ) => {
    const res = await fetch('/api/devices', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: deviceId, ...updates }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Device update failed', 'error');
      return;
    }
    notify(updates.status === 'REVOKED' ? 'Device access revoked.' : 'Device permissions updated.');
    await loadAll();
  };

  const handleFiscalYearAction = async (
    action: 'SWITCH_YEAR' | 'SET_CURRENT_YEAR',
    targetCompanyId: string
  ) => {
    const res = await fetch('/api/fiscal-years', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, targetCompanyId }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Action failed', 'error');
      return;
    }
    notify(
      action === 'SWITCH_YEAR'
        ? `Switched active workspace to ${d.databaseName}.`
        : 'Default CURRENT FINANCIAL YEAR updated.'
    );
    await refreshSession();
    await loadAll();
    router.refresh();
  };

  const handleCreateFiscalYear = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingYear(true);
    try {
      const res = await fetch('/api/fiscal-years', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CREATE_YEAR',
          fiscalYear: newYearForm.newFiscalYear,
          databaseName: newYearForm.databaseName || undefined,
          setAsCurrent: newYearForm.setAsCurrentFiscalYear,
          transferOpeningBalances: newYearForm.carryForwardBalances,
          transferStockOnHand: newYearForm.carryForwardBalances,
          transferCustomerSupplierBalances: newYearForm.carryForwardBalances,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Failed to create financial year database', 'error');
        return;
      }
      notify(`Created financial year database "${d.company?.databaseName || newYearForm.databaseName}".`);
      setShowNewYearModal(false);
      await refreshSession();
      await loadAll();
    } finally {
      setCreatingYear(false);
    }
  };

  const handleResolveConflict = async (
    syncRecordId: string,
    resolutionAction: 'OVERRIDE_NEGATIVE_STOCK' | 'DISCARD_WITH_AUDIT'
  ) => {
    const res = await fetch('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'RESOLVE_CONFLICT',
        syncRecordId,
        resolutionAction,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to resolve conflict', 'error');
      return;
    }
    notify(`Conflict resolved (${resolutionAction}).`);
    await loadAll();
  };

  const sendDailySalesReportNow = async () => {
    setSendingDailyAlert(true);
    try {
      const res = await fetch('/api/notifications', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'SEND_DAILY_SUMMARY' }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify((d as { error?: string }).error ?? 'Failed to send daily sales summary', 'error');
        return;
      }
      notify(
        `Daily Sales Notification pushed: ${(d as { txCount?: number }).txCount ?? 0} sale(s) = ${session?.company.baseCurrencyCode ?? 'USD'} ${Number((d as { dailyTotal?: number }).dailyTotal ?? 0).toFixed(2)}`
      );
    } finally {
      setSendingDailyAlert(false);
    }
  };

  const isAdmin =
    session?.role === 'SYSTEM_ADMIN' ||
    session?.role === 'BUSINESS_OWNER' ||
    session?.permissions.canManageSettings;

  const backupHealthy = Boolean(latestBackup);
  const currentDbLabel =
    session?.company.databaseName || session?.company.tradingName || session?.company.name || '';

  return (
    <AppShell
      title="Synchronisation, Financial Years & Device Control"
      subtitle="Multi-device offline queue, conflict resolution, Pastel-style financial year databases & registered terminals"
      actions={
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={networkStatus === 'OFFLINE' || networkStatus === 'SYNCING'}
            onClick={() => void triggerSync(false).then(() => loadAll())}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold shadow-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${networkStatus === 'SYNCING' ? 'animate-spin' : ''}`} />
            Sync Now
          </button>
          <button
            type="button"
            disabled={sendingDailyAlert}
            onClick={() => void sendDailySalesReportNow()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
          >
            <BellRing className="h-3.5 w-3.5" />
            Daily Sales Alert
          </button>
          <Link
            href="/backup-restore"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold"
          >
            <HardDriveDownload className="h-3.5 w-3.5" />
            Backup &amp; Restore
          </Link>
        </div>
      }
    >
      {/* Top System Status Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-5 gap-3 mb-5">
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Connection Status</span>
            {networkStatus === 'OFFLINE' ? (
              <WifiOff className="h-4 w-4 text-amber-500" />
            ) : (
              <Wifi className="h-4 w-4 text-emerald-500" />
            )}
          </div>
          <div className="mt-1.5 flex items-center gap-2">
            <span
              className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                networkStatus === 'OFFLINE'
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                  : networkStatus === 'SYNCING'
                    ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
              }`}
            >
              {networkStatus}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1 truncate">
            Last sync: {lastSyncAt ? new Date(lastSyncAt).toLocaleString() : 'Not yet synced'}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Active Company &amp; FY</span>
            <CalendarDays className="h-4 w-4 text-blue-600" />
          </div>
          <div className="mt-1.5 text-sm font-bold text-slate-900 dark:text-white truncate">
            {currentDbLabel}
          </div>
          <p className="text-[11px] text-blue-600 dark:text-blue-400 font-semibold mt-1">
            {session?.company.isCurrentFiscalYear
              ? `FY ${session?.company.fiscalYear ?? 2026} • CURRENT YEAR`
              : `FY ${session?.company.fiscalYear ?? 2026} (Historical / Archive)`}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Current Device</span>
            {deviceIdentity.platform === 'IOS' || deviceIdentity.platform === 'ANDROID' ? (
              <Smartphone className="h-4 w-4 text-indigo-500" />
            ) : (
              <Laptop className="h-4 w-4 text-indigo-500" />
            )}
          </div>
          <div className="mt-1.5 text-sm font-bold text-slate-900 dark:text-white truncate">
            {deviceIdentity.deviceName}
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            {deviceIdentity.platform} • ID {deviceIdentity.deviceUid.slice(0, 14)}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Sync Queue &amp; Conflicts</span>
            {conflictCount > 0 || failedSyncCount > 0 ? (
              <AlertTriangle className="h-4 w-4 text-rose-500" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            )}
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-lg font-bold font-mono-num">{pendingSyncCount}</span>
            <span className="text-xs text-slate-500">pending</span>
            {(conflictCount > 0 || failedSyncCount > 0) && (
              <span className="text-xs font-bold text-rose-600">
                • {conflictCount} conflict / {failedSyncCount} failed
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            IndexedDB: {localStats?.snapshotsCount ?? 0} DB(s), {localStats?.offlineUsersCount ?? 0} offline user(s)
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 col-span-2 md:col-span-4 xl:col-span-1">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Backup Health</span>
            <Database className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 flex items-center gap-2">
            <span
              className={`px-2 py-0.5 rounded text-xs font-bold ${
                backupHealthy
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {backupHealthy ? `Healthy (v${latestBackup?.version})` : 'Backup Recommended'}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1 truncate">
            {latestBackup
              ? `Last: ${new Date(latestBackup.createdAt).toLocaleDateString()}`
              : 'No encrypted snapshot yet'}
          </p>
        </div>
      </div>

      {/* Quick Action Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 mb-5 flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => void triggerSync(false).then(() => loadAll())}
          className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Sync Now
        </button>
        <Link
          href="/backup-restore"
          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <HardDriveDownload className="h-3.5 w-3.5" /> Backup Now
        </Link>
        <Link
          href="/backup-restore#restore"
          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <Upload className="h-3.5 w-3.5" /> Restore Backup
        </Link>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setShowNewYearModal(true)}
            className="px-3 py-1.5 rounded-lg border border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-blue-50 dark:hover:bg-blue-950/30"
          >
            <Plus className="h-3.5 w-3.5" /> New Financial Year Database
          </button>
        )}
        <a
          href="#devices"
          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <Laptop className="h-3.5 w-3.5" /> Manage Devices
        </a>
        {loading && <span className="text-xs text-slate-400 ml-auto">Refreshing status...</span>}
      </div>

      {/* Section 1: Company Financial Year Databases (Pastel Style) */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden mb-5">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-800/60">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-blue-600" />
              Company Financial Year Databases (Sage Pastel Style)
            </h2>
            <p className="text-xs text-slate-500">
              Separate annual accounting databases ({fiscalYears.map((y) => y.databaseName || y.name).join(', ') || currentDbLabel}). Prior years remain untouched for audit &amp; historical reporting.
            </p>
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowNewYearModal(true)}
              className="px-3 py-1.5 rounded-lg bg-[#0f172a] hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" /> Create Next Financial Year
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50/70 dark:bg-slate-800/40 text-slate-500 text-left">
              <tr>
                <th className="px-4 py-2.5">Database Name</th>
                <th className="px-4 py-2.5">Company</th>
                <th className="px-4 py-2.5">Financial Year</th>
                <th className="px-4 py-2.5">Default Routing</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {fiscalYears.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-4 text-slate-500">
                    Active database: <span className="font-bold">{currentDbLabel}</span> (FY {session?.company.fiscalYear ?? 2026})
                  </td>
                </tr>
              ) : (
                fiscalYears.map((fy) => {
                  const isActiveWorkspace = fy.id === session?.company.id;
                  return (
                    <tr key={fy.id} className={isActiveWorkspace ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''}>
                      <td className="px-4 py-2.5 font-bold text-slate-900 dark:text-white">
                        {fy.databaseName || fy.name}
                        {isActiveWorkspace && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-blue-600 text-white text-[10px]">
                            OPEN NOW
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">{fy.name}</td>
                      <td className="px-4 py-2.5 font-mono-num">FY {fy.fiscalYear}</td>
                      <td className="px-4 py-2.5">
                        {fy.isCurrentFiscalYear ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 font-bold text-[10px]">
                            CURRENT FINANCIAL YEAR
                          </span>
                        ) : (
                          <span className="text-slate-500">Prior / Standby Year</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right space-x-2">
                        {!isActiveWorkspace && (
                          <button
                            type="button"
                            onClick={() => void handleFiscalYearAction('SWITCH_YEAR', fy.id)}
                            className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                          >
                            Switch to Year
                          </button>
                        )}
                        {isAdmin && !fy.isCurrentFiscalYear && (
                          <button
                            type="button"
                            onClick={() => void handleFiscalYearAction('SET_CURRENT_YEAR', fy.id)}
                            className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                          >
                            Set as CURRENT FY
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section 2: Local Offline Queue & Central Sync Log */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-5">
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold">This Device IndexedDB Offline Queue</h3>
              <p className="text-[11px] text-slate-500">
                Transactions saved locally offline remain here until verified by central PostgreSQL.
              </p>
            </div>
            <span className="text-xs font-mono-num font-bold text-slate-600 dark:text-slate-300">
              {localQueue.length} item(s)
            </span>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {localQueue.length === 0 ? (
              <p className="p-4 text-xs text-slate-500 text-center">
                No offline transactions queued on this device.
              </p>
            ) : (
              localQueue.map((item) => (
                <div key={item.clientTxId} className="p-3 text-xs flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          item.status === 'SYNCED'
                            ? 'bg-emerald-100 text-emerald-700'
                            : item.status === 'CONFLICT'
                              ? 'bg-rose-100 text-rose-700'
                              : item.status === 'FAILED'
                                ? 'bg-red-100 text-red-700'
                                : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {item.status}
                      </span>
                      <span className="font-bold truncate">{item.summary}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {item.entityType} • Ref: {item.serverDocNumber || item.provisionalNumber} •{' '}
                      {new Date(item.clientCreatedAt).toLocaleString()}
                    </p>
                    {item.errorMessage && (
                      <p className="text-[11px] text-rose-600 mt-0.5">{item.errorMessage}</p>
                    )}
                  </div>
                  {item.status === 'SYNCED' && (
                    <button
                      type="button"
                      onClick={() =>
                        void idbDeleteQueueItem(item.clientTxId).then(() => {
                          void refreshSyncStats();
                          void loadAll();
                        })
                      }
                      className="text-[11px] text-slate-400 hover:text-slate-700 shrink-0"
                    >
                      Clear
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold">Central Sync Audit &amp; Conflict Resolution</h3>
              <p className="text-[11px] text-slate-500">
                Server deduplication via unique Client TX ID; conflicts require explicit review.
              </p>
            </div>
            <span className="text-xs font-mono-num font-bold text-slate-600 dark:text-slate-300">
              {serverRecords.length} record(s)
            </span>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {serverRecords.length === 0 ? (
              <p className="p-4 text-xs text-slate-500 text-center">
                No server sync batches recorded yet.
              </p>
            ) : (
              serverRecords.map((rec) => (
                <div key={rec.id} className="p-3 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          rec.status === 'SYNCED'
                            ? 'bg-emerald-100 text-emerald-700'
                            : rec.status === 'CONFLICT'
                              ? 'bg-rose-100 text-rose-700'
                              : rec.status === 'RESOLVED_DISCARDED'
                                ? 'bg-slate-200 text-slate-600'
                                : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {rec.status}
                      </span>
                      <span className="font-bold">
                        {rec.entityType} {rec.serverDocNumber ? `→ ${rec.serverDocNumber}` : ''}
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-400">
                      {rec.device?.deviceName ?? 'Web'}
                    </span>
                  </div>
                  {rec.errorMessage && (
                    <p className="text-[11px] text-rose-600">{rec.errorMessage}</p>
                  )}
                  {(rec.status === 'CONFLICT' || rec.status === 'FAILED') && isAdmin && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleResolveConflict(rec.id, 'OVERRIDE_NEGATIVE_STOCK')}
                        className="px-2 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold"
                      >
                        Approve &amp; Force Post
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleResolveConflict(rec.id, 'DISCARD_WITH_AUDIT')}
                        className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px] font-semibold"
                      >
                        Discard with Audit Log
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Section 3: Registered Company Devices */}
      <div
        id="devices"
        className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Registered Multi-Device Terminals (Computers &amp; Smartphones)
            </h2>
            <p className="text-xs text-slate-500">
              View connected company terminals, restrict specific devices to users/roles, or revoke lost devices immediately.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              value={customDeviceName}
              onChange={(e) => setCustomDeviceName(e.target.value)}
              placeholder="Name this computer/phone"
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <button
              type="button"
              onClick={() => void registerCurrentDevice()}
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
            >
              Register / Rename This Device
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50/70 dark:bg-slate-800/40 text-slate-500 text-left">
              <tr>
                <th className="px-4 py-2.5">Device Name</th>
                <th className="px-4 py-2.5">Platform</th>
                <th className="px-4 py-2.5">Assigned User</th>
                <th className="px-4 py-2.5">Last Sync</th>
                <th className="px-4 py-2.5">Status</th>
                {isAdmin && <th className="px-4 py-2.5 text-right">Access Control</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {devices.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-4 text-slate-500 text-center">
                    Click &quot;Register / Rename This Device&quot; to register this workstation or smartphone.
                  </td>
                </tr>
              ) : (
                devices.map((dev) => {
                  const isThis = dev.deviceUid === deviceIdentity.deviceUid;
                  return (
                    <tr key={dev.id} className={isThis ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''}>
                      <td className="px-4 py-2.5 font-bold">
                        {dev.deviceName}
                        {isThis && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-blue-600 text-white text-[10px]">
                            THIS DEVICE
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">{dev.platform}</td>
                      <td className="px-4 py-2.5">
                        {isAdmin ? (
                          <select
                            value={dev.assignedUserId ?? ''}
                            onChange={(e) =>
                              void handleDeviceUpdate(dev.id, {
                                assignedUserId: e.target.value || null,
                              })
                            }
                            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                          >
                            <option value="">Any Authorised Company User</option>
                            {users.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name} ({u.role})
                              </option>
                            ))}
                          </select>
                        ) : (
                          dev.assignedUser?.name || 'Shared Terminal'
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-slate-500 font-mono-num">
                        {dev.lastSyncAt ? new Date(dev.lastSyncAt).toLocaleString() : '—'}
                        {dev.lastSyncStatus ? ` • ${dev.lastSyncStatus}` : ''}
                      </td>
                      <td className="px-4 py-2.5">
                        {dev.status === 'ACTIVE' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-bold text-[10px]">
                            <ShieldCheck className="h-3 w-3" /> ACTIVE
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-bold text-[10px]">
                            <ShieldOff className="h-3 w-3" /> REVOKED
                          </span>
                        )}
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-2.5 text-right">
                          {dev.status === 'ACTIVE' ? (
                            <button
                              type="button"
                              onClick={() => void handleDeviceUpdate(dev.id, { status: 'REVOKED' })}
                              className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white font-semibold"
                            >
                              Revoke Device
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleDeviceUpdate(dev.id, { status: 'ACTIVE' })}
                              className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                            >
                              Reactivate
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create New Financial Year Modal */}
      {showNewYearModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateFiscalYear}
            className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3 bg-[#0f172a] text-white font-bold text-sm flex items-center justify-between">
              <span>Create New Financial Year Database</span>
              <button type="button" onClick={() => setShowNewYearModal(false)}>
                ✕
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-600 dark:text-slate-400">
                Creates an isolated annual database (e.g. <strong>PrintCircuit2027</strong>) while preserving all prior year transactions and automatically copying users, master setup, customers, suppliers, items, and optional opening balances.
              </p>
              <div>
                <label className="block font-semibold mb-1">New Financial Year</label>
                <input
                  type="number"
                  min={2020}
                  max={2100}
                  required
                  value={newYearForm.newFiscalYear}
                  onChange={(e) => {
                    const yr = Number(e.target.value);
                    const prefix = (session?.company.tradingName || session?.company.name || 'Company')
                      .replace(/[^A-Za-z0-9]/g, '')
                      .slice(0, 24);
                    setNewYearForm({
                      ...newYearForm,
                      newFiscalYear: yr,
                      databaseName: `${prefix}${yr}`,
                    });
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Database Name</label>
                <input
                  required
                  value={newYearForm.databaseName}
                  onChange={(e) => setNewYearForm({ ...newYearForm, databaseName: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                />
              </div>
              <label className="flex items-center gap-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newYearForm.carryForwardBalances}
                  onChange={(e) =>
                    setNewYearForm({ ...newYearForm, carryForwardBalances: e.target.checked })
                  }
                />
                <span>
                  Transfer Opening Balances (Balance Sheet GL + Retained Earnings + Customer/Supplier balances + Closing Stock)
                </span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newYearForm.setAsCurrentFiscalYear}
                  onChange={(e) =>
                    setNewYearForm({ ...newYearForm, setAsCurrentFiscalYear: e.target.checked })
                  }
                />
                <span>Set as CURRENT FINANCIAL YEAR default on Login</span>
              </label>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowNewYearModal(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingYear}
                  className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-60"
                >
                  {creatingYear ? 'Creating Year DB...' : 'Create Financial Year'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </AppShell>
  );
}
