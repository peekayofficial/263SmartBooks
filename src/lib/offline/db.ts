'use client';

export type OfflineEntityType =
  | 'POS_SALE'
  | 'SALES_DOC'
  | 'RECEIPT'
  | 'CUSTOMER'
  | 'SUPPLIER'
  | 'PURCHASE_DOC'
  | 'INVENTORY_OP'
  | 'PRODUCT';

export type OfflineQueueStatus = 'PENDING' | 'FAILED' | 'CONFLICT' | 'SYNCED';

export interface OfflineQueueItem {
  clientTxId: string;
  companyId: string;
  localTempId?: string | null;
  entityType: OfflineEntityType;
  action: string;
  payload: Record<string, unknown>;
  summary: string;
  provisionalNumber?: string | null;
  status: OfflineQueueStatus;
  errorMessage?: string | null;
  attempts: number;
  clientCreatedAt: string;
  serverEntityId?: string | null;
  serverDocNumber?: string | null;
  syncedAt?: string | null;
}

export interface OfflineUserRecord {
  id: string; // `${companyId}:${userId}`
  companyId: string;
  userId: string;
  username: string;
  email?: string | null;
  salt: string;
  passwordDigest: string;
  sessionJson: Record<string, unknown>;
  updatedAt: string;
}

export interface OfflineSnapshotRecord {
  companyId: string;
  syncedAt: string;
  data: Record<string, unknown>;
}

interface DeviceMetaRecord {
  key: string;
  value: unknown;
}

export interface OfflineNumberReservation {
  id: string;
  companyId: string;
  deviceId: string;
  docType: string;
  prefix: string;
  padding: number;
  startNumber: number;
  endNumber: number;
  nextNumber: number;
  status: 'ACTIVE' | 'EXHAUSTED';
  updatedAt: string;
}

const DB_NAME = 'sb263_offline_db';
const DB_VERSION = 2;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('snapshots')) {
        db.createObjectStore('snapshots', { keyPath: 'companyId' });
      }
      if (!db.objectStoreNames.contains('syncQueue')) {
        const queueStore = db.createObjectStore('syncQueue', { keyPath: 'clientTxId' });
        queueStore.createIndex('byCompany', 'companyId', { unique: false });
        queueStore.createIndex('byCompanyStatus', ['companyId', 'status'], { unique: false });
      }
      if (!db.objectStoreNames.contains('offlineUsers')) {
        const usersStore = db.createObjectStore('offlineUsers', { keyPath: 'id' });
        usersStore.createIndex('byCompany', 'companyId', { unique: false });
      }
      if (!db.objectStoreNames.contains('deviceMeta')) {
        db.createObjectStore('deviceMeta', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('numberReservations')) {
        const resStore = db.createObjectStore('numberReservations', { keyPath: 'id' });
        resStore.createIndex('byCompanyDocType', ['companyId', 'docType'], { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore<T>(
  storeName: 'snapshots' | 'syncQueue' | 'offlineUsers' | 'deviceMeta' | 'numberReservations',
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = fn(store);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
    tx.onerror = () => db.close();
  });
}

export async function idbGetSnapshot(companyId: string): Promise<OfflineSnapshotRecord | null> {
  return withStore<OfflineSnapshotRecord>('snapshots', 'readonly', (s) => s.get(companyId));
}

export async function idbPutSnapshot(record: OfflineSnapshotRecord): Promise<void> {
  await withStore('snapshots', 'readwrite', (s) => s.put(record));
}

export async function idbGetAllSnapshots(): Promise<OfflineSnapshotRecord[]> {
  const res = await withStore<OfflineSnapshotRecord[]>('snapshots', 'readonly', (s) => s.getAll());
  return res ?? [];
}

export async function idbPutQueueItem(item: OfflineQueueItem): Promise<void> {
  await withStore('syncQueue', 'readwrite', (s) => s.put(item));
}

export async function idbDeleteQueueItem(clientTxId: string): Promise<void> {
  await withStore('syncQueue', 'readwrite', (s) => s.delete(clientTxId));
}

export async function idbListQueueItems(companyId?: string): Promise<OfflineQueueItem[]> {
  const all = (await withStore<OfflineQueueItem[]>('syncQueue', 'readonly', (s) => s.getAll())) ?? [];
  const filtered = companyId ? all.filter((i) => i.companyId === companyId) : all;
  return filtered.sort((a, b) => a.clientCreatedAt.localeCompare(b.clientCreatedAt));
}

export async function idbPutOfflineUser(record: OfflineUserRecord): Promise<void> {
  await withStore('offlineUsers', 'readwrite', (s) => s.put(record));
}

export async function idbDeleteOfflineUser(id: string): Promise<void> {
  await withStore('offlineUsers', 'readwrite', (s) => s.delete(id));
}

export async function idbListOfflineUsers(): Promise<OfflineUserRecord[]> {
  return (await withStore<OfflineUserRecord[]>('offlineUsers', 'readonly', (s) => s.getAll())) ?? [];
}

export async function idbGetMeta<T = unknown>(key: string): Promise<T | null> {
  const rec = await withStore<DeviceMetaRecord>('deviceMeta', 'readonly', (s) => s.get(key));
  return rec ? (rec.value as T) : null;
}

export async function idbSetMeta(key: string, value: unknown): Promise<void> {
  await withStore('deviceMeta', 'readwrite', (s) => s.put({ key, value }));
}

export async function idbListNumberReservations(
  companyId?: string
): Promise<OfflineNumberReservation[]> {
  const all =
    (await withStore<OfflineNumberReservation[]>('numberReservations', 'readonly', (s) => s.getAll())) ??
    [];
  const filtered = companyId ? all.filter((r) => r.companyId === companyId) : all;
  return filtered.sort((a, b) => a.startNumber - b.startNumber);
}

export async function idbPutNumberReservation(
  rec: OfflineNumberReservation
): Promise<void> {
  await withStore('numberReservations', 'readwrite', (s) => s.put(rec));
}

export async function idbMergeNumberReservations(
  companyId: string,
  serverBlocks: OfflineNumberReservation[]
): Promise<void> {
  const existing = await idbListNumberReservations(companyId);
  const existingById = new Map(existing.map((e) => [e.id, e]));
  for (const b of serverBlocks) {
    const local = existingById.get(b.id);
    const mergedNext = local ? Math.max(local.nextNumber, b.nextNumber) : b.nextNumber;
    const status: 'ACTIVE' | 'EXHAUSTED' = mergedNext > b.endNumber ? 'EXHAUSTED' : 'ACTIVE';
    await idbPutNumberReservation({
      ...b,
      nextNumber: mergedNext,
      status,
      updatedAt: new Date().toISOString(),
    });
  }
}

export async function idbGetStorageSummary(companyId?: string): Promise<{
  snapshotsCount: number;
  offlineUsersCount: number;
  pendingCount: number;
  conflictCount: number;
  failedCount: number;
  syncedLocalCount: number;
  lastSyncedAt: string | null;
}> {
  const [snapshots, users, queue] = await Promise.all([
    idbGetAllSnapshots(),
    idbListOfflineUsers(),
    idbListQueueItems(companyId),
  ]);
  const activeSnap = companyId
    ? snapshots.find((s) => s.companyId === companyId) ?? null
    : snapshots[0] ?? null;

  return {
    snapshotsCount: snapshots.length,
    offlineUsersCount: users.length,
    pendingCount: queue.filter((q) => q.status === 'PENDING').length,
    conflictCount: queue.filter((q) => q.status === 'CONFLICT').length,
    failedCount: queue.filter((q) => q.status === 'FAILED').length,
    syncedLocalCount: queue.filter((q) => q.status === 'SYNCED').length,
    lastSyncedAt: activeSnap?.syncedAt ?? null,
  };
}
