/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const DB_STORAGE_KEY = 'KTU_RESULT_DB_V3';
export const STORAGE_MODE_KEY = 'KTU_RESULT_STORAGE_MODE';
const IDB_NAME = 'KTU_RESULT_ANALYTICS_IDB';
const IDB_VERSION = 2;
const IDB_STORE = 'snapshots';
const IDB_BACKUP_STORE = 'backups';
const IDB_KEY = 'main_db_v3';

export const LOCAL_STORAGE_QUOTA_BYTES = 5 * 1024 * 1024;
export const LOCAL_STORAGE_MIGRATE_THRESHOLD_BYTES = Math.floor(LOCAL_STORAGE_QUOTA_BYTES * 0.7);

export type StorageBackendMode = 'localStorage' | 'indexedDB' | 'backend';

export interface StorageStats {
  backend: StorageBackendMode;
  dbBytes: number;
  totalLocalStorageBytes: number;
  quotaBytes: number;
  usedFormatted: string;
  quotaFormatted: string;
  percentUsed: number;
  nearLimit: boolean;
  idbQuotaKnown?: boolean;
}

export interface PersistSnapshotResult {
  ok: boolean;
  backend: StorageBackendMode;
  bytes: number;
  revision?: number;
  error?: string;
}

export interface BackendDbFetchResult {
  ok: boolean;
  existsOnDisk: boolean;
  revision: number;
  updatedAt: string | null;
  dbBytes: number;
  payload: Record<string, unknown> | null;
  error?: string;
}

function isBrowserRuntime(): boolean {
  return typeof window !== 'undefined' && typeof fetch === 'function';
}

function formatBytesReadable(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function utf8ByteLength(str: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  return str.length * 2;
}

function getAllLocalStorageBytes(): number {
  try {
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k !== null) {
        const v = localStorage.getItem(k) || '';
        total += utf8ByteLength(k) + utf8ByteLength(v);
      }
    }
    return total;
  } catch {
    return 0;
  }
}

export function cleanupLegacyLocalStorageBackups(): string[] {
  const removed: string[] = [];
  if (typeof localStorage === 'undefined') return removed;
  try {
    const toDelete: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (k.startsWith('KTU_') && k.includes('BACKUP')) {
        toDelete.push(k);
      }
    }
    for (const k of toDelete) {
      localStorage.removeItem(k);
      removed.push(k);
    }
  } catch {
    // ignore
  }
  return removed;
}

export function clearLegacyBrowserDatabaseStorage(): void {
  cleanupLegacyLocalStorageBackups();
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem('KTU_RESULT_DB_V2');
      localStorage.removeItem(DB_STORAGE_KEY);
      localStorage.removeItem(STORAGE_MODE_KEY);
      localStorage.removeItem('KTU_DATA_AUDIT_MIGRATION_V5_DONE');
      localStorage.removeItem('KTU_CYBER_MIGRATION_DONE');
      localStorage.removeItem('KTU_TEACHER_MIGRATION_DONE');
      localStorage.removeItem('KTU_XLSX_ACTIVE_MIGRATION_DONE');
    } catch {
      // ignore
    }
  }
  void clearIndexedDB();
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
      if (!db.objectStoreNames.contains(IDB_BACKUP_STORE)) {
        db.createObjectStore(IDB_BACKUP_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function readFromIndexedDB(): Promise<string | null> {
  try {
    const db = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const getReq = store.get(IDB_KEY);
      getReq.onsuccess = () => resolve(typeof getReq.result === 'string' ? getReq.result : null);
      getReq.onerror = () => reject(getReq.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function writeToIndexedDB(_payload: string): Promise<{ ok: boolean; error?: string }> {
  // Browser database persistence moved to backend server API; keep stub for compatibility
  return { ok: true };
}

export async function writeBackupToIndexedDB(_backupKey: string, _payload: string): Promise<boolean> {
  return true;
}

export async function readBackupFromIndexedDB(backupKey: string): Promise<string | null> {
  try {
    const db = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_BACKUP_STORE, 'readonly');
      const req = tx.objectStore(IDB_BACKUP_STORE).get(backupKey);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function clearIndexedDB(): Promise<void> {
  try {
    const db = await openIdb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(IDB_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignore
  }
}

let cachedMode: StorageBackendMode = isBrowserRuntime() ? 'backend' : 'localStorage';
let lastSerializedBytes = 0;

// Serialized save queue so rapid client edits flush cleanly in order to /api/db
let activeSavePromise: Promise<PersistSnapshotResult> | null = null;
let queuedSavePayload: string | null = null;
let queuedOnMigrated: (() => void) | undefined;

export function getStorageMode(): StorageBackendMode {
  return cachedMode;
}

export function getStorageStats(currentPayloadJson?: string): StorageStats {
  const dbBytes = currentPayloadJson
    ? utf8ByteLength(currentPayloadJson)
    : lastSerializedBytes;
  const totalLocalStorageBytes = typeof localStorage !== 'undefined' ? getAllLocalStorageBytes() : 0;

  if (isBrowserRuntime() || cachedMode === 'backend') {
    const quotaBytes = Math.max(512 * 1024 * 1024, dbBytes * 4);
    const percentUsed =
      quotaBytes > 0 ? Math.min(100, Number(((dbBytes / quotaBytes) * 100).toFixed(2))) : 0;
    return {
      backend: 'backend',
      dbBytes,
      totalLocalStorageBytes,
      quotaBytes,
      usedFormatted: formatBytesReadable(dbBytes),
      quotaFormatted: 'Server Disk Storage',
      percentUsed,
      nearLimit: false,
      idbQuotaKnown: true,
    };
  }

  const effectiveLsBytes = Math.max(dbBytes, totalLocalStorageBytes);
  const percentUsed = Math.min(100, Number(((effectiveLsBytes / LOCAL_STORAGE_QUOTA_BYTES) * 100).toFixed(1)));
  return {
    backend: 'localStorage',
    dbBytes,
    totalLocalStorageBytes,
    quotaBytes: LOCAL_STORAGE_QUOTA_BYTES,
    usedFormatted: formatBytesReadable(effectiveLsBytes),
    quotaFormatted: formatBytesReadable(LOCAL_STORAGE_QUOTA_BYTES),
    percentUsed,
    nearLimit: effectiveLsBytes >= LOCAL_STORAGE_MIGRATE_THRESHOLD_BYTES,
    idbQuotaKnown: true,
  };
}

export async function getAsyncStorageStats(currentPayloadJson?: string): Promise<StorageStats> {
  return getStorageStats(currentPayloadJson);
}

export async function fetchDatabaseFromBackend(): Promise<BackendDbFetchResult> {
  if (!isBrowserRuntime()) {
    return {
      ok: false,
      existsOnDisk: false,
      revision: 0,
      updatedAt: null,
      dbBytes: 0,
      payload: null,
      error: 'Not in browser runtime',
    };
  }
  try {
    const res = await fetch('/api/db', {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return {
        ok: false,
        existsOnDisk: false,
        revision: 0,
        updatedAt: null,
        dbBytes: 0,
        payload: null,
        error: `Backend responded with HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as {
      existsOnDisk?: boolean;
      revision?: number;
      updatedAt?: string | null;
      dbBytes?: number;
      snapshot?: Record<string, unknown>;
    };
    if (typeof data.dbBytes === 'number') {
      lastSerializedBytes = data.dbBytes;
    }
    cachedMode = 'backend';
    return {
      ok: true,
      existsOnDisk: Boolean(data.existsOnDisk),
      revision: typeof data.revision === 'number' ? data.revision : 0,
      updatedAt: data.updatedAt ?? null,
      dbBytes: typeof data.dbBytes === 'number' ? data.dbBytes : 0,
      payload: data.snapshot && typeof data.snapshot === 'object' ? data.snapshot : null,
    };
  } catch (err) {
    return {
      ok: false,
      existsOnDisk: false,
      revision: 0,
      updatedAt: null,
      dbBytes: 0,
      payload: null,
      error: err instanceof Error ? err.message : 'Unable to reach backend server',
    };
  }
}

export async function fetchDatabaseVersionFromBackend(): Promise<{ revision: number; updatedAt: string | null } | null> {
  if (!isBrowserRuntime()) return null;
  try {
    const res = await fetch('/api/db/version', {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { revision?: number; updatedAt?: string | null };
    return {
      revision: typeof data.revision === 'number' ? data.revision : 0,
      updatedAt: data.updatedAt ?? null,
    };
  } catch {
    return null;
  }
}

export async function bootstrapBackendIfEmpty(
  jsonPayload: string
): Promise<BackendDbFetchResult> {
  if (!isBrowserRuntime()) {
    return {
      ok: false,
      existsOnDisk: false,
      revision: 0,
      updatedAt: null,
      dbBytes: 0,
      payload: null,
      error: 'Not in browser runtime',
    };
  }
  try {
    const res = await fetch('/api/db/bootstrap-if-empty', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: jsonPayload,
    });
    if (!res.ok) {
      return {
        ok: false,
        existsOnDisk: false,
        revision: 0,
        updatedAt: null,
        dbBytes: 0,
        payload: null,
        error: `HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as {
      existsOnDisk?: boolean;
      revision?: number;
      updatedAt?: string | null;
      dbBytes?: number;
      snapshot?: Record<string, unknown>;
    };
    return {
      ok: true,
      existsOnDisk: Boolean(data.existsOnDisk),
      revision: typeof data.revision === 'number' ? data.revision : 0,
      updatedAt: data.updatedAt ?? null,
      dbBytes: typeof data.dbBytes === 'number' ? data.dbBytes : 0,
      payload: data.snapshot && typeof data.snapshot === 'object' ? data.snapshot : null,
    };
  } catch (err) {
    return {
      ok: false,
      existsOnDisk: false,
      revision: 0,
      updatedAt: null,
      dbBytes: 0,
      payload: null,
      error: err instanceof Error ? err.message : 'Bootstrap request failed',
    };
  }
}

async function sendSnapshotPut(jsonPayload: string): Promise<PersistSnapshotResult> {
  const bytes = utf8ByteLength(jsonPayload);
  lastSerializedBytes = bytes;
  cachedMode = 'backend';

  try {
    const res = await fetch('/api/db', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: jsonPayload,
    });
    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      revision?: number;
      dbBytes?: number;
      error?: string;
    };
    if (!res.ok || body.ok === false) {
      return {
        ok: false,
        backend: 'backend',
        bytes,
        error: body.error || `Backend save failed (HTTP ${res.status})`,
      };
    }
    return {
      ok: true,
      backend: 'backend',
      bytes: typeof body.dbBytes === 'number' ? body.dbBytes : bytes,
      revision: typeof body.revision === 'number' ? body.revision : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      backend: 'backend',
      bytes,
      error: err instanceof Error ? err.message : 'Failed to reach backend server while saving',
    };
  }
}

export async function persistSnapshot(
  jsonPayload: string,
  onMigrated?: () => void
): Promise<PersistSnapshotResult> {
  const bytes = utf8ByteLength(jsonPayload);
  lastSerializedBytes = bytes;

  if (!isBrowserRuntime()) {
    return { ok: true, backend: 'localStorage', bytes };
  }

  queuedSavePayload = jsonPayload;
  queuedOnMigrated = onMigrated;

  if (activeSavePromise) {
    return activeSavePromise;
  }

  activeSavePromise = (async () => {
    let lastResult: PersistSnapshotResult = { ok: true, backend: 'backend', bytes };
    try {
      while (queuedSavePayload !== null) {
        const nextPayload = queuedSavePayload;
        const cb = queuedOnMigrated;
        queuedSavePayload = null;
        queuedOnMigrated = undefined;
        lastResult = await sendSnapshotPut(nextPayload);
        if (lastResult.ok && cb) {
          cb();
        }
      }
      return lastResult;
    } finally {
      activeSavePromise = null;
    }
  })();

  return activeSavePromise;
}

export async function flushPendingBackendSaves(): Promise<void> {
  if (activeSavePromise) {
    await activeSavePromise;
  }
}

export function isBackendSaveInFlight(): boolean {
  return activeSavePromise !== null || queuedSavePayload !== null;
}

export async function migrateLocalStorageToIndexedDB(_currentJsonPayload: string): Promise<boolean> {
  return true;
}
