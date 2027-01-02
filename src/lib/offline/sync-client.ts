'use client';

import {
  idbDeleteOfflineUser,
  idbGetMeta,
  idbGetSnapshot,
  idbListNumberReservations,
  idbListOfflineUsers,
  idbListQueueItems,
  idbMergeNumberReservations,
  idbPutNumberReservation,
  idbPutOfflineUser,
  idbPutQueueItem,
  idbPutSnapshot,
  idbSetMeta,
  OfflineEntityType,
  OfflineNumberReservation,
  OfflineQueueItem,
  OfflineUserRecord,
} from './db';

export class OfflineNumberExhaustedError extends Error {
  docType: string;
  constructor(message: string, docType: string) {
    super(message);
    this.name = 'OfflineNumberExhaustedError';
    this.docType = docType;
  }
}

export type DevicePlatformType = 'WINDOWS' | 'MACOS' | 'IOS' | 'ANDROID' | 'WEB';

export interface DeviceIdentity {
  deviceUid: string;
  deviceName: string;
  platform: DevicePlatformType;
}

const syncListeners = new Set<() => void>();

export function subscribeSyncUpdates(fn: () => void): () => void {
  syncListeners.add(fn);
  return () => {
    syncListeners.delete(fn);
  };
}

export function notifySyncListeners() {
  for (const fn of syncListeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

export function detectDevicePlatform(): DevicePlatformType {
  if (typeof navigator === 'undefined') return 'WEB';
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'IOS';
  if (/Android/i.test(ua)) return 'ANDROID';
  if (/Windows/i.test(ua)) return 'WINDOWS';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'MACOS';
  return 'WEB';
}

export function defaultDeviceNameForPlatform(platform: DevicePlatformType): string {
  switch (platform) {
    case 'WINDOWS':
      return 'Windows Workstation';
    case 'MACOS':
      return 'Mac Computer';
    case 'IOS':
      return 'iPhone / iPad';
    case 'ANDROID':
      return 'Android Device';
    default:
      return 'Web Terminal';
  }
}

export function getOrCreateDeviceIdentitySync(): DeviceIdentity {
  const platform = detectDevicePlatform();
  if (typeof window === 'undefined') {
    return {
      deviceUid: 'server-ssr',
      deviceName: 'Server',
      platform: 'WEB',
    };
  }
  let deviceUid = localStorage.getItem('sb263_device_uid') || '';
  if (!deviceUid) {
    deviceUid =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? `dev-${crypto.randomUUID()}`
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem('sb263_device_uid', deviceUid);
  }
  let deviceName = localStorage.getItem('sb263_device_name') || '';
  if (!deviceName) {
    deviceName = `${defaultDeviceNameForPlatform(platform)} (${deviceUid.slice(-4).toUpperCase()})`;
    localStorage.setItem('sb263_device_name', deviceName);
  }
  void idbSetMeta('deviceIdentity', { deviceUid, deviceName, platform });
  return { deviceUid, deviceName, platform };
}

export function setDeviceLocalName(name: string) {
  if (typeof window === 'undefined') return;
  localStorage.setItem('sb263_device_name', name.trim());
  const id = getOrCreateDeviceIdentitySync();
  void idbSetMeta('deviceIdentity', { ...id, deviceName: name.trim() });
}

export function generateClientTxId(prefix = 'tx'): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function sha256Text(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const enc = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', enc);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash << 5) - hash + input.charCodeAt(i);
    hash |= 0;
  }
  return `fallback-${Math.abs(hash).toString(16)}`;
}

export async function saveOfflineUserCredentials(params: {
  companyId: string;
  userId: string;
  username: string;
  email?: string | null;
  password: string;
  sessionJson: Record<string, unknown>;
}): Promise<void> {
  const salt = `${params.companyId}:${params.userId}`;
  const passwordDigest = await sha256Text(`${salt}::${params.password}`);
  const record: OfflineUserRecord = {
    id: `${params.companyId}:${params.userId}`,
    companyId: params.companyId,
    userId: params.userId,
    username: params.username.toLowerCase(),
    email: params.email?.toLowerCase() ?? null,
    salt,
    passwordDigest,
    sessionJson: params.sessionJson,
    updatedAt: new Date().toISOString(),
  };
  await idbPutOfflineUser(record);
  await idbSetMeta('lastOfflineSession', {
    companyId: params.companyId,
    userId: params.userId,
    sessionJson: params.sessionJson,
  });
}

export async function cacheLastActiveSession(sessionJson: Record<string, unknown>): Promise<void> {
  const user = sessionJson.user as { id?: string } | undefined;
  const company = sessionJson.company as { id?: string } | undefined;
  if (!user?.id || !company?.id) return;
  await idbSetMeta('lastOfflineSession', {
    companyId: company.id,
    userId: user.id,
    sessionJson,
    cachedAt: new Date().toISOString(),
  });
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem('sb263_last_company_id', company.id);
    } catch {
      // ignore storage errors
    }
  }
}

export async function getCachedLastSession(): Promise<Record<string, unknown> | null> {
  const meta = await idbGetMeta<{ sessionJson?: Record<string, unknown> }>('lastOfflineSession');
  return meta?.sessionJson ?? null;
}

export async function listOfflineUsersForLogin(): Promise<OfflineUserRecord[]> {
  return idbListOfflineUsers();
}

export async function verifyOfflineLogin(params: {
  password: string;
  companyId?: string;
  username?: string;
}): Promise<OfflineUserRecord | null> {
  const users = await idbListOfflineUsers();
  const candidates = users.filter((u) => {
    if (params.companyId && u.companyId !== params.companyId) return false;
    if (
      params.username &&
      u.username !== params.username.toLowerCase().trim() &&
      u.email !== params.username.toLowerCase().trim()
    ) {
      return false;
    }
    return true;
  });

  for (const cand of candidates) {
    const digest = await sha256Text(`${cand.salt}::${params.password}`);
    if (digest === cand.passwordDigest) {
      await cacheLastActiveSession(cand.sessionJson);
      return cand;
    }
  }
  return null;
}

export async function pullOfflineSnapshot(companyId?: string): Promise<Record<string, unknown> | null> {
  const device = getOrCreateDeviceIdentitySync();
  const targetCompanyId =
    companyId ||
    (typeof window !== 'undefined' ? localStorage.getItem('sb263_last_company_id') || '' : '');

  if (typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const res = await fetch(`/api/sync?deviceUid=${encodeURIComponent(device.deviceUid)}`, {
        headers: { 'x-sb263-device-uid': device.deviceUid },
        cache: 'no-store',
      });
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        const cid = (data.company as { id?: string } | undefined)?.id ?? targetCompanyId;
        if (cid) {
          await idbPutSnapshot({
            companyId: cid,
            syncedAt: String(data.syncedAt || new Date().toISOString()),
            data,
          });
          if (Array.isArray(data.numberReservations)) {
            await idbMergeNumberReservations(
              cid,
              data.numberReservations as OfflineNumberReservation[]
            );
          }
          // Synchronise security invalidations: remove locally cached offline credentials for
          // users who are deactivated, suspended, login-disabled, or forced to change password.
          if (Array.isArray(data.revokedOfflineUserIds) && data.revokedOfflineUserIds.length > 0) {
            const revokedSet = new Set(data.revokedOfflineUserIds as string[]);
            const cachedUsers = await idbListOfflineUsers();
            for (const cu of cachedUsers) {
              if (cu.companyId === cid && revokedSet.has(cu.userId)) {
                await idbDeleteOfflineUser(cu.id);
              }
            }
          }
          notifySyncListeners();
        }
        return data;
      }
    } catch {
      // fall through to offline snapshot
    }
  }

  if (targetCompanyId) {
    const snap = await idbGetSnapshot(targetCompanyId);
    if (snap) return snap.data;
  }
  return null;
}

export function deriveOfflineCompanyPrefix(companyName?: string | null): string {
  const words = (companyName || '')
    .trim()
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w.length > 0 && /[A-Za-z]/.test(w));
  if (words.length >= 2) {
    return `${words[0].replace(/[^A-Za-z]/g, '')[0] || 'S'}${words[1].replace(/[^A-Za-z]/g, '')[0] || 'B'}`.toUpperCase();
  }
  const letters = (companyName || '').replace(/[^A-Za-z]/g, '').toUpperCase();
  if (letters.length >= 2) return letters.slice(0, 2);
  if (letters.length === 1) return `${letters}B`;
  return 'SB';
}

export async function reserveOfflineNumberBlocks(
  companyId: string,
  docTypes: string[] = ['QUOTATION', 'TAX_INVOICE', 'CREDIT_NOTE', 'SALES_RETURN', 'SALES_ORDER', 'DELIVERY_NOTE'],
  blockSize = 20
): Promise<OfflineNumberReservation[]> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Internet connection is required to reserve new offline document number blocks.');
  }
  const device = getOrCreateDeviceIdentitySync();
  const res = await fetch('/api/sync', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-sb263-device-uid': device.deviceUid,
    },
    body: JSON.stringify({
      action: 'RESERVE_NUMBER_BLOCK',
      deviceUid: device.deviceUid,
      deviceName: device.deviceName,
      platform: device.platform,
      docTypes,
      blockSize,
    }),
  });
  const data = (await res.json()) as {
    reservations?: OfflineNumberReservation[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to reserve offline number blocks.');
  }
  const blocks = data.reservations ?? [];
  await idbMergeNumberReservations(companyId, blocks);
  notifySyncListeners();
  return idbListNumberReservations(companyId);
}

export async function getOfflineReservationSummary(companyId: string) {
  const blocks = await idbListNumberReservations(companyId);
  const remainingByType: Record<string, number> = {};
  for (const b of blocks) {
    const rem = b.status === 'ACTIVE' ? Math.max(0, b.endNumber - b.nextNumber + 1) : 0;
    remainingByType[b.docType] = (remainingByType[b.docType] ?? 0) + rem;
  }
  return { blocks, remainingByType };
}

/**
 * Shared sequential offline allocator across BOTH 263 POS and 263 Accounts.
 * Consumes strictly from non-overlapping server-reserved device blocks stored in IndexedDB.
 * Throws OfflineNumberExhaustedError if no reserved capacity remains instead of inventing numbers.
 */
export async function allocateSharedOfflineDocNumber(params: {
  companyId: string;
  companyName?: string | null;
  docType: 'QUOTATION' | 'TAX_INVOICE' | 'CREDIT_NOTE' | 'SALES_RETURN' | 'SALES_ORDER' | 'DELIVERY_NOTE';
  peekServerNumber?: string | null;
}): Promise<string> {
  if (typeof indexedDB !== 'undefined') {
    const reservations = await idbListNumberReservations(params.companyId);
    const activeBlock = reservations.find(
      (r) => r.docType === params.docType && r.status === 'ACTIVE' && r.nextNumber <= r.endNumber
    );
    if (!activeBlock) {
      throw new OfflineNumberExhaustedError(
        `Offline ${params.docType.replace('_', ' ')} number block is exhausted (or not yet reserved for this device). Connect to the internet and press Sync Now to reserve a new number range—unreserved numbers will not be invented.`,
        params.docType
      );
    }

    const allocatedNum = activeBlock.nextNumber;
    const nextCursor = allocatedNum + 1;
    await idbPutNumberReservation({
      ...activeBlock,
      nextNumber: nextCursor,
      status: nextCursor > activeBlock.endNumber ? 'EXHAUSTED' : 'ACTIVE',
      updatedAt: new Date().toISOString(),
    });
    return `${activeBlock.prefix}${String(allocatedNum).padStart(activeBlock.padding || 5, '0')}`;
  }

  const two = deriveOfflineCompanyPrefix(params.companyName);
  const letter =
    params.docType === 'QUOTATION'
      ? 'Q'
      : params.docType === 'CREDIT_NOTE'
        ? 'C'
        : params.docType === 'SALES_RETURN'
          ? 'R'
          : params.docType === 'SALES_ORDER'
            ? 'S'
            : params.docType === 'DELIVERY_NOTE'
              ? 'D'
              : 'I';
  const defaultPrefix =
    params.docType === 'SALES_ORDER'
      ? 'SO'
      : params.docType === 'DELIVERY_NOTE'
        ? 'DN'
        : `${two}${letter}`;
  let prefix = defaultPrefix;
  let serverNextNum = 1;
  if (params.peekServerNumber) {
    const m = /^([A-Za-z-]+?)(\d+)$/.exec(params.peekServerNumber.trim());
    if (m) {
      prefix = m[1];
      serverNextNum = Math.max(1, Number(m[2]) || 1);
    }
  }
  return `${prefix}${String(serverNextNum).padStart(5, '0')}`;
}

export async function getOfflineSnapshotData(companyId: string): Promise<Record<string, unknown> | null> {
  const snap = await idbGetSnapshot(companyId);
  return snap?.data ?? null;
}

async function applyOptimisticSnapshotMutation(
  companyId: string,
  item: OfflineQueueItem
): Promise<void> {
  const snap = await idbGetSnapshot(companyId);
  if (!snap) return;
  const data = { ...snap.data };
  const payload = item.payload;

  if (item.entityType === 'CUSTOMER') {
    const list = Array.isArray(data.customers) ? [...(data.customers as Record<string, unknown>[])] : [];
    list.unshift({
      id: item.localTempId ?? item.clientTxId,
      code: String(payload.code ?? '').toUpperCase(),
      name: String(payload.name ?? ''),
      email: payload.email ?? null,
      phone: payload.phone ?? null,
      billingAddress: payload.billingAddress ?? null,
      taxNumber: payload.taxNumber ?? null,
      vatNumber: payload.vatNumber ?? null,
      creditLimit: Number(payload.creditLimit ?? 0),
      currentBalance: 0,
      offlinePending: true,
    });
    data.customers = list;
  } else if (item.entityType === 'SUPPLIER') {
    const list = Array.isArray(data.suppliers) ? [...(data.suppliers as Record<string, unknown>[])] : [];
    list.unshift({
      id: item.localTempId ?? item.clientTxId,
      code: String(payload.code ?? '').toUpperCase(),
      name: String(payload.name ?? ''),
      email: payload.email ?? null,
      phone: payload.phone ?? null,
      address: payload.address ?? null,
      currentBalance: 0,
      offlinePending: true,
    });
    data.suppliers = list;
  } else if (item.entityType === 'PRODUCT') {
    const list = Array.isArray(data.products) ? [...(data.products as Record<string, unknown>[])] : [];
    const qty = Number(payload.openingQty ?? 0);
    list.unshift({
      id: item.localTempId ?? item.clientTxId,
      code: String(payload.code ?? '').toUpperCase(),
      barcode: payload.barcode ?? null,
      name: String(payload.name ?? ''),
      unit: String(payload.unit ?? 'Each'),
      buyingPrice: Number(payload.buyingPrice ?? 0),
      sellingPrice: Number(payload.sellingPrice ?? 0),
      wholesalePrice: Number(payload.wholesalePrice ?? payload.sellingPrice ?? 0),
      retailPrice: Number(payload.retailPrice ?? payload.sellingPrice ?? 0),
      minStockLevel: Number(payload.minStockLevel ?? 5),
      totalOnHand: qty,
      totalAvailable: qty,
      totalValuation: qty * Number(payload.buyingPrice ?? 0),
      stockLevels: [],
      offlinePending: true,
    });
    data.products = list;
  } else if (item.entityType === 'SALES_DOC' || item.entityType === 'POS_SALE') {
    const lines = Array.isArray(payload.lines) ? (payload.lines as Record<string, unknown>[]) : [];
    const isCreditNote = payload.docType === 'CREDIT_NOTE';
    const isQuoteOrOrder =
      payload.docType === 'QUOTATION' || payload.docType === 'PROFORMA' || payload.docType === 'SALES_ORDER';

    // Compute approximate total and deduct local stock if posting an invoice or POS sale
    let approxTotal = 0;
    const products = Array.isArray(data.products) ? [...(data.products as Record<string, unknown>[])] : [];
    for (const l of lines) {
      const q = Number(l.qty ?? 1);
      const price = Number(l.unitPriceForeign ?? 0);
      const disc = Number(l.discountPct ?? 0);
      approxTotal += q * price * (1 - disc / 100);
      if (!isQuoteOrOrder && l.productId) {
        const idx = products.findIndex((p) => p.id === l.productId);
        if (idx >= 0 && !products[idx].isService) {
          const curOnHand = Number(products[idx].totalOnHand ?? 0);
          const nextOnHand = isCreditNote ? curOnHand + q : Math.max(0, curOnHand - q);
          products[idx] = {
            ...products[idx],
            totalOnHand: nextOnHand,
            totalAvailable: nextOnHand,
          };
        }
      }
    }
    data.products = products;

    if (item.entityType === 'SALES_DOC') {
      const docs = Array.isArray(data.salesDocuments)
        ? [...(data.salesDocuments as Record<string, unknown>[])]
        : [];
      docs.unshift({
        id: item.localTempId ?? item.clientTxId,
        docNumber: item.provisionalNumber ?? `OFFLINE-${item.clientTxId.slice(-6).toUpperCase()}`,
        docType: payload.docType ?? 'TAX_INVOICE',
        status: payload.postImmediately === false ? 'DRAFT' : 'POSTED',
        docDate: payload.docDate ?? item.clientCreatedAt,
        currencyCode: payload.currencyCode ?? 'USD',
        totalForeign: approxTotal,
        balanceForeign: payload.docType === 'TAX_INVOICE' ? approxTotal : 0,
        customerId: payload.customerId,
        customer: (Array.isArray(data.customers)
          ? (data.customers as Record<string, unknown>[]).find((c) => c.id === payload.customerId)
          : null) ?? { id: payload.customerId, name: 'Offline Customer', code: 'OFFLINE' },
        lines,
        offlinePending: true,
      });
      data.salesDocuments = docs;
    } else {
      const posList = Array.isArray(data.posSales) ? [...(data.posSales as Record<string, unknown>[])] : [];
      posList.unshift({
        id: item.localTempId ?? item.clientTxId,
        receiptNumber: item.provisionalNumber ?? `POS-OFFLINE-${item.clientTxId.slice(-5).toUpperCase()}`,
        saleDate: item.clientCreatedAt,
        currencyCode: payload.currencyCode ?? 'USD',
        totalForeign: approxTotal,
        customerId: payload.customerId ?? null,
        lines,
        payments: payload.payments ?? [],
        offlinePending: true,
      });
      data.posSales = posList;
    }
  } else if (item.entityType === 'RECEIPT') {
    const payments = Array.isArray(data.customerPayments)
      ? [...(data.customerPayments as Record<string, unknown>[])]
      : [];
    payments.unshift({
      id: item.localTempId ?? item.clientTxId,
      receiptNumber: item.provisionalNumber ?? `RCT-OFF-${item.clientTxId.slice(-5).toUpperCase()}`,
      paymentDate: payload.paymentDate ?? item.clientCreatedAt,
      customerId: payload.customerId,
      paymentMethod: payload.paymentMethod ?? 'CASH',
      currencyCode: payload.currencyCode ?? 'USD',
      amountForeign: Number(payload.amountForeign ?? 0),
      offlinePending: true,
    });
    data.customerPayments = payments;
  } else if (item.entityType === 'PURCHASE_DOC') {
    const purchases = Array.isArray(data.purchaseDocuments)
      ? [...(data.purchaseDocuments as Record<string, unknown>[])]
      : [];
    purchases.unshift({
      id: item.localTempId ?? item.clientTxId,
      docNumber: item.provisionalNumber ?? `PO-OFF-${item.clientTxId.slice(-5).toUpperCase()}`,
      docType: payload.docType ?? 'SUPPLIER_INVOICE',
      docDate: payload.docDate ?? item.clientCreatedAt,
      currencyCode: payload.currencyCode ?? 'USD',
      supplierId: payload.supplierId,
      lines: payload.lines ?? [],
      offlinePending: true,
    });
    data.purchaseDocuments = purchases;
  }

  await idbPutSnapshot({ ...snap, data });
}

export function isLikelyNetworkOfflineError(err: unknown, res?: Response): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (res && res.status === 503) return true;
  if (err instanceof TypeError) return true;
  if (err instanceof Error && /failed to fetch|network|offline|load failed/i.test(err.message)) {
    return true;
  }
  return false;
}

export async function queueOfflineTransaction(params: {
  companyId: string;
  entityType: OfflineEntityType;
  action?: string;
  payload: Record<string, unknown>;
  summary: string;
  provisionalNumber?: string | null;
  localTempId?: string | null;
  clientTxId?: string;
}): Promise<OfflineQueueItem> {
  const clientTxId = params.clientTxId || generateClientTxId(params.entityType.toLowerCase());
  const localTempId =
    params.localTempId ??
    (params.entityType === 'CUSTOMER' ||
    params.entityType === 'SUPPLIER' ||
    params.entityType === 'PRODUCT'
      ? `local-${params.entityType.toLowerCase()}-${clientTxId.slice(-8)}`
      : null);

  const item: OfflineQueueItem = {
    clientTxId,
    companyId: params.companyId,
    localTempId,
    entityType: params.entityType,
    action: params.action || 'CREATE',
    payload: { ...params.payload, clientTxId },
    summary: params.summary,
    provisionalNumber: params.provisionalNumber ?? `OFF-${clientTxId.slice(-6).toUpperCase()}`,
    status: 'PENDING',
    errorMessage: null,
    attempts: 0,
    clientCreatedAt: new Date().toISOString(),
  };

  await idbPutQueueItem(item);
  await applyOptimisticSnapshotMutation(params.companyId, item);
  notifySyncListeners();

  // Attempt Background Sync API where supported (Chromium / Android)
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.ready
      .then((reg) => {
        const syncMgr = (reg as ServiceWorkerRegistration & { sync?: { register: (tag: string) => Promise<void> } }).sync;
        if (syncMgr) {
          return syncMgr.register('sb263-sync-queue');
        }
        return undefined;
      })
      .catch(() => {
        // Safe fallback on iOS Safari where Background Sync API is unavailable
      });
  }

  return item;
}

export async function offlineSubmit<TResponse = Record<string, unknown>>(params: {
  companyId: string;
  entityType: OfflineEntityType;
  action?: string;
  summary: string;
  provisionalNumber?: string | null;
  payload: Record<string, unknown>;
  onlineEndpoint: string;
  onlineMethod?: 'POST' | 'PATCH';
}): Promise<
  | { mode: 'ONLINE'; data: TResponse; clientTxId: string }
  | { mode: 'OFFLINE_QUEUED'; queueItem: OfflineQueueItem }
> {
  const clientTxId =
    (typeof params.payload.clientTxId === 'string' && params.payload.clientTxId) ||
    generateClientTxId(params.entityType.toLowerCase());
  const device = getOrCreateDeviceIdentitySync();

  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      const res = await fetch(params.onlineEndpoint, {
        method: params.onlineMethod ?? 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sb263-device-uid': device.deviceUid,
        },
        body: JSON.stringify({ ...params.payload, clientTxId }),
      });

      if (res.status === 503) {
        const clone = await res.clone().json().catch(() => ({}));
        if ((clone as { offline?: boolean }).offline) {
          const queueItem = await queueOfflineTransaction({
            companyId: params.companyId,
            entityType: params.entityType,
            action: params.action,
            payload: params.payload,
            summary: params.summary,
            provisionalNumber: params.provisionalNumber,
            clientTxId,
          });
          return { mode: 'OFFLINE_QUEUED', queueItem };
        }
      }

      const json = (await res.json()) as TResponse & { error?: string };
      if (!res.ok) {
        throw new Error(json.error || `Request failed (${res.status})`);
      }
      return { mode: 'ONLINE', data: json, clientTxId };
    } catch (err) {
      if (!isLikelyNetworkOfflineError(err)) {
        throw err;
      }
    }
  }

  const queueItem = await queueOfflineTransaction({
    companyId: params.companyId,
    entityType: params.entityType,
    action: params.action,
    payload: params.payload,
    summary: params.summary,
    provisionalNumber: params.provisionalNumber,
    clientTxId,
  });
  return { mode: 'OFFLINE_QUEUED', queueItem };
}

let flushInFlight: Promise<{
  synced: number;
  conflicts: number;
  failed: number;
}> | null = null;

export async function flushSyncQueue(companyId: string): Promise<{
  synced: number;
  conflicts: number;
  failed: number;
}> {
  if (flushInFlight) return flushInFlight;
  flushInFlight = (async () => {
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return { synced: 0, conflicts: 0, failed: 0 };
      }

      const items = (await idbListQueueItems(companyId)).filter(
        (q) => q.status === 'PENDING' || q.status === 'FAILED'
      );
      if (items.length === 0) {
        return { synced: 0, conflicts: 0, failed: 0 };
      }

      const device = getOrCreateDeviceIdentitySync();
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sb263-device-uid': device.deviceUid,
        },
        body: JSON.stringify({
          action: 'SYNC_BATCH',
          deviceUid: device.deviceUid,
          deviceName: device.deviceName,
          platform: device.platform,
          records: items.map((i) => ({
            clientTxId: i.clientTxId,
            localTempId: i.localTempId,
            entityType: i.entityType,
            action: i.action,
            provisionalNumber: i.provisionalNumber ?? null,
            payload: i.payload,
            clientCreatedAt: i.clientCreatedAt,
          })),
        }),
      });

      if (!res.ok) {
        return { synced: 0, conflicts: 0, failed: items.length };
      }

      const body = (await res.json()) as {
        results?: {
          clientTxId: string;
          status: 'SYNCED' | 'DUPLICATE_SKIPPED' | 'CONFLICT' | 'FAILED';
          serverEntityId?: string | null;
          serverDocNumber?: string | null;
          message?: string;
        }[];
        summary?: { syncedCount: number; duplicateCount: number; conflictCount: number; failedCount: number };
      };

      let synced = 0;
      let conflicts = 0;
      let failed = 0;

      for (const r of body.results ?? []) {
        const orig = items.find((i) => i.clientTxId === r.clientTxId);
        if (!orig) continue;

        if (r.status === 'SYNCED' || r.status === 'DUPLICATE_SKIPPED') {
          synced += 1;
          await idbPutQueueItem({
            ...orig,
            status: 'SYNCED',
            serverEntityId: r.serverEntityId ?? null,
            serverDocNumber: r.serverDocNumber ?? orig.provisionalNumber ?? null,
            errorMessage: null,
            attempts: orig.attempts + 1,
            syncedAt: new Date().toISOString(),
          });
        } else if (r.status === 'CONFLICT') {
          conflicts += 1;
          await idbPutQueueItem({
            ...orig,
            status: 'CONFLICT',
            errorMessage: r.message ?? 'Synchronisation conflict',
            attempts: orig.attempts + 1,
          });
        } else {
          failed += 1;
          await idbPutQueueItem({
            ...orig,
            status: 'FAILED',
            errorMessage: r.message ?? 'Synchronisation failed',
            attempts: orig.attempts + 1,
          });
        }
      }

      await pullOfflineSnapshot(companyId);
      notifySyncListeners();
      return { synced, conflicts, failed };
    } finally {
      flushInFlight = null;
    }
  })();

  return flushInFlight;
}
