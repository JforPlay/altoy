/**
 * 1. Always regenerates hearing_catalog.csv, which the curators' Google Sheet IMPORTDATAs from
 * raw.githubusercontent (main).
 * 2. When SHEET_ID is set, fetches the hearing tab, the ONLY human-edited surface, into equip_hearing.json.
 * Nothing else writes that file.
 * Run: `npm run data:hearing` [--allow-unknown]
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { DATA_FOR_TOY_BASE } from '../public/js/utils.js';

import { parseCsv, csvField, headerIndex } from '../public/js/csv.js';
export { parseCsv, csvField };

// The sheet must be shared as anyone with link = viewer. HEARING_GID = the gid= URL param of the hearing tab.
const SHEET_ID = '1iglCHXqF-HCD8euPDoHsyr0jk_WY7jfnmarH8ryvYT8';
const HEARING_GID = '1093340261';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, '..');
const LITE_PATH = join(ROOT, 'public', 'data', 'equip', 'equip_data_lite.json');
const CATALOG_PATH = join(ROOT, 'public', 'data', 'equip', 'hearing_catalog.csv');
const OUT_PATH = join(ROOT, 'public', 'data', 'equip', 'equip_hearing.json');

/**
 * COLUMN ORDER IS A CONTRACT: the sheet's VLOOKUP/IMAGE formulas index into it (icon_url = column 6). Append
 * only, never reorder.
 * Icon sentinel '1' mirrors getEquipIconUrl in public/js/equip/equip.data.js.
 */
export function buildCatalogCsv(liteData) {
    const header = 'id,name,rarity,type,nation,icon_url';
    const lines = liteData.map((e) => [
        e.id,
        e.name,
        e.rarity_name ?? '',
        e.type_name2 || e.type_name || '',
        e.nation_code ?? '',
        e.icon && e.icon !== '1' ? `${DATA_FOR_TOY_BASE}/equips/${e.icon}.webp` : '',
    ].map(csvField).join(','));
    return [header, ...lines].join('\n') + '\n';
}

// One row per equip. Synced columns are matched by header name, so editors may add or reorder display columns
// freely.
const ID_HEADER = '장비id';
const ALIAS_HEADER = '별명';
const REVIEW_HEADER_RE = /^한줄평(\d+)$/;

/**
 * Reviews keep the 한줄평N order even if the columns are shuffled, and a new 한줄평4 needs no code change.
 * Values stay RAW: the page escapes at render time. Rows with no alias and no review are dropped.
 */
export function mapRows(rows) {
    if (!rows.length) throw new Error('hearing CSV is empty (no header row)');
    const header = rows[0].map((h) => h.trim());
    const idIdx = headerIndex(header, ID_HEADER);
    const aliasIdx = headerIndex(header, ALIAS_HEADER);
    const reviewIdxs = header
        .map((h, i) => { const m = h.match(REVIEW_HEADER_RE); return m ? { n: Number(m[1]), i } : null; })
        .filter(Boolean)
        .sort((a, b) => a.n - b.n)
        .map((r) => r.i);
    if (idIdx === -1 || aliasIdx === -1 || !reviewIdxs.length) {
        throw new Error(`hearing CSV must have "${ID_HEADER}", "${ALIAS_HEADER}", and at least one `
            + `한줄평N column (got: ${header.join(', ')})`);
    }
    const clean = (v) => (v ?? '').replace(/\r\n?/g, '\n').trim();
    return rows.slice(1)
        .map((cols) => {
            const row = {
                equipId: clean(cols[idIdx]),
                alias: clean(cols[aliasIdx]),
                reviews: reviewIdxs.map((i) => clean(cols[i])).filter(Boolean),
            };
            // An id cell may hold an "id — name" composite; the id is the leading
            // digits. Values with no digit prefix pass through so validateRows flags them.
            const idMatch = row.equipId.match(/^\d+/);
            if (idMatch) row.equipId = idMatch[0];
            return row;
        })
        .filter((r) => r.alias || r.reviews.length);
}

/**
 * Hard-fail on purpose: a typo must not silently drop a comment. `allowUnknown` keeps rows whose equip
 * vanished from the catalog.
 */
export function validateRows(rows, validIds, { allowUnknown = false } = {}) {
    const errors = [];
    const seen = new Set();
    const unknown = new Set();
    for (const row of rows) {
        if (!/^\d+$/.test(row.equipId)) {
            errors.push(`invalid 장비id "${row.equipId}"`);
        } else if (!validIds.has(row.equipId)) {
            unknown.add(row.equipId);
        }
        if (seen.has(row.equipId)) errors.push(`duplicate 장비id ${row.equipId}`);
        seen.add(row.equipId);
    }
    if (unknown.size && !allowUnknown) {
        errors.push(`unknown 장비id(s) not in equip_data_lite.json: ${[...unknown].join(', ')}`
            + ' (re-run with --allow-unknown to keep them)');
    }
    return { errors };
}

export function buildHearingJson(rows, syncedDate) {
    const entries = {};
    for (const row of rows) {
        entries[row.equipId] = { alias: row.alias, reviews: row.reviews };
    }
    return { _meta: { synced: syncedDate, count: Object.keys(entries).length }, entries };
}

export function diffSummary(prevEntries, nextEntries) {
    let added = 0, removed = 0, changed = 0;
    for (const id of Object.keys(nextEntries)) {
        if (!(id in prevEntries)) added++;
        else if (JSON.stringify(prevEntries[id]) !== JSON.stringify(nextEntries[id])) changed++;
    }
    for (const id of Object.keys(prevEntries)) if (!(id in nextEntries)) removed++;
    return { added, removed, changed };
}

/** equip_hearing.json is written in one shot AFTER validation, so a failed run never leaves a partial file. */
async function main() {
    const allowUnknown = process.argv.includes('--allow-unknown');
    const lite = JSON.parse(readFileSync(LITE_PATH, 'utf8'));

    writeFileSync(CATALOG_PATH, buildCatalogCsv(lite));
    console.log(`hearing_catalog.csv regenerated (${lite.length} equips)`);

    if (!SHEET_ID) {
        console.log('SHEET_ID not configured — skipped comment sync (equip_hearing.json unchanged).');
        return;
    }

    const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${HEARING_GID}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`sheet fetch failed: HTTP ${res.status} ${res.statusText}`);
    const text = await res.text();
    if (text.trimStart().startsWith('<')) {
        throw new Error('sheet fetch returned HTML, not CSV — is the sheet shared as "anyone with link can view"?');
    }

    const rows = mapRows(parseCsv(text));
    const validIds = new Set(lite.map((e) => String(e.id)));
    const { errors } = validateRows(rows, validIds, { allowUnknown });
    if (errors.length) {
        console.error('validation failed:\n  - ' + errors.join('\n  - '));
        process.exit(1);
    }

    const next = buildHearingJson(rows, new Date().toISOString().slice(0, 10));
    const prev = existsSync(OUT_PATH)
        ? JSON.parse(readFileSync(OUT_PATH, 'utf8'))
        : { entries: {} };
    const d = diffSummary(prev.entries ?? {}, next.entries);
    writeFileSync(OUT_PATH, JSON.stringify(next, null, 2) + '\n');
    console.log(`equip_hearing.json written: ${next._meta.count} equips with commentary `
        + `(+${d.added} added, ~${d.changed} changed, -${d.removed} removed)`);
    console.log('Reminder: deploying this change needs the DATA_VERSION/CACHE_VERSION dual PATCH bump.');
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
    main().catch((err) => {
        console.error(err?.message ?? err);
        process.exit(1);
    });
}
