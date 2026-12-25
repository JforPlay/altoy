import { SYNCED_KEYS, getStorageItem } from '../utils.js';
import { STORAGE_KEYS, SCHEMA_VERSION } from './drive-sync.config.js';
import { validateSyncedValue } from './drive-sync.validate.js';
import { hasToken, requestToken } from './drive-sync.auth.js';
import { findSyncFile, getContent, createFile, updateFile } from './drive-sync.api.js';

export const SYNC_OUTCOMES = {
    IN_SYNC: 'in-sync',
    UPLOADED: 'uploaded',
    DOWNLOADED: 'downloaded',
    CONFLICT: 'conflict',
};

function collectLocalData() {
    const data = {};
    for (const key of SYNCED_KEYS) {
        const raw = localStorage.getItem(key);
        if (raw !== null) data[key] = raw;
    }
    return data;
}

/**
 * Removes synced keys the payload lacks, so deletions propagate. Writes only SYNCED_KEYS entries that pass
 * drive-sync.validate.js, so a malformed or malicious import cannot touch other localStorage keys.
 */
function applyRemoteData(data) {
    // Browsers fire 'storage' only in OTHER tabs, so dispatch it here for the listeners in this one.
    for (const key of SYNCED_KEYS) {
        if (!(key in data) && localStorage.getItem(key) !== null) {
            const oldValue = localStorage.getItem(key);
            localStorage.removeItem(key);
            window.dispatchEvent(new StorageEvent('storage', {
                key, oldValue, newValue: null, storageArea: localStorage,
            }));
        }
    }
    for (const [key, value] of Object.entries(data)) {
        if (!SYNCED_KEYS.has(key)) continue;
        if (!validateSyncedValue(key, value)) {
            console.warn(`Drive sync: dropped value for "${key}" — failed shape validation`);
            continue;
        }
        const oldValue = localStorage.getItem(key);
        if (oldValue !== value) {
            localStorage.setItem(key, value);
            window.dispatchEvent(new StorageEvent('storage', {
                key, oldValue, newValue: value, storageArea: localStorage,
            }));
        }
    }
}

function buildPayload(localData) {
    return {
        schemaVersion: SCHEMA_VERSION,
        updatedAt: Date.now(),
        source: 'altoy-web',
        data: localData,
    };
}

function markSynced(cloudModified) {
    if (cloudModified) {
        localStorage.setItem(STORAGE_KEYS.lastCloudModified, cloudModified);
    }
    localStorage.setItem(STORAGE_KEYS.lastSyncedAt, String(Date.now()));
    localStorage.removeItem(STORAGE_KEYS.localDirty);
    localStorage.removeItem(STORAGE_KEYS.localDirtyAt);
}

async function doUpload(existingFileId) {
    const payload = buildPayload(collectLocalData());
    const result = existingFileId
        ? await updateFile(existingFileId, payload)
        : await createFile(payload);
    markSynced(result.modifiedTime);
    return SYNC_OUTCOMES.UPLOADED;
}

async function doDownload(fileId, modifiedTime) {
    const content = await getContent(fileId);
    applyRemoteData(content.data || {});
    markSynced(modifiedTime);
    return SYNC_OUTCOMES.DOWNLOADED;
}

export async function runSync() {
    if (!hasToken()) {
        // GIS restores the token without a popup while the Google session is valid. If it needs one, this
        // click is the user gesture that keeps it from being blocked.
        const wasSignedIn = getStorageItem(STORAGE_KEYS.everSignedIn, '') === '1';
        await requestToken({ silent: wasSignedIn });
    }

    const file = await findSyncFile();
    const cloudModified = file?.modifiedTime ?? null;
    const lastSynced = localStorage.getItem(STORAGE_KEYS.lastCloudModified);

    const localChanged = localStorage.getItem(STORAGE_KEYS.localDirty) === '1';
    const remoteChanged = cloudModified !== lastSynced;
    const remoteEmpty = file === null;

    if (!localChanged && !remoteChanged) {
        // "마지막 동기화" means the last time the user clicked Sync, not the last data exchange.
        localStorage.setItem(STORAGE_KEYS.lastSyncedAt, String(Date.now()));
        return { outcome: SYNC_OUTCOMES.IN_SYNC };
    }
    if (localChanged && !remoteChanged) {
        return { outcome: await doUpload(file?.id) };
    }
    if (!localChanged && remoteChanged && !remoteEmpty) {
        return { outcome: await doDownload(file.id, cloudModified) };
    }
    if (localChanged && remoteEmpty) {
        return { outcome: await doUpload(null) };
    }
    const cloudContent = await getContent(file.id);
    return {
        outcome: SYNC_OUTCOMES.CONFLICT,
        localData: collectLocalData(),
        cloudData: cloudContent.data || {},
        cloudModifiedTime: cloudModified,
        cloudFileId: file.id,
    };
}

/** Same format as the Drive file, so either one can be imported. */
export function exportPayload() {
    return buildPayload(collectLocalData());
}

export function importPayload(payload) {
    if (!payload || typeof payload !== 'object') {
        throw new Error('Invalid payload');
    }
    if (typeof payload.schemaVersion !== 'number') {
        throw new Error('Invalid file format (missing schemaVersion)');
    }
    if (payload.schemaVersion > SCHEMA_VERSION) {
        throw new Error(`File requires a newer ALtoy version (schema ${payload.schemaVersion})`);
    }
    if (!payload.data || typeof payload.data !== 'object') {
        throw new Error('Invalid data payload');
    }
    applyRemoteData(payload.data);
    localStorage.setItem(STORAGE_KEYS.localDirty, '1');
    localStorage.setItem(STORAGE_KEYS.localDirtyAt, String(Date.now()));
}

export function hasLocalData() {
    return Object.keys(collectLocalData()).length > 0;
}

export async function resolveConflict(choice, conflictState) {
    if (choice === 'keep-local') {
        return { outcome: await doUpload(conflictState.cloudFileId) };
    }
    if (choice === 'keep-cloud') {
        applyRemoteData(conflictState.cloudData);
        markSynced(conflictState.cloudModifiedTime);
        return { outcome: SYNC_OUTCOMES.DOWNLOADED };
    }
    // 'cancel' also returns IN_SYNC: the UI knows it passed 'cancel' and picks the toast.
    return { outcome: SYNC_OUTCOMES.IN_SYNC };
}
