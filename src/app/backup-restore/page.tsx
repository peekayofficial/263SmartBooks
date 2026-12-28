'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  HardDriveDownload,
  Upload,
  ShieldCheck,
  Clock,
  Share2,
  Usb,
  CheckCircle2,
  AlertTriangle,
  History,
  FileLock2,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';

interface BackupItem {
  id: string;
  version: number;
  label: string;
  databaseName: string | null;
  fiscalYear: number | null;
  backupScope: string;
  backupType: string;
  checksumSha256: string;
  recordCountsJson: Record<string, number>;
  sizeBytes: number;
  createdByName: string | null;
  createdAt: string;
  restoredAt: string | null;
}

interface AuditEntry {
  id: string;
  action: string;
  userName: string;
  reference: string | null;
  createdAt: string;
}

interface ExternalVerifyPreview {
  verified: boolean;
  checksumSha256: string;
  schemaVersion: string;
  backupScope: string;
  companyName: string;
  databaseName: string;
  fiscalYear: number;
  exportedAt: string;
  yearsIncluded: { companyId: string; databaseName: string; fiscalYear: number }[];
  rawBundle: Record<string, unknown>;
}

export default function BackupRestorePage() {
  const { session, notify } = useApp();
  const [backups, setBackups] = useState<BackupItem[]>([]);
  const [restoreLogs, setRestoreLogs] = useState<AuditEntry[]>([]);
  const [schedule, setSchedule] = useState<{
    frequency: 'MANUAL' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
    reminderEnabled: boolean;
    destinationHint?: string | null;
  }>({ frequency: 'DAILY', reminderEnabled: true, destinationHint: 'External USB / Downloads' });
  const [backupDue, setBackupDue] = useState(false);
  const [scope, setScope] = useState<'YEAR' | 'ALL_YEARS'>('YEAR');
  const [customLabel, setCustomLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [confirmAck, setConfirmAck] = useState(false);
  const [externalPreview, setExternalPreview] = useState<ExternalVerifyPreview | null>(null);
  const [externalAck, setExternalAck] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadBackups = useCallback(async () => {
    const res = await fetch('/api/security/backups', { cache: 'no-store' });
    if (!res.ok) return;
    const d = await res.json();
    setBackups(d.backups ?? []);
    setRestoreLogs(d.restoreLogs ?? []);
    if (d.schedule) setSchedule(d.schedule);
    setBackupDue(Boolean(d.backupDue));
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      void loadBackups();
    });
    return () => {
      active = false;
    };
  }, [loadBackups]);

  const handleBackupNow = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/security/backups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CREATE',
          scope,
          label: customLabel.trim() || undefined,
          backupType: 'MANUAL',
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Backup creation failed', 'error');
        return;
      }
      setCustomLabel('');
      notify(`Encrypted backup v${d.backup.version} (${d.backup.databaseName}) created cleanly.`);
      await loadBackups();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/security/backups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'SET_SCHEDULE',
        frequency: schedule.frequency,
        reminderEnabled: schedule.reminderEnabled,
        destinationHint: schedule.destinationHint,
      }),
    });
    if (res.ok) {
      notify(`Backup schedule saved (${schedule.frequency}).`);
      await loadBackups();
    }
  };

  const exportPortableFile = async (
    backupId: string,
    delivery: 'PICK_USB' | 'DOWNLOAD' | 'SHARE_MOBILE'
  ) => {
    setBusy(true);
    try {
      const res = await fetch('/api/security/backups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'EXPORT', backupId }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Export failed', 'error');
        return;
      }
      const jsonText = JSON.stringify(d.encryptedBundle, null, 2);
      const blob = new Blob([jsonText], { type: 'application/json' });
      const filename = d.filename as string;

      if (
        delivery === 'PICK_USB' &&
        typeof window !== 'undefined' &&
        'showSaveFilePicker' in window
      ) {
        try {
          const picker = window as Window & {
            showSaveFilePicker: (opts: {
              suggestedName: string;
              types: { description: string; accept: Record<string, string[]> }[];
            }) => Promise<{
              createWritable: () => Promise<{
                write: (data: Blob) => Promise<void>;
                close: () => Promise<void>;
              }>;
            }>;
          };
          const handle = await picker.showSaveFilePicker({
            suggestedName: filename,
            types: [
              {
                description: '263 Smart Books Encrypted Backup',
                accept: { 'application/json': ['.json', '.sb263bak.json'] },
              },
            ],
          });
          const writable = await handle.createWritable();
          await writable.write(blob);
          await writable.close();
          notify(`Saved encrypted backup "${filename}" directly to your chosen folder/USB drive.`);
          return;
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') return;
        }
      }

      if (
        delivery === 'SHARE_MOBILE' &&
        typeof navigator !== 'undefined' &&
        'share' in navigator
      ) {
        const file = new File([blob], filename, { type: 'application/json' });
        const navShare = navigator as Navigator & {
          canShare?: (data: { files?: File[] }) => boolean;
          share: (data: { title?: string; text?: string; files?: File[] }) => Promise<void>;
        };
        if (!navShare.canShare || navShare.canShare({ files: [file] })) {
          await navShare.share({
            title: `263 Smart Books Backup (${filename})`,
            text: `Encrypted AES-256-GCM accounting backup • SHA-256 ${d.checksumSha256}`,
            files: [file],
          });
          notify('Opened system share sheet to save backup file.');
          return;
        }
      }

      // Universal download fallback (Windows, macOS, Android, iOS Files)
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      notify(`Downloaded "${filename}" — copy or save to your USB drive / iCloud / Files.`);
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreSnapshot = async () => {
    if (!confirmRestoreId || !confirmAck) {
      notify('Confirm overwrite warning before restoring.', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/security/backups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'RESTORE',
          backupId: confirmRestoreId,
          confirmOverwrite: true,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Restore failed', 'error');
        return;
      }
      notify(`Restored snapshot v${d.restoredVersion} (SHA-256 verified).`);
      setConfirmRestoreId(null);
      setConfirmAck(false);
      await loadBackups();
    } finally {
      setBusy(false);
    }
  };

  const handleUploadExternalFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const rawBundle = JSON.parse(text) as Record<string, unknown>;
      const res = await fetch('/api/security/backups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'VERIFY_EXTERNAL', bundle: rawBundle }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Backup integrity validation failed', 'error');
        return;
      }
      setExternalPreview({ ...d, rawBundle });
      setExternalAck(false);
      notify(`Verified SHA-256 integrity for ${d.databaseName}.`);
    } catch {
      notify('Invalid .sb263bak.json backup file format.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleRestoreExternal = async () => {
    if (!externalPreview || !externalAck) {
      notify('Confirm overwrite acknowledgement before restoring external file.', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/security/backups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'RESTORE_EXTERNAL',
          bundle: externalPreview.rawBundle,
          confirmOverwrite: true,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'External restore failed', 'error');
        return;
      }
      notify(`Restored ${d.restoredDatabase} from external USB/drive backup (SHA-256 verified).`);
      setExternalPreview(null);
      setExternalAck(false);
      await loadBackups();
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      title="Encrypted Backup & Restore Centre"
      subtitle="Export AES-256-GCM encrypted databases to USB flash drives, external disks, iOS Files or Android storage"
      actions={
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleBackupNow()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs"
        >
          <HardDriveDownload className="h-4 w-4" />
          Backup Now
        </button>
      }
    >
      {backupDue && (
        <div className="mb-4 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-amber-800 dark:text-amber-200 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              Scheduled {schedule.frequency} backup reminder: back up {session?.company.databaseName || session?.company.name} now and export to external storage.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleBackupNow()}
            className="px-3 py-1 rounded bg-amber-600 text-white font-bold shrink-0"
          >
            Run Backup
          </button>
        </div>
      )}

      {/* Top Grid: Create Backup + Automatic Schedule */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-5">
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <FileLock2 className="h-4 w-4 text-blue-600" /> Create AES-256-GCM Company Backup
            </h2>
            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
              SHA-256 Protected
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <button
              type="button"
              onClick={() => setScope('YEAR')}
              className={`p-3 rounded-xl border text-left transition-all ${
                scope === 'YEAR'
                  ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30 font-semibold'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="font-bold">Current Financial Year Only</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {session?.company.databaseName || session?.company.name} (FY {session?.company.fiscalYear ?? 2026})
              </div>
            </button>
            <button
              type="button"
              onClick={() => setScope('ALL_YEARS')}
              className={`p-3 rounded-xl border text-left transition-all ${
                scope === 'ALL_YEARS'
                  ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30 font-semibold'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="font-bold">Complete Multi-Year Archive</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Includes all company financial years, users &amp; attachments
              </div>
            </button>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Optional Backup Label</label>
            <input
              value={customLabel}
              onChange={(e) => setCustomLabel(e.target.value)}
              placeholder={`e.g. Month-End USB Backup (${session?.company.databaseName || '263smartbooks'})`}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleBackupNow()}
              className="px-4 py-2 rounded-lg bg-[#0f172a] hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <HardDriveDownload className="h-3.5 w-3.5" />
              {busy ? 'Encrypting...' : 'Backup Now'}
            </button>
            {backups[0] && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void exportPortableFile(backups[0].id, 'PICK_USB')}
                  className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Usb className="h-3.5 w-3.5" /> Save Latest to USB / Drive
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void exportPortableFile(backups[0].id, 'SHARE_MOBILE')}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Share2 className="h-3.5 w-3.5" /> Share / Save (Mobile)
                </button>
              </>
            )}
          </div>
        </div>

        {/* Automatic Backup Schedule & Restore from External File */}
        <div className="space-y-5">
          <form
            onSubmit={handleSaveSchedule}
            className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 text-xs"
          >
            <h2 className="text-sm font-bold flex items-center gap-2">
              <Clock className="h-4 w-4 text-blue-600" /> Scheduled Backups &amp; Reminders
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Automatic Cadence</label>
                <select
                  value={schedule.frequency}
                  onChange={(e) =>
                    setSchedule({
                      ...schedule,
                      frequency: e.target.value as 'MANUAL' | 'DAILY' | 'WEEKLY' | 'MONTHLY',
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="DAILY">Daily Backup Reminder</option>
                  <option value="WEEKLY">Weekly Backup Reminder</option>
                  <option value="MONTHLY">Monthly Backup Reminder</option>
                  <option value="MANUAL">Manual Only</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">External Destination Hint</label>
                <input
                  value={schedule.destinationHint ?? ''}
                  onChange={(e) => setSchedule({ ...schedule, destinationHint: e.target.value })}
                  placeholder="e.g. D:\SmartBooks Backups (USB)"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            </div>
            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={schedule.reminderEnabled}
                  onChange={(e) => setSchedule({ ...schedule, reminderEnabled: e.target.checked })}
                />
                <span>Send automated backup due notifications</span>
              </label>
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
              >
                Save Schedule
              </button>
            </div>
          </form>

          <div
            id="restore"
            className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 text-xs"
          >
            <h2 className="text-sm font-bold flex items-center gap-2">
              <Upload className="h-4 w-4 text-amber-600" /> Restore from External USB / File
            </h2>
            <p className="text-slate-500">
              Select a <code>.sb263bak.json</code> backup file from a USB flash drive, external hard drive or mobile Files. SHA-256 checksum &amp; tenant isolation are verified before any data changes.
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.sb263bak.json"
              onChange={handleUploadExternalFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-4 py-2 rounded-lg border-2 border-dashed border-blue-400 dark:border-blue-700 text-blue-700 dark:text-blue-300 font-bold hover:bg-blue-50/50 dark:hover:bg-blue-950/30 w-full"
            >
              Choose .sb263bak.json Backup File to Verify &amp; Restore
            </button>

            {externalPreview && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 space-y-2">
                <div className="flex items-center gap-1.5 font-bold text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" /> Integrity Verified (SHA-256 Match)
                </div>
                <div className="text-[11px] space-y-0.5 text-slate-700 dark:text-slate-300">
                  <div>
                    <strong>Company / Database:</strong> {externalPreview.companyName} —{' '}
                    {externalPreview.databaseName} (FY {externalPreview.fiscalYear})
                  </div>
                  <div>
                    <strong>Scope:</strong> {externalPreview.backupScope} • <strong>Backup Date:</strong>{' '}
                    {new Date(externalPreview.exportedAt).toLocaleString()}
                  </div>
                  <div className="font-mono text-[10px] truncate">
                    <strong>SHA-256:</strong> {externalPreview.checksumSha256}
                  </div>
                </div>
                <label className="flex items-center gap-2 text-rose-700 dark:text-rose-300 font-semibold cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={externalAck}
                    onChange={(e) => setExternalAck(e.target.checked)}
                  />
                  <span>I understand this will restore settings, periods, prices &amp; masters from this backup.</span>
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={!externalAck || busy}
                    onClick={() => void handleRestoreExternal()}
                    className="px-3 py-1.5 rounded bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold"
                  >
                    Confirm &amp; Restore External Backup
                  </button>
                  <button
                    type="button"
                    onClick={() => setExternalPreview(null)}
                    className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Backup Snapshots Table */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden mb-5">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-600" /> Backup Versions &amp; Portable USB Exports
          </h3>
          <span className="text-xs text-slate-500">{backups.length} backup(s)</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50/70 dark:bg-slate-800/40 text-slate-500 text-left">
              <tr>
                <th className="px-4 py-2.5">Version &amp; Label</th>
                <th className="px-4 py-2.5">Database / Scope</th>
                <th className="px-4 py-2.5">Date &amp; Size</th>
                <th className="px-4 py-2.5">SHA-256 Checksum</th>
                <th className="px-4 py-2.5 text-right">Export / Restore</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {backups.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                    No encrypted backups yet. Click &quot;Backup Now&quot; to create your first snapshot.
                  </td>
                </tr>
              ) : (
                backups.map((b) => (
                  <tr key={b.id}>
                    <td className="px-4 py-2.5">
                      <div className="font-bold">
                        {b.label.startsWith(`v${b.version}`) ? b.label : `v${b.version} — ${b.label}`}
                      </div>
                      <div className="text-[11px] text-slate-500">By {b.createdByName ?? 'Admin'}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="font-semibold">{b.databaseName || session?.company.name}</span>
                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px]">
                        {b.backupScope === 'ALL_YEARS' ? 'ALL YEARS' : `FY ${b.fiscalYear ?? 2026}`}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono-num">
                      <div>{new Date(b.createdAt).toLocaleString()}</div>
                      <div className="text-[11px] text-slate-500">{(b.sizeBytes / 1024).toFixed(1)} KB</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[10px] text-slate-500 max-w-[160px] truncate">
                      {b.checksumSha256}
                    </td>
                    <td className="px-4 py-2.5 text-right space-x-1.5">
                      <button
                        type="button"
                        onClick={() => void exportPortableFile(b.id, 'PICK_USB')}
                        className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                      >
                        Save to USB
                      </button>
                      <button
                        type="button"
                        onClick={() => void exportPortableFile(b.id, 'DOWNLOAD')}
                        className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 font-semibold"
                      >
                        Download
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmRestoreId(b.id);
                          setConfirmAck(false);
                        }}
                        className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white font-semibold"
                      >
                        Restore
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Explicit Confirmation Box for Snapshot Restore */}
      {confirmRestoreId && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-rose-600 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" /> Confirm Administrator Backup Restore
            </h3>
            <p className="text-slate-600 dark:text-slate-300">
              Restoring this encrypted snapshot will validate its SHA-256 signature and restore company configuration, periods, item prices, customer credit limits, and approval rules.
            </p>
            <label className="flex items-center gap-2 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={confirmAck}
                onChange={(e) => setConfirmAck(e.target.checked)}
              />
              <span>Yes, proceed with Administrator Restore</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmRestoreId(null)}
                className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!confirmAck || busy}
                onClick={() => void handleRestoreSnapshot()}
                className="px-4 py-1.5 rounded bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold"
              >
                Confirm Restore
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restore & Backup Audit Log */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <History className="h-4 w-4 text-slate-600" /> Backup &amp; Restore Audit Trail
          </h3>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-56 overflow-y-auto">
          {restoreLogs.length === 0 ? (
            <p className="p-4 text-xs text-slate-500 text-center">No backup or restore events yet.</p>
          ) : (
            restoreLogs.map((log) => (
              <div key={log.id} className="px-4 py-2 text-xs flex items-center justify-between gap-3">
                <div>
                  <span className="font-bold">{log.action}</span>
                  {log.reference && <span className="text-slate-500 ml-2">({log.reference})</span>}
                  <span className="text-slate-500 ml-2">by {log.userName}</span>
                </div>
                <span className="text-[11px] text-slate-400 font-mono-num">
                  {new Date(log.createdAt).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </AppShell>
  );
}
