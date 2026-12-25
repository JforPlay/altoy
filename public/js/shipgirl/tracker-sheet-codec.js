/**
 * Rows join to ships BY ID ONLY; the 이름 column validates that join and never makes one.
 * Columns are located by header name, so the sheet may reorder or add columns.
 * A blank cell means "no opinion" and never erases: 개장 여부 is empty for ships that cannot be retrofitted.
 */

import { parseCsv, headerIndex } from '../csv.js';
import { normalizeRomanNumerals } from '../utils.js';
import { MEMO_MAX, PROGRESS_RUNGS } from './tracker-investment.js';

// Not imported from AFF_LABELS/SKL_LABELS: those are chip text that may be re-worded, and the file format
// must not change with them.
export const SHEET_PROGRESS = ['미획득', '획득', '풀돌', '120', '125'];
export const SHEET_AFF = ['호감작 안함', '100 예정', '100 완료', '200 예정', '200 완료'];
export const SHEET_SKL = ['스작 안함', '스작 예정', '스작 진행중', '스작 완료'];

// Older wording from the site's own exports, accepted on read so those files still import.
const LEGACY_AFF = ['호감작'];
const LEGACY_SKL = ['스작', '스작 예정', '스작 중', '스작 완료'];

const UPGRADE = 4;

export const SHEET_STATES = [
    { rung: 0, upgrade: false },
    { rung: 1, upgrade: false },
    { rung: 1, upgrade: true },
    { rung: 2, upgrade: true },
    { rung: 3, upgrade: true },
];

// Sheet ID prefixes → dex band offset. Plain digits are the dex id as-is.
const ID_BANDS = { Z: 10000, P: 20000, M: 30000 };

/**
 * `needle` is matched against whitespace-stripped headers, exact first, then by prefix: the memo header
 * carries a long parenthetical that only a prefix match survives.
 */
const COLUMNS = {
    id: 'ID',
    name: '이름',
    ret: '개장여부',
    fav: '즐겨찾기',
    progress: '획득/육성여부',
    skl: '스작여부',
    aff: '호감작여부',
    memo: '자유코멘트',
};

const squash = (s) => String(s ?? '').replace(/\s+/g, '');

/**
 * A Google Sheets copy is TSV, a download is CSV. Only the header line is counted, without its quoted spans,
 * so a memo full of commas can't make a TSV look comma-separated.
 */
export function sniffDelimiter(text) {
    const head = String(text ?? '').split('\n')[0].replace(/"[^"]*"/g, '');
    const tabs = (head.match(/\t/g) || []).length;
    const commas = (head.match(/,/g) || []).length;
    return tabs > commas ? '\t' : ',';
}

/**
 * Z/P/M are the collab, PR and META bands. Anything else is null rather than a guess: a coerced id would
 * silently write another ship's row.
 */
export function parseSheetId(raw) {
    const s = String(raw ?? '').trim();
    if (/^\d+$/.test(s)) return Number(s);
    const m = /^([ZPM])\s*(\d+)$/i.exec(s);
    return m ? ID_BANDS[m[1].toUpperCase()] + Number(m[2]) : null;
}

export function foldShipName(name) {
    if (!name) return '';
    const unified = String(name)
        .replace(/µ/g, 'μ')                  // µ micro sign → μ Greek mu
        .replace(/[(（]\s*META\s*[)）]/gi, '·META');
    return squash(normalizeRomanNumerals(unified)).toLowerCase();
}

function ladder(...vocabularies) {
    const map = new Map();
    for (const vocab of vocabularies) {
        vocab.forEach((label, i) => {
            const key = squash(label).toLowerCase();
            if (!map.has(key)) map.set(key, i);
        });
    }
    return map;
}

const PROGRESS_INDEX = ladder(SHEET_PROGRESS);
const AFF_INDEX = ladder(SHEET_AFF, LEGACY_AFF);
const SKL_INDEX = ladder(SHEET_SKL, LEGACY_SKL);

function findColumn(header, needle) {
    const exact = headerIndex(header, needle);
    if (exact !== -1) return exact;
    const want = squash(needle).toLowerCase();
    return header.findIndex((h) => squash(h).toLowerCase().startsWith(want));
}

export function parseSheet(text, { ships } = {}) {
    const raw = String(text ?? '').trim();
    if (!raw) return { ok: false, error: '내용이 비어 있습니다.' };

    const delimiter = sniffDelimiter(text);
    const rows = parseCsv(String(text), delimiter);
    if (!rows.length) return { ok: false, error: '내용이 비어 있습니다.' };

    const header = rows[0];
    const at = {};
    for (const [key, needle] of Object.entries(COLUMNS)) at[key] = findColumn(header, needle);
    if (at.id === -1) {
        return { ok: false, error: 'ID 열을 찾을 수 없습니다. 시트의 머리글 행이 포함되어 있는지 확인해 주세요.' };
    }

    const claimed = new Set(Object.values(at).filter((i) => i !== -1));
    const ignoredColumns = [...new Set(
        header.map((h, i) => (claimed.has(i) ? null : squash(h))).filter(Boolean),
    )];

    const byDex = new Map((ships || []).map((s) => [s.id, s]));
    const cell = (row, key) => (at[key] === -1 ? '' : String(row[at[key]] ?? '').trim());

    const matched = [];
    const rejected = [];
    const duplicates = [];
    const seen = new Map();

    for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        const line = i + 1;
        const sheetId = cell(row, 'id');
        const sheetName = cell(row, 'name');

        if (!sheetId && !sheetName) continue;

        const reject = (reason) => rejected.push({ line, sheetId, sheetName, reason });

        if (!sheetId) { reject('ID가 비어 있습니다.'); continue; }
        const dex = parseSheetId(sheetId);
        if (dex === null) { reject(`ID 형식을 알 수 없습니다: ${sheetId}`); continue; }
        const ship = byDex.get(dex);
        if (!ship) { reject(`ID ${sheetId}에 해당하는 함순이를 찾을 수 없습니다.`); continue; }

        const inv = {};
        let mask = null;
        let bad = null;

        const progress = cell(row, 'progress');
        if (progress) {
            const idx = PROGRESS_INDEX.get(squash(progress).toLowerCase());
            if (idx === undefined) bad = `획득/육성 여부 값을 알 수 없습니다: ${progress}`;
            else {
                const { rung, upgrade } = SHEET_STATES[idx];
                mask = PROGRESS_RUNGS[rung].mask | (upgrade ? UPGRADE : 0);
                inv.cap = PROGRESS_RUNGS[rung].cap;
            }
        }

        for (const [key, index, label] of [['skl', SKL_INDEX, '스작'], ['aff', AFF_INDEX, '호감작']]) {
            if (bad) break;
            const value = cell(row, key);
            if (!value) continue;
            const idx = index.get(squash(value).toLowerCase());
            if (idx === undefined) bad = `${label} 여부 값을 알 수 없습니다: ${value}`;
            else inv[key] = idx;
        }

        for (const [key, label] of [['ret', '개장'], ['fav', '즐겨찾기']]) {
            if (bad) break;
            const value = cell(row, key).toUpperCase();
            if (!value) continue;
            if (value === 'O') inv[key] = 1;
            else if (value === 'X') inv[key] = 0;
            else bad = `${label} 여부는 O 또는 X여야 합니다: ${value}`;
        }

        if (bad) { reject(bad); continue; }

        const memo = at.memo === -1 ? '' : String(row[at.memo] ?? '');
        if (memo.trim()) inv.memo = memo.slice(0, MEMO_MAX);

        const record = {
            gid: ship.gid,
            dex,
            sheetId,
            sheetName,
            siteName: ship.name,
            nameMismatch: Boolean(sheetName) && foldShipName(sheetName) !== foldShipName(ship.name),
            mask,
            inv,
        };

        if (seen.has(ship.gid)) {
            duplicates.push({ line, sheetId, sheetName });
            matched[seen.get(ship.gid)] = record;
        } else {
            seen.set(ship.gid, matched.length);
            matched.push(record);
        }
    }

    return { ok: true, delimiter, columns: header, ignoredColumns, matched, rejected, duplicates };
}

export function applyToStores(matched, { progress = {}, investment = {} } = {}) {
    const nextProgress = { ...progress };
    const nextInvestment = { ...investment };
    let changed = 0;

    // Both stores are SPARSE by contract: no zero masks, no falsy fields, no empty records. Writing defaults
    // for the whole roster would push tens of KB through localStorage and Drive sync.
    const state = (gid) => JSON.stringify([nextProgress[gid] ?? 0, nextInvestment[gid] ?? null]);
    const changedGids = [];

    for (const row of matched) {
        const before = state(row.gid);

        if (row.mask !== null) {
            if (row.mask) nextProgress[row.gid] = row.mask;
            else delete nextProgress[row.gid];
        }

        if (Object.keys(row.inv).length) {
            const merged = {};
            for (const [k, v] of Object.entries({ ...(nextInvestment[row.gid] || {}), ...row.inv })) {
                if (v) merged[k] = v;
            }
            if (Object.keys(merged).length) nextInvestment[row.gid] = merged;
            else delete nextInvestment[row.gid];
        }

        if (state(row.gid) !== before) { changed++; changedGids.push(String(row.gid)); }
    }

    return { progress: nextProgress, investment: nextInvestment, changed, changedGids };
}
