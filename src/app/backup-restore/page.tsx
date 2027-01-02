'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  FileSpreadsheet,
  Folder,
  FolderPlus,
  HardDrive,
  History,
  Image as ImageIcon,
  ShieldCheck,
  Upload,
  Database,
  RefreshCw,
  Sparkles,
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
  rawBundle: Record<string, unknown>;
}

interface ModuleStat {
  file: string;
  rawBytes: number;
  compressedBytes: number;
  savedPct: number;
  count: number;
}

interface StorageDashboardState {
  metrics: {
    databaseBytes: number;
    quotaBytes: number;
    usagePct: number;
    warningLevel: string;
    externalDriver: string;
    eligibleCandidates: {
      expiredTempCount: number;
      oldQuotationCount: number;
      offloadableAttachmentCount: number;
    };
  };
  policy: {
    autoCleanupEnabled: boolean;
    quotationRetentionDays: number;
    attachmentOffloadDays: number;
    tempRetentionDays: number;
    lastCleanupAt: string | null;
    previousStorageBytes: number | null;
    lastSpaceRecoveredBytes: number;
    lastCleanupStatus: string;
    lastBackupAt: string | null;
    lastBackupVerifyStatus: string;
    totalQuotationsArchived: number;
    totalTempRecordsCleared: number;
    totalAttachmentsOffloaded: number;
  };
  runs: {
    id: string;
    status: string;
    warningLevel: string;
    beforeBytes: number;
    afterBytes: number | null;
    recoveredBytes: number;
    quotationsArchived: number;
    tempRecordsCleared: number;
    attachmentsOffloaded: number;
    backupVerified: boolean;
    startedAt: string;
    errorMessage?: string | null;
  }[];
}

function fmtMb(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '—';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type DriveTarget = 'EXTERNAL_USB' | 'LOCAL_DOWNLOADS' | 'MOBILE_SHARE';

export default function BackupRestorePage() {
  const router = useRouter();
  const { session, notify } = useApp();

  const [backups, setBackups] = useState<BackupItem[]>([]);
  const [restoreLogs, setRestoreLogs] = useState<AuditEntry[]>([]);
  const [schedule, setSchedule] = useState<{
    frequency: 'MANUAL' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
    reminderEnabled: boolean;
    destinationHint?: string | null;
  }>({ frequency: 'DAILY', reminderEnabled: true, destinationHint: 'External USB / Downloads' });
  const [backupDue, setBackupDue] = useState(false);

  // Classic "File Backup" controls (matching attached screenshot layout)
  const [verifyMethod, setVerifyMethod] = useState<'NO_CHECKING' | 'ENSURE_READABLE'>('NO_CHECKING');
  const [backupImages, setBackupImages] = useState(true);
  const [scope, setScope] = useState<'YEAR' | 'ALL_YEARS'>('YEAR');
  const [driveTarget, setDriveTarget] = useState<DriveTarget>('LOCAL_DOWNLOADS');
  const [pickedDirName, setPickedDirName] = useState<string | null>(null);
  const pickedDirHandleRef = useRef<{
    name: string;
    getFileHandle: (name: string, opts: { create: boolean }) => Promise<{
      createWritable: () => Promise<{
        write: (data: Blob) => Promise<void>;
        close: () => Promise<void>;
      }>;
    }>;
  } | null>(null);

  const [folders, setFolders] = useState<string[]>([
    '263SmartBooks\\',
    'BACK UP CURRENT FY',
    'FULL COMPANY ARCHIVE',
    'USB External Backups',
  ]);
  const [selectedFolder, setSelectedFolder] = useState<string>('263SmartBooks\\');

  // File Backup Progress screen state (Screenshot 1)
  const [progressOpen, setProgressOpen] = useState(false);
  const [overallPct, setOverallPct] = useState(0);
  const [filePct, setFilePct] = useState(0);
  const [currentActionText, setCurrentActionText] = useState('');
  const [logLines, setLogLines] = useState<string[]>([]);
  const [processDone, setProcessDone] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const abortedRef = useRef(false);

  // Hidden extra panels (Restore, Schedule, History, Storage, Import, Export)
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  const [moreSection, setMoreSection] = useState<
    'RESTORE' | 'EXPORT' | 'IMPORT' | 'HISTORY' | 'SCHEDULE' | 'STORAGE'
  >('RESTORE');
  const [exportEntity, setExportEntity] = useState<
    'PRODUCTS' | 'CUSTOMERS' | 'SUPPLIERS' | 'SALES_DOCUMENTS' | 'POS_SALES' | 'ALL'
  >('PRODUCTS');
  const [exportFormat, setExportFormat] = useState<'CSV' | 'XLSX' | 'JSON'>('XLSX');
  const [exportBusy, setExportBusy] = useState(false);
  const [importEntity, setImportEntity] = useState<'PRODUCTS' | 'CUSTOMERS' | 'SUPPLIERS'>('PRODUCTS');
  const [importRows, setImportRows] = useState<Record<string, string | number | boolean | null>[]>([]);
  const [importFileName, setImportFileName] = useState<string>('');
  const [importBusy, setImportBusy] = useState(false);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);
  const [storageState, setStorageState] = useState<StorageDashboardState | null>(null);
  const [storageBusy, setStorageBusy] = useState(false);
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [confirmAck, setConfirmAck] = useState(false);
  const [externalPreview, setExternalPreview] = useState<ExternalVerifyPreview | null>(null);
  const [externalAck, setExternalAck] = useState(false);
  const [busy, setBusy] = useState(false);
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

  const loadStorageState = useCallback(async () => {
    const res = await fetch('/api/storage', { cache: 'no-store' });
    if (!res.ok) return;
    const d = (await res.json()) as StorageDashboardState;
    setStorageState(d);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) {
        void loadBackups();
        void loadStorageState();
      }
    });
    return () => {
      active = false;
    };
  }, [loadBackups, loadStorageState]);

  const handleStorageAction = async (
    action: 'CHECK_STORAGE' | 'RUN_CLEANUP' | 'UPDATE_POLICY',
    extra?: Record<string, unknown>
  ) => {
    setStorageBusy(true);
    try {
      const res = await fetch('/api/storage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...(extra ?? {}) }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Storage operation failed', 'error');
        return;
      }
      if (action === 'RUN_CLEANUP') {
        const st = d.result?.status;
        if (st === 'COMPLETED') {
          notify(`Cleanup done • Recovered ${fmtMb(d.result.recoveredBytes)}`);
        } else if (st === 'BLOCKED_BACKUP') {
          notify(d.result?.errorMessage ?? 'Cleanup stopped: backup verification failed', 'error');
        } else {
          notify(d.result?.reason ?? 'Cleanup skipped');
        }
      } else if (action === 'UPDATE_POLICY') {
        notify('Storage policy updated.');
      } else {
        notify(`Neon storage: ${d.metrics?.usagePct?.toFixed?.(1) ?? 0}%`);
      }
      await Promise.all([loadStorageState(), loadBackups()]);
    } finally {
      setStorageBusy(false);
    }
  };

  const pickExternalDriveFolder = async () => {
    if (typeof window !== 'undefined' && 'showDirectoryPicker' in window) {
      try {
        const pickerWin = window as Window & {
          showDirectoryPicker: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<{
            name: string;
            getFileHandle: (name: string, opts: { create: boolean }) => Promise<{
              createWritable: () => Promise<{
                write: (data: Blob) => Promise<void>;
                close: () => Promise<void>;
              }>;
            }>;
          }>;
        };
        const dir = await pickerWin.showDirectoryPicker({ mode: 'readwrite' });
        pickedDirHandleRef.current = dir;
        setPickedDirName(dir.name);
        setDriveTarget('EXTERNAL_USB');
        const label = `${dir.name}\\`;
        setFolders((prev) => (prev.includes(label) ? prev : [label, ...prev]));
        setSelectedFolder(label);
        notify(`Selected backup destination folder: ${dir.name}`);
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    setDriveTarget('LOCAL_DOWNLOADS');
    notify('Using browser Downloads / File Saver for backup output.', 'info');
  };

  const handleNewFolder = () => {
    const name = window.prompt('Enter new backup folder name:', `Backup_${new Date().toISOString().slice(0, 10)}`);
    if (!name || !name.trim()) return;
    const clean = name.trim();
    setFolders((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setSelectedFolder(clean);
  };

  const deliverPortableFile = async (
    filename: string,
    portableBundle: Record<string, unknown>,
    checksumSha256: string
  ): Promise<string> => {
    const jsonText = JSON.stringify(portableBundle, null, 2);
    const blob = new Blob([jsonText], { type: 'application/json' });

    if (driveTarget === 'EXTERNAL_USB' && pickedDirHandleRef.current) {
      try {
        const fh = await pickedDirHandleRef.current.getFileHandle(filename, { create: true });
        const writable = await fh.createWritable();
        await writable.write(blob);
        await writable.close();
        return `Saved directly to external folder "${pickedDirHandleRef.current.name}\\${filename}"`;
      } catch {
        // fallback to save picker or download
      }
    }

    if (
      driveTarget === 'EXTERNAL_USB' &&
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
        return `Saved "${filename}" directly to chosen USB / Disk location`;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return 'Encrypted snapshot stored on server (external save cancelled)';
        }
      }
    }

    if (
      driveTarget === 'MOBILE_SHARE' &&
      typeof navigator !== 'undefined' &&
      'share' in navigator
    ) {
      try {
        const file = new File([blob], filename, { type: 'application/json' });
        const navShare = navigator as Navigator & {
          canShare?: (data: { files?: File[] }) => boolean;
          share: (data: { title?: string; text?: string; files?: File[] }) => Promise<void>;
        };
        if (!navShare.canShare || navShare.canShare({ files: [file] })) {
          await navShare.share({
            title: `263 Smart Books Backup (${filename})`,
            text: `Encrypted AES-256-GCM backup • SHA-256 ${checksumSha256}`,
            files: [file],
          });
          return `Shared "${filename}" to device Files / Storage`;
        }
      } catch {
        // fallback below
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return `Saved "${filename}" to Downloads (${selectedFolder})`;
  };

  const handleProcessBackup = async () => {
    abortedRef.current = false;
    setProgressOpen(true);
    setProcessDone(false);
    setSavedNotice(null);
    setOverallPct(4);
    setFilePct(12);
    setLogLines([]);
    const dbBase =
      (session?.company.databaseName || session?.company.name || '263Smartbooks')
        .replace(/[^A-Za-z0-9_-]+/g, '')
        .slice(0, 24);
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 13);
    const targetDisplay = `${selectedFolder}${selectedFolder.endsWith('\\') ? '' : '\\'}${dbBase}(${stamp}_fy${session?.company.fiscalYear ?? 2026}).sb263bak.json`;
    setCurrentActionText(`Preparing encrypted archive -> ${targetDisplay}`);
    setBusy(true);

    try {
      const createRes = await fetch('/api/security/backups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CREATE',
          scope,
          verifyMethod,
          includeImages: backupImages,
          destinationPath: selectedFolder,
          backupType: 'MANUAL',
        }),
      });
      const created = await createRes.json();
      if (!createRes.ok) {
        setProgressOpen(false);
        notify(created.error ?? 'Backup creation failed', 'error');
        return;
      }
      if (abortedRef.current) return;

      const stats = (created.moduleStats ?? []) as ModuleStat[];
      for (let i = 0; i < stats.length; i += 1) {
        if (abortedRef.current) return;
        const m = stats[i];
        setCurrentActionText(`Archiving ${m.file} to ${targetDisplay}`);
        setFilePct(35);
        await new Promise((r) => setTimeout(r, 85));
        if (abortedRef.current) return;
        setFilePct(100);
        const pct = Math.max(8, Math.min(92, Math.round(((i + 1) / Math.max(1, stats.length)) * 90)));
        setOverallPct(pct);
        setLogLines((prev) => [
          ...prev,
          `${m.file} compressed & encrypted from ${m.rawBytes} bytes to ${m.compressedBytes} bytes, (${m.savedPct}%)`,
        ]);
      }

      if (abortedRef.current) return;
      setCurrentActionText(`Exporting verified bundle (${created.backup.version}) to ${selectedFolder}`);
      const exportRes = await fetch('/api/security/backups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'EXPORT', backupId: created.backup.id }),
      });
      const exp = await exportRes.json();
      if (!exportRes.ok) {
        setProgressOpen(false);
        notify(exp.error ?? 'Export failed', 'error');
        return;
      }

      const savedDesc = await deliverPortableFile(
        exp.filename,
        exp.encryptedBundle,
        exp.checksumSha256
      );
      setOverallPct(100);
      setFilePct(100);
      setCurrentActionText(
        verifyMethod === 'ENSURE_READABLE'
          ? 'Backup complete — files verified readable (SHA-256 + AES-256-GCM).'
          : 'Backup complete — encrypted archive ready.'
      );
      setSavedNotice(savedDesc);
      setProcessDone(true);
      await loadBackups();
      notify(`Backup v${created.backup.version} completed cleanly.`);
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
      notify(`Restored ${d.restoredDatabase} from external backup.`);
      setExternalPreview(null);
      setExternalAck(false);
      await loadBackups();
    } finally {
      setBusy(false);
    }
  };

  const handleExportData = async () => {
    setExportBusy(true);
    try {
      const apiFormat = exportFormat === 'CSV' && exportEntity !== 'ALL' ? 'CSV' : 'JSON';
      const res = await fetch(
        `/api/export?entity=${exportEntity}&format=${apiFormat}`,
        { cache: 'no-store' }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        notify(err.error ?? 'Export failed', 'error');
        return;
      }

      const stamp = new Date().toISOString().slice(0, 10);
      if (apiFormat === 'CSV') {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `263smartbooks-${exportEntity.toLowerCase()}-${stamp}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        notify(`Exported ${exportEntity.toLowerCase()} CSV cleanly.`);
        return;
      }

      const data = (await res.json()) as Record<string, unknown>;
      if (exportFormat === 'JSON') {
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `263smartbooks-${exportEntity.toLowerCase()}-${stamp}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        notify(`Exported ${exportEntity.toLowerCase()} JSON cleanly.`);
        return;
      }

      // Build multi-sheet or single-sheet Excel workbook cleanly
      const wb = XLSX.utils.book_new();
      const datasetKeys: Array<[string, unknown]> = [
        ['Products', data.products],
        ['Customers', data.customers],
        ['Suppliers', data.suppliers],
        ['SalesDocs', data.salesDocuments],
        ['PosSales', data.posSales],
      ];
      let sheetsAdded = 0;
      for (const [sheetName, rows] of datasetKeys) {
        if (Array.isArray(rows)) {
          const ws = XLSX.utils.json_to_sheet(
            rows.length > 0 ? (rows as Record<string, unknown>[]) : [{ info: 'No records' }]
          );
          XLSX.utils.book_append_sheet(wb, ws, sheetName);
          sheetsAdded++;
        }
      }
      if (sheetsAdded === 0) {
        const ws = XLSX.utils.json_to_sheet([{ info: 'No data' }]);
        XLSX.utils.book_append_sheet(wb, ws, 'Export');
      }
      XLSX.writeFile(wb, `263smartbooks-${exportEntity.toLowerCase()}-${stamp}.xlsx`);
      notify(`Exported ${exportEntity.toLowerCase()} Excel workbook (.xlsx).`);
    } finally {
      setExportBusy(false);
    }
  };

  const handleImportSpreadsheetSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setImportFileName(file.name);
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(await file.text()) as unknown;
        const rows = Array.isArray(parsed)
          ? parsed
          : (parsed as Record<string, unknown>)?.[importEntity.toLowerCase()] ??
            (parsed as Record<string, unknown>)?.rows ??
            [];
        if (!Array.isArray(rows)) {
          notify('JSON file does not contain an array of records.', 'error');
          return;
        }
        setImportRows(rows as Record<string, string | number | boolean | null>[]);
        notify(`Loaded ${rows.length} row(s) from ${file.name}. Click Import to save.`);
      } else {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const firstSheet = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json<Record<string, string | number | boolean | null>>(
          firstSheet,
          { defval: '' }
        );
        setImportRows(rows);
        notify(`Parsed ${rows.length} row(s) from ${file.name}. Click Import to save.`);
      }
    } catch {
      notify('Unable to parse spreadsheet/JSON file.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleExecuteImport = async () => {
    if (importRows.length === 0) {
      notify('Upload a CSV, Excel (.xlsx), or JSON file first.', 'error');
      return;
    }
    setImportBusy(true);
    try {
      const res = await fetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: importEntity, rows: importRows }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Import failed', 'error');
        return;
      }
      notify(`Imported ${d.imported ?? importRows.length} ${importEntity.toLowerCase()} record(s) into Neon.`);
      setImportRows([]);
      setImportFileName('');
    } finally {
      setImportBusy(false);
    }
  };

  const currentDiskLabel =
    driveTarget === 'EXTERNAL_USB'
      ? pickedDirName || 'USB / External Drive'
      : driveTarget === 'MOBILE_SHARE'
        ? 'Mobile / Files'
        : 'Local Drive';

  return (
    <AppShell
      title="Backup, Import & Export Data"
      subtitle="Create & save encrypted company database backups, export spreadsheets & bulk import records"
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setShowMoreOptions(true);
              setMoreSection('EXPORT');
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
          >
            <Download className="h-3.5 w-3.5" /> Export Data
          </button>
          <button
            type="button"
            onClick={() => {
              setShowMoreOptions(true);
              setMoreSection('IMPORT');
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-xs font-bold"
          >
            <Upload className="h-3.5 w-3.5" /> Import Data
          </button>
          <button
            type="button"
            onClick={() => setShowMoreOptions((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <span>{showMoreOptions ? 'Hide More Options' : 'Restore / History / Schedule'}</span>
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${showMoreOptions ? 'rotate-180' : ''}`}
            />
          </button>
        </div>
      }
    >
      {storageState && storageState.metrics.usagePct >= 60 && (
        <div className="mb-3 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-200">
            <Database className="h-3.5 w-3.5" />
            <span>
              Neon Storage: {storageState.metrics.usagePct.toFixed(1)}% ({fmtMb(storageState.metrics.databaseBytes)} / {fmtMb(storageState.metrics.quotaBytes)})
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setShowMoreOptions(true);
              setMoreSection('STORAGE');
            }}
            className="px-2.5 py-1 rounded bg-amber-600 text-white font-bold"
          >
            Storage
          </button>
        </div>
      )}

      {backupDue && (
        <div className="mb-4 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-amber-800 dark:text-amber-200 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              Scheduled {schedule.frequency} backup is due for{' '}
              {session?.company.tradingName || session?.company.name}.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleProcessBackup()}
            className="px-3 py-1 rounded bg-amber-600 text-white font-bold shrink-0"
          >
            Process Backup Now
          </button>
        </div>
      )}

      {/* MAIN WINDOW: FILE BACKUP SETUP OR LIVE FILE BACKUP PROGRESS */}
      {!progressOpen ? (
        <div className="max-w-3xl mx-auto bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl shadow-lg overflow-hidden text-xs">
          {/* Classic Dark Title Bar */}
          <div className="px-4 py-2.5 bg-[#0f172a] text-white flex items-center justify-between">
            <span className="font-bold text-sm">File Backup</span>
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as 'YEAR' | 'ALL_YEARS')}
              aria-label="Backup Scope"
              className="px-2.5 py-1 rounded bg-slate-800 border border-slate-600 text-[11px] font-semibold text-white"
            >
              <option value="YEAR">
                Current Financial Year ({session?.company.fiscalYear ?? 2026})
              </option>
              <option value="ALL_YEARS">All Financial Years (Complete)</option>
            </select>
          </div>

          <div className="p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
              {/* Left Column: Verify Method + Images */}
              <div className="md:col-span-4 space-y-3">
                <fieldset className="border border-slate-300 dark:border-slate-700 rounded-lg p-3 space-y-2">
                  <legend className="px-1.5 font-bold text-slate-700 dark:text-slate-200">
                    Verify Method
                  </legend>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="verifyMethod"
                      checked={verifyMethod === 'NO_CHECKING'}
                      onChange={() => setVerifyMethod('NO_CHECKING')}
                    />
                    <span>No Checking</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="verifyMethod"
                      checked={verifyMethod === 'ENSURE_READABLE'}
                      onChange={() => setVerifyMethod('ENSURE_READABLE')}
                    />
                    <span>Ensure Files Readable</span>
                  </label>
                </fieldset>

                <fieldset className="border border-slate-300 dark:border-slate-700 rounded-lg p-3">
                  <legend className="px-1.5 font-bold text-slate-700 dark:text-slate-200">
                    Images
                  </legend>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={backupImages}
                      onChange={(e) => setBackupImages(e.target.checked)}
                    />
                    <ImageIcon className="h-3.5 w-3.5 text-blue-600" />
                    <span>Backup Images</span>
                  </label>
                </fieldset>
              </div>

              {/* Middle Column: Where to Backup to (Drive Dropdown + Folder Tree) */}
              <div className="md:col-span-5">
                <fieldset className="border border-slate-300 dark:border-slate-700 rounded-lg p-3 space-y-2">
                  <legend className="px-1.5 font-bold text-slate-700 dark:text-slate-200">
                    Where to Backup to
                  </legend>

                  <div className="flex items-center gap-1.5">
                    <HardDrive className="h-4 w-4 text-slate-500 shrink-0" />
                    <select
                      value={driveTarget}
                      onChange={(e) => {
                        const val = e.target.value as DriveTarget;
                        setDriveTarget(val);
                        if (val === 'EXTERNAL_USB') {
                          void pickExternalDriveFolder();
                        }
                      }}
                      aria-label="Backup Destination Drive"
                      className="flex-1 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                    >
                      <option value="LOCAL_DOWNLOADS">Local Drive (Downloads / Browser)</option>
                      <option value="EXTERNAL_USB">
                        {pickedDirName
                          ? `USB / Disk: ${pickedDirName}`
                          : 'External USB / Hard Drive...'}
                      </option>
                      <option value="MOBILE_SHARE">Phone / Tablet Files (Share)</option>
                    </select>
                  </div>

                  <div className="border border-slate-300 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-950/60 h-36 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800">
                    {folders.map((folderName) => {
                      const active = selectedFolder === folderName;
                      return (
                        <button
                          key={folderName}
                          type="button"
                          onClick={() => setSelectedFolder(folderName)}
                          className={`w-full px-2.5 py-1.5 text-left flex items-center gap-2 font-mono-num text-[11px] ${
                            active
                              ? 'bg-[#1d4ed8] text-white font-bold'
                              : 'hover:bg-slate-200/60 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <Folder
                            className={`h-3.5 w-3.5 shrink-0 ${
                              active ? 'text-amber-200' : 'text-amber-500'
                            }`}
                          />
                          <span className="truncate">{folderName}</span>
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              </div>

              {/* Right Column: Process / Cancel / New Folder */}
              <div className="md:col-span-3 flex flex-col gap-2 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleProcessBackup()}
                  className="w-full py-2 px-4 rounded-lg bg-[#1d4ed8] hover:bg-[#1e40af] text-white font-bold shadow-sm border border-blue-800 disabled:opacity-50"
                >
                  Process
                </button>
                <button
                  type="button"
                  onClick={() => router.back()}
                  className="w-full py-2 px-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleNewFolder}
                  className="w-full py-2 px-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <FolderPlus className="h-3.5 w-3.5 text-blue-600" />
                  <span>New Folder</span>
                </button>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              263 Smart Books secures every backup with AES-256-GCM encryption and SHA-256 verification so your company data can be safely stored on USB flash drives, external hard disks, or mobile storage.
            </div>
          </div>
        </div>
      ) : (
        /* FILE BACKUP PROGRESS WINDOW (Matches Screenshot 1) */
        <div className="max-w-3xl mx-auto bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl shadow-lg overflow-hidden text-xs">
          <div className="px-4 py-2.5 bg-[#0f172a] text-white flex items-center justify-between">
            <span className="font-bold text-sm">File Backup</span>
            <button
              type="button"
              onClick={() => {
                if (!processDone) {
                  abortedRef.current = true;
                  notify('Backup aborted.', 'info');
                }
                setProgressOpen(false);
              }}
              className="px-4 py-1 rounded border-2 border-blue-400 bg-slate-800 hover:bg-slate-700 text-white font-bold"
            >
              {processDone ? 'Close' : 'Abort'}
            </button>
          </div>

          <div className="p-5 space-y-4">
            {/* Animated Circular Status Indicator */}
            <div className="flex justify-center py-2">
              {processDone ? (
                <div className="h-14 w-14 rounded-full bg-emerald-100 dark:bg-emerald-950/60 border-4 border-emerald-500 flex items-center justify-center">
                  <CheckCircle2 className="h-7 w-7 text-emerald-600" />
                </div>
              ) : (
                <div className="h-14 w-14 rounded-full border-4 border-slate-200 dark:border-slate-700 border-t-emerald-500 animate-spin" />
              )}
            </div>

            <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
              {currentActionText}
            </div>

            {/* Dual Progress Bars + Current Disk */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
              <div className="sm:col-span-9 space-y-2">
                <div className="relative h-5 bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-150"
                    style={{ width: `${overallPct}%` }}
                  />
                  <span className="absolute inset-0 flex items-center justify-center font-mono-num font-bold text-[11px] text-slate-900 dark:text-white">
                    {overallPct}%
                  </span>
                </div>
                <div className="relative h-5 bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded overflow-hidden">
                  <div
                    className="h-full bg-emerald-600 transition-all duration-150"
                    style={{ width: `${filePct}%` }}
                  />
                  <span className="absolute inset-0 flex items-center justify-center font-mono-num font-bold text-[11px] text-slate-900 dark:text-white">
                    {filePct}%
                  </span>
                </div>
              </div>
              <div className="sm:col-span-3 space-y-1">
                <div className="text-[11px] font-semibold text-slate-500">Current Disk</div>
                <div className="px-2.5 py-2 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold truncate">
                  {currentDiskLabel}
                </div>
              </div>
            </div>

            {/* Backup Information Log Box */}
            <div>
              <div className="font-bold text-slate-700 dark:text-slate-200 mb-1">
                Backup Information
              </div>
              <div className="border border-slate-300 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-950 h-44 overflow-y-auto font-mono-num text-[11px]">
                {logLines.length === 0 ? (
                  <div className="p-3 text-slate-400">Initializing backup stream...</div>
                ) : (
                  logLines.map((line, idx) => {
                    const isLast = idx === logLines.length - 1;
                    return (
                      <div
                        key={`${idx}-${line}`}
                        className={`px-2.5 py-1 ${
                          isLast
                            ? 'bg-[#1d4ed8] text-white font-semibold'
                            : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {line}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {savedNotice && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 font-semibold flex flex-wrap items-center justify-between gap-2">
                <span>{savedNotice}</span>
                <button
                  type="button"
                  onClick={() => setProgressOpen(false)}
                  className="px-4 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                >
                  Done
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* HIDDEN BY DEFAULT: Secondary Restore / Schedule / Snapshot History */}
      {showMoreOptions && (
        <div className="max-w-3xl mx-auto mt-5 space-y-4 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 flex items-center justify-between">
            <label className="flex items-center gap-2 font-bold">
              <span>Backup Tool:</span>
              <select
                value={moreSection}
                onChange={(e) =>
                  setMoreSection(
                    e.target.value as
                      | 'RESTORE'
                      | 'EXPORT'
                      | 'IMPORT'
                      | 'HISTORY'
                      | 'SCHEDULE'
                      | 'STORAGE'
                  )
                }
                aria-label="Backup Tool Section"
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold"
              >
                <option value="EXPORT">Export Data (CSV / Excel / JSON)</option>
                <option value="IMPORT">Import Data (CSV / Excel / JSON)</option>
                <option value="RESTORE">Restore from External File</option>
                <option value="HISTORY">Saved Snapshots &amp; Audit Trail ({backups.length})</option>
                <option value="SCHEDULE">Automatic Backup Schedule</option>
                <option value="STORAGE">Storage &amp; Auto-Cleanup</option>
              </select>
            </label>
          </div>

          {moreSection === 'EXPORT' && (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
              <div>
                <h3 className="text-sm font-bold flex items-center gap-2 text-blue-800 dark:text-blue-300">
                  <FileSpreadsheet className="h-4 w-4" /> Export Company Data
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Download clean spreadsheets (.xlsx / .csv) or portable JSON directly from Neon PostgreSQL.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Dataset</label>
                  <select
                    value={exportEntity}
                    onChange={(e) =>
                      setExportEntity(
                        e.target.value as
                          | 'PRODUCTS'
                          | 'CUSTOMERS'
                          | 'SUPPLIERS'
                          | 'SALES_DOCUMENTS'
                          | 'POS_SALES'
                          | 'ALL'
                      )
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                  >
                    <option value="PRODUCTS">Products &amp; Inventory Prices</option>
                    <option value="CUSTOMERS">Customers &amp; Credit Limits</option>
                    <option value="SUPPLIERS">Suppliers &amp; Terms</option>
                    <option value="SALES_DOCUMENTS">Quotations, Invoices &amp; Credit Notes</option>
                    <option value="POS_SALES">263 POS &amp; Quick Sale Receipts</option>
                    <option value="ALL">All Business Data (Multi-Sheet Workbook / JSON)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">File Format</label>
                  <select
                    value={exportFormat}
                    onChange={(e) => setExportFormat(e.target.value as 'CSV' | 'XLSX' | 'JSON')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                  >
                    <option value="XLSX">Excel Workbook (.xlsx)</option>
                    <option value="CSV" disabled={exportEntity === 'ALL'}>
                      CSV Spreadsheet (.csv)
                    </option>
                    <option value="JSON">Portable JSON (.json)</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={exportBusy}
                  onClick={() => void handleExportData()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  {exportBusy ? 'Exporting...' : 'Download Export'}
                </button>
              </div>
            </div>
          )}

          {moreSection === 'IMPORT' && (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold flex items-center gap-2 text-blue-800 dark:text-blue-300">
                    <Upload className="h-4 w-4" /> Bulk Import Data
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Import or update products, customers, or suppliers from Excel (.xlsx), CSV, or JSON.
                  </p>
                </div>
                <a
                  href={`/api/import?template=${importEntity}`}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-bold"
                >
                  <Download className="h-3.5 w-3.5" /> Download {importEntity.toLowerCase()} CSV template
                </a>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block font-semibold mb-1">Import Into</label>
                  <select
                    value={importEntity}
                    onChange={(e) => {
                      setImportEntity(e.target.value as 'PRODUCTS' | 'CUSTOMERS' | 'SUPPLIERS');
                      setImportRows([]);
                      setImportFileName('');
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                  >
                    <option value="PRODUCTS">Products &amp; Inventory</option>
                    <option value="CUSTOMERS">Customers</option>
                    <option value="SUPPLIERS">Suppliers</option>
                  </select>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={importFileInputRef}
                    type="file"
                    accept=".csv,.xlsx,.xls,.json"
                    onChange={(e) => void handleImportSpreadsheetSelected(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => importFileInputRef.current?.click()}
                    className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold hover:bg-slate-100"
                  >
                    Choose CSV / Excel / JSON
                  </button>
                  <button
                    type="button"
                    disabled={importBusy || importRows.length === 0}
                    onClick={() => void handleExecuteImport()}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-50"
                  >
                    {importBusy ? 'Importing...' : `Import (${importRows.length})`}
                  </button>
                </div>
              </div>

              {importFileName && (
                <div className="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-[11px] font-semibold">
                  Ready: <strong>{importFileName}</strong> · {importRows.length} row(s) staged
                </div>
              )}
            </div>
          )}

          {moreSection === 'STORAGE' && (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-sm">
                  <Database className="h-4 w-4 text-blue-600" />
                  <span>Neon Storage</span>
                  {storageState && (
                    <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-mono-num text-[11px]">
                      {storageState.metrics.usagePct.toFixed(1)}% · {storageState.metrics.warningLevel}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={storageBusy}
                    onClick={() => void handleStorageAction('CHECK_STORAGE')}
                    className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 font-semibold inline-flex items-center gap-1"
                  >
                    <RefreshCw className="h-3 w-3" /> Check
                  </button>
                  <button
                    type="button"
                    disabled={storageBusy}
                    onClick={() => void handleStorageAction('RUN_CLEANUP', { force: true })}
                    className="px-3 py-1 rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1"
                  >
                    <Sparkles className="h-3 w-3" /> Auto-Clean
                  </button>
                </div>
              </div>

              {storageState && (
                <>
                  <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        storageState.metrics.usagePct >= 90
                          ? 'bg-rose-600'
                          : storageState.metrics.usagePct >= 75
                            ? 'bg-amber-500'
                            : 'bg-blue-600'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(2, storageState.metrics.usagePct))}%` }}
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
                    <div className="p-2 rounded border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500">Current Usage</div>
                      <div className="font-mono-num font-bold">{fmtMb(storageState.metrics.databaseBytes)}</div>
                    </div>
                    <div className="p-2 rounded border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500">Usage %</div>
                      <div className="font-mono-num font-bold">{storageState.metrics.usagePct.toFixed(1)}%</div>
                    </div>
                    <div className="p-2 rounded border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500">Previous Usage</div>
                      <div className="font-mono-num font-bold">{fmtMb(storageState.policy.previousStorageBytes)}</div>
                    </div>
                    <div className="p-2 rounded border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500">Space Recovered</div>
                      <div className="font-mono-num font-bold text-emerald-600">
                        {fmtMb(storageState.policy.lastSpaceRecoveredBytes)}
                      </div>
                    </div>
                    <div className="p-2 rounded border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500">Cleanup Status</div>
                      <div className="font-bold">{storageState.policy.lastCleanupStatus}</div>
                    </div>
                    <div className="p-2 rounded border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500">Quotes Archived</div>
                      <div className="font-mono-num font-bold">{storageState.policy.totalQuotationsArchived}</div>
                    </div>
                    <div className="p-2 rounded border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500">Temp Cleared</div>
                      <div className="font-mono-num font-bold">{storageState.policy.totalTempRecordsCleared}</div>
                    </div>
                    <div className="p-2 rounded border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500">Backup Verify</div>
                      <div className="font-bold">{storageState.policy.lastBackupVerifyStatus}</div>
                    </div>
                    <div className="p-2 rounded border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500">Last Backup</div>
                      <div className="font-mono-num font-bold">
                        {storageState.policy.lastBackupAt
                          ? new Date(storageState.policy.lastBackupAt).toLocaleDateString()
                          : '—'}
                      </div>
                    </div>
                    <div className="p-2 rounded border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500">Last Cleanup</div>
                      <div className="font-mono-num font-bold">
                        {storageState.policy.lastCleanupAt
                          ? new Date(storageState.policy.lastCleanupAt).toLocaleDateString()
                          : '—'}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {moreSection === 'RESTORE' && (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Upload className="h-4 w-4 text-amber-600" /> Restore from Backup File
              </h2>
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
                className="px-4 py-2.5 rounded-lg border-2 border-dashed border-blue-400 dark:border-blue-700 text-blue-700 dark:text-blue-300 font-bold hover:bg-blue-50/50 dark:hover:bg-blue-950/30 w-full"
              >
                Select .sb263bak.json File to Verify &amp; Restore
              </button>

              {externalPreview && (
                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 space-y-2">
                  <div className="font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4" /> Verified: {externalPreview.companyName} (FY{' '}
                    {externalPreview.fiscalYear})
                  </div>
                  <label className="flex items-center gap-2 text-rose-700 dark:text-rose-300 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={externalAck}
                      onChange={(e) => setExternalAck(e.target.checked)}
                    />
                    <span>Confirm restoring company settings, periods &amp; master records.</span>
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={!externalAck || busy}
                      onClick={() => void handleRestoreExternal()}
                      className="px-3 py-1.5 rounded bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold"
                    >
                      Confirm &amp; Restore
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
          )}

          {moreSection === 'SCHEDULE' && (
            <form
              onSubmit={handleSaveSchedule}
              className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-3"
            >
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Clock className="h-4 w-4 text-blue-600" /> Scheduled Backup Reminders
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Cadence</label>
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
                    <option value="DAILY">Daily</option>
                    <option value="WEEKLY">Weekly</option>
                    <option value="MONTHLY">Monthly</option>
                    <option value="MANUAL">Manual Only</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Destination Folder Hint</label>
                  <input
                    value={schedule.destinationHint ?? ''}
                    onChange={(e) => setSchedule({ ...schedule, destinationHint: e.target.value })}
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
                  <span>Enable automated backup reminders</span>
                </label>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-blue-600 text-white font-bold"
                >
                  Save Schedule
                </button>
              </div>
            </form>
          )}

          {moreSection === 'HISTORY' && (
            <div className="space-y-4">
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 font-bold flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" /> Backup Snapshots ({backups.length})
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
                  {backups.length === 0 ? (
                    <div className="p-4 text-center text-slate-500">No snapshots yet.</div>
                  ) : (
                    backups.map((b) => (
                      <div key={b.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold">
                            v{b.version} — {b.backupScope === 'ALL_YEARS' ? 'All Years' : `FY ${b.fiscalYear ?? 2026}`}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono-num">
                            {new Date(b.createdAt).toLocaleString()} · {(b.sizeBytes / 1024).toFixed(1)} KB
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmRestoreId(b.id);
                            setConfirmAck(false);
                          }}
                          className="px-2.5 py-1 rounded bg-amber-600 text-white font-semibold"
                        >
                          Restore
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 font-bold flex items-center gap-2">
                  <History className="h-4 w-4 text-slate-600" /> Backup &amp; Restore Activity ({restoreLogs.length})
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-48 overflow-y-auto">
                  {restoreLogs.map((log) => (
                    <div key={log.id} className="px-4 py-2 flex items-center justify-between gap-2">
                      <span>
                        <strong>{log.action}</strong> {log.reference ? `(${log.reference})` : ''} by{' '}
                        {log.userName}
                      </span>
                      <span className="text-[11px] text-slate-400 font-mono-num">
                        {new Date(log.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {confirmRestoreId && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-rose-600 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" /> Confirm Administrator Restore
            </h3>
            <p className="text-slate-600 dark:text-slate-300">
              Restoring verifies SHA-256 integrity and restores company configuration, periods, prices, and master records.
            </p>
            <label className="flex items-center gap-2 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={confirmAck}
                onChange={(e) => setConfirmAck(e.target.checked)}
              />
              <span>Yes, proceed with restore</span>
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
    </AppShell>
  );
}
