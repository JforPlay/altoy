/** The token lives in sessionStorage so page navigations do not trigger Google's account chooser every time. */

import { OAUTH_CLIENT_ID, OAUTH_SCOPE, STORAGE_KEYS } from './drive-sync.config.js';

const SESSION_TOKEN_KEY = 'altoy:sync:token';
const SESSION_EXPIRY_KEY = 'altoy:sync:tokenExpiry';
const EXPIRY_SAFETY_MS = 60_000;

let tokenExpiry = 0;
let accessToken = loadTokenFromSession();
let tokenClient = null;

function loadTokenFromSession() {
    try {
        const stored = sessionStorage.getItem(SESSION_TOKEN_KEY);
        const expiry = Number(sessionStorage.getItem(SESSION_EXPIRY_KEY) || 0);
        if (stored && Date.now() < expiry - EXPIRY_SAFETY_MS) {
            tokenExpiry = expiry;
            return stored;
        }
        if (stored) {
            sessionStorage.removeItem(SESSION_TOKEN_KEY);
            sessionStorage.removeItem(SESSION_EXPIRY_KEY);
        }
    } catch { /* sessionStorage unavailable */ }
    return null;
}

function persistToken(token) {
    try {
        sessionStorage.setItem(SESSION_TOKEN_KEY, token);
        sessionStorage.setItem(SESSION_EXPIRY_KEY, String(tokenExpiry));
    } catch { /* sessionStorage unavailable — token stays in memory only */ }
}

function clearPersistedToken() {
    try {
        sessionStorage.removeItem(SESSION_TOKEN_KEY);
        sessionStorage.removeItem(SESSION_EXPIRY_KEY);
    } catch { /* ignore */ }
}

let gisLoadPromise = null;

function loadGisIfNeeded() {
    if (typeof google !== 'undefined' && google.accounts?.oauth2) {
        return Promise.resolve();
    }
    if (gisLoadPromise) return gisLoadPromise;
    gisLoadPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.defer = true;
        script.addEventListener('load', () => resolve(), { once: true });
        script.addEventListener('error', () => {
            gisLoadPromise = null;
            script.remove();
            reject(new Error('GIS load failed'));
        }, { once: true });
        document.head.appendChild(script);
    });
    return gisLoadPromise;
}

function initTokenClient() {
    if (tokenClient) return tokenClient;
    if (typeof google === 'undefined' || !google.accounts?.oauth2) {
        throw new Error('GIS library not loaded yet');
    }
    tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: OAUTH_CLIENT_ID,
        scope: OAUTH_SCOPE,
        callback: () => { /* overwritten per-request */ },
    });
    return tokenClient;
}

export function hasToken() {
    return accessToken !== null && Date.now() < tokenExpiry - EXPIRY_SAFETY_MS;
}

export function getToken() {
    return accessToken;
}

export async function requestToken({ silent = false } = {}) {
    await loadGisIfNeeded();
    return new Promise((resolve, reject) => {
        try {
            const client = initTokenClient();
            client.callback = (response) => {
                if (response.error) {
                    reject(new Error(response.error));
                    return;
                }
                accessToken = response.access_token;
                tokenExpiry = Date.now() + (response.expires_in || 3600) * 1000;
                persistToken(accessToken);
                localStorage.setItem(STORAGE_KEYS.everSignedIn, '1');
                resolve(accessToken);
            };
            client.requestAccessToken({ prompt: silent ? '' : 'consent' });
        } catch (e) {
            reject(e);
        }
    });
}

export function unlink() {
    accessToken = null;
    clearPersistedToken();
    localStorage.removeItem(STORAGE_KEYS.lastCloudModified);
    localStorage.removeItem(STORAGE_KEYS.lastSyncedAt);
    localStorage.removeItem(STORAGE_KEYS.everSignedIn);
}
