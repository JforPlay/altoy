/**
 * Never writes skin_labels_attributes.csv: that is the model's BASE label layer, and the sheet's 라벨 tab goes
 * on top.
 * Run: `npm run data:skin-labels` [--allow-unknown]
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { parseCsv, csvField, headerIndex } from '../public/js/csv.js';
import {
    ATTRIBUTES, ID_HEADER, CHECKED_HEADER, CHARACTER_TRAIT_KEYS, parseAttributeCell,
} from './skin-attributes.mjs';

const SHEET_ID = '1lMrOgkusw3PucN5Wk1IKGPYslrG9_eXgYN-xhvasWho';
const LABEL_GID = '933499057';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, '..');
const SKINS_PATH = join(ROOT, 'public', 'data', 'skin', 'skin_voiceline_data.json');
const AUTO_PATH = join(ROOT, 'public', 'data', 'skin', 'skin_labels_attributes.csv');
const WORKLIST_PATH = join(ROOT, 'public', 'data', 'skin', 'skin_label_worklist.csv');
const OUT_PATH = join(ROOT, 'public', 'data', 'skin', 'skin_labels.json');

/**
 * Mapped BY HEADER NAME, so curators may add or reorder display columns. Rows with no id, or with no values
 * and not checked, are dropped: an untouched row must leave the model's value underneath.
 */
export function mapRows(rows) {
    if (!rows.length) throw new Error('라벨 CSV is empty (no header row)');
    const header = rows[0].map((h) => h.trim());
    const idIdx = headerIndex(header, ID_HEADER);
    if (idIdx === -1) {
        throw new Error(`라벨 CSV must have a "${ID_HEADER}" column (got: ${header.join(', ')})`);
    }
    const checkedIdx = headerIndex(header, CHECKED_HEADER);
    const attrIdx = ATTRIBUTES.map((attr) => headerIndex(header, attr.header));

    return rows.slice(1)
        .map((cols) => {
            // An id cell may hold an "id — name" composite; the id is the leading
            // digits. Values with no digit prefix pass through so validateRows flags them.
            const idCell = (cols[idIdx] ?? '').trim();
            const idMatch = idCell.match(/^\d+/);
            const raw = {};
            ATTRIBUTES.forEach((attr, i) => {
                raw[attr.key] = attrIdx[i] === -1 ? '' : (cols[attrIdx[i]] ?? '').trim();
            });
            const checkedCell = checkedIdx === -1 ? '' : (cols[checkedIdx] ?? '').trim();
            return {
                skinId: idMatch ? idMatch[0] : idCell,
                raw,
                checked: checkedCell.toLowerCase() === 'true',
            };
        })
        .filter((r) => r.skinId)
        .filter((r) => r.checked || ATTRIBUTES.some((attr) => r.raw[attr.key]));
}

/**
 * Hard-fail on purpose: a typo must not silently drop a label. `allowUnknown` keeps rows whose skin vanished
 * from the catalog.
 */
export function validateRows(rows, validIds, { allowUnknown = false } = {}) {
    const errors = [];
    const entries = {};
    const seen = new Set();
    const unknown = new Set();

    for (const row of rows) {
        if (!/^\d+$/.test(row.skinId)) {
            errors.push(`invalid 클뜯 id "${row.skinId}"`);
            continue;
        }
        if (seen.has(row.skinId)) errors.push(`duplicate 클뜯 id ${row.skinId}`);
        seen.add(row.skinId);
        if (!validIds.has(row.skinId)) unknown.add(row.skinId);

        const entry = {};
        let rowOk = true;
        for (const attr of ATTRIBUTES) {
            const { value, error } = parseAttributeCell(attr, row.raw[attr.key]);
            if (error) { errors.push(`${row.skinId} — ${error}`); rowOk = false; continue; }
            entry[attr.key] = value;
        }
        if (!rowOk) continue;
        entry.checked = row.checked;
        entries[row.skinId] = entry;
    }

    if (unknown.size && !allowUnknown) {
        errors.push(`unknown 클뜯 id(s) not in skin_voiceline_data.json: ${[...unknown].join(', ')}`
            + ' (re-run with --allow-unknown to keep them)');
    }
    return { errors, entries };
}

/**
 * Reuses the 라벨 tab's mapper and validator, so a value the sheet would reject fails here too. `allowUnknown`:
 * a stale row for a removed skin must not fail the sync; mergeLayers drops it.
 */
export function parseAutoCsv(text, validIds) {
    if (!text.trim()) return { errors: [], entries: {} };
    return validateRows(mapRows(parseCsv(text)), validIds, { allowUnknown: true });
}

/**
 * Most trusted last: model CSV → human override → 검수 flag. A blank human cell means "no opinion", never an
 * erase.
 * Key-sorted numerically so the committed JSON diffs stay readable.
 */
export function mergeLayers(autoEntries, humanEntries, validIds) {
    const ids = [...new Set([...Object.keys(autoEntries), ...Object.keys(humanEntries)])]
        .filter((id) => validIds.has(id))
        .sort((a, b) => Number(a) - Number(b));

    const entries = {};
    for (const id of ids) {
        const auto = autoEntries[id] ?? {};
        const human = humanEntries[id] ?? {};
        const entry = {};
        for (const attr of ATTRIBUTES) entry[attr.key] = human[attr.key] ?? auto[attr.key] ?? null;
        entry.checked = human.checked === true;
        entries[id] = entry;
    }
    return entries;
}

/**
 * Only when the siblings agree UNANIMOUSLY: one dissenter (a dyed-hair skin) leaves the trait null for a
 * human.
 */
export function inheritSiblingTraits(entries) {
    const groups = new Map();
    for (const id of Object.keys(entries)) {
        const gid = Math.floor(Number(id) / 10);
        if (!groups.has(gid)) groups.set(gid, []);
        groups.get(gid).push(id);
    }

    let filled = 0;
    for (const ids of groups.values()) {
        for (const key of CHARACTER_TRAIT_KEYS) {
            const distinct = new Map();
            for (const id of ids) {
                const value = entries[id][key];
                if (value === null || value === undefined) continue;
                distinct.set(value, value);
            }
            if (distinct.size !== 1) continue;
            const [only] = distinct.values();
            for (const id of ids) {
                if (entries[id][key] !== null && entries[id][key] !== undefined) continue;
                entries[id][key] = only;
                filled++;
            }
        }
    }
    return filled;
}

/** `_meta` carries NO model name on purpose: this script never runs the model and cannot know it. */
export function buildLabelsJson(entries, syncedDate) {
    const ids = Object.keys(entries);
    return {
        _meta: {
            synced: syncedDate,
            count: ids.length,
            checked: ids.filter((id) => entries[id].checked).length,
        },
        entries,
    };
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

/**
 * Genuine per-skin hair-colour changes exist, so a conflict is a WARNING to look at, never an automatic
 * correction.
 */
export function siblingConflicts(entries) {
    const groups = new Map();
    for (const id of Object.keys(entries)) {
        const gid = Math.floor(Number(id) / 10);
        if (!groups.has(gid)) groups.set(gid, []);
        groups.get(gid).push(id);
    }

    const conflicts = [];
    for (const [gid, ids] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
        if (ids.length < 2) continue;
        for (const key of CHARACTER_TRAIT_KEYS) {
            const byValue = {};
            for (const id of ids.slice().sort()) {
                const value = entries[id][key];
                if (value === null || value === undefined) continue;
                (byValue[value] ??= []).push(id);
            }
            if (Object.keys(byValue).length > 1) conflicts.push({ gid, key, byValue });
        }
    }
    return conflicts;
}

async function fetchLabelTab() {
    if (!SHEET_ID) return null;
    const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${LABEL_GID}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`sheet fetch failed: HTTP ${res.status} ${res.statusText}`);
    const text = await res.text();
    if (text.trimStart().startsWith('<')) {
        throw new Error('sheet fetch returned HTML, not CSV — is the sheet shared as "anyone with link can view"?');
    }
    return mapRows(parseCsv(text));
}

export function buildWorklist(entries, validIds, conflicts) {
    const num = (a, b) => Number(a) - Number(b);
    const unchecked = (id) => !entries[id]?.checked;
    const unlabelled = [...validIds].filter((id) => !(id in entries)).sort(num);
    const incomplete = Object.keys(entries)
        .filter((id) => unchecked(id) && ATTRIBUTES.some((a) => entries[id][a.key] === null)).sort(num);
    const conflicted = [...new Set(conflicts.flatMap((c) => Object.values(c.byValue).flat()))]
        .filter(unchecked).sort(num);
    const all = [...new Set([...unlabelled, ...incomplete, ...conflicted])].sort(num);
    return { unlabelled, incomplete, conflicted, all };
}

/** Feed column order — mirrored by FEED_HEADER in scripts/skin-label-sheet.gs. */
export const WORKLIST_FEED_HEADER = ['id', 'reason', 'name', 'image_url', ...ATTRIBUTES.map((a) => a.header)];

/**
 * The sheet script stays a dumb appender, so everything is joined here. Changing the columns means updating
 * skin-label-sheet.gs too and re-pasting it into the sheet: its refresh() aborts on a header mismatch by
 * design.
 */
export function buildWorklistCsv(work, entries, skins) {
    const byId = new Map(Object.values(skins).map((s) => [String(s['클뜯 id']), s]));
    const queues = [
        ['신규', new Set(work.unlabelled)],
        ['공란', new Set(work.incomplete)],
        ['충돌', new Set(work.conflicted)],
    ];
    const lines = work.all.map((id) => {
        const skin = byId.get(id) ?? {};
        const reason = queues.filter(([, ids]) => ids.has(id)).map(([label]) => label).join('·');
        // The full painting: the shipyard crop hides the lower body, which makes correct 자세/방향 labels look
        // wrong. wsrv flattens the alpha IMAGE() would render black.
        const painting = skin['전체 일러'] || skin['깔끔한 일러'] || '';
        const image = painting
            ? `https://wsrv.nl/?w=400&output=jpg&bg=white&url=${encodeURIComponent(painting)}`
            : '';
        const entry = entries[id] ?? {};
        const values = ATTRIBUTES.map((attr) => {
            const v = entry[attr.key];
            return v == null ? '' : Array.isArray(v) ? v.join(', ') : v;
        });
        return [id, reason, skin['한글 함순이 + 스킨 이름'] ?? '', image, ...values]
            .map(csvField).join(',');
    });
    return [WORKLIST_FEED_HEADER.join(','), ...lines].join('\n') + '\n';
}

async function main() {
    const allowUnknown = process.argv.includes('--allow-unknown');
    const skins = JSON.parse(readFileSync(SKINS_PATH, 'utf8'));

    const validIds = new Set(Object.values(skins).map((s) => String(s['클뜯 id'])));
    const auto = parseAutoCsv(
        existsSync(AUTO_PATH) ? readFileSync(AUTO_PATH, 'utf8') : '', validIds,
    );
    const labelRows = await fetchLabelTab();
    if (!labelRows) console.log('SHEET_ID not configured — publishing model labels only (no human overrides).');
    const human = validateRows(labelRows ?? [], validIds, { allowUnknown });

    const errors = [
        ...auto.errors.map((e) => `skin_labels_attributes.csv — ${e}`),
        ...human.errors.map((e) => `라벨 tab — ${e}`),
    ];
    if (errors.length) {
        console.error('validation failed:\n  - ' + errors.join('\n  - '));
        process.exit(1);
    }

    const entries = mergeLayers(auto.entries, human.entries, validIds);
    const inherited = inheritSiblingTraits(entries);

    const next = buildLabelsJson(entries, new Date().toISOString().slice(0, 10));
    const prev = existsSync(OUT_PATH)
        ? JSON.parse(readFileSync(OUT_PATH, 'utf8'))
        : { entries: {} };
    const d = diffSummary(prev.entries ?? {}, next.entries);
    writeFileSync(OUT_PATH, JSON.stringify(next, null, 2) + '\n');
    console.log(`skin_labels.json written: ${next._meta.count} skins `
        + `(${next._meta.checked} 검수, +${d.added} added, ~${d.changed} changed, -${d.removed} removed)`);

    const overridden = Object.keys(human.entries)
        .filter((id) => ATTRIBUTES.some((a) => human.entries[id][a.key] !== null)).length;
    console.log(`  layers: ${Object.keys(auto.entries).length} model, ${overridden} sheet rows with values`
        + `, ${inherited} trait(s) inherited from siblings`);

    const conflicts = siblingConflicts(entries);
    const work = buildWorklist(entries, validIds, conflicts);
    writeFileSync(WORKLIST_PATH, buildWorklistCsv(work, entries, skins));
    console.log(`\nskin_label_worklist.csv written — ${work.all.length} skin(s) needing a human:`);
    console.log(`  ${work.unlabelled.length} 신규 (no labels at all)`);
    console.log(`  ${work.incomplete.length} 공란 (a blank attribute)`);
    console.log(`  ${work.conflicted.length} 충돌 (sibling disagreement, ${conflicts.length} conflicts)`);
    console.log('  after push, pull them into the sheet: ALtoy 메뉴 → 새로고침');

    for (const c of conflicts.slice(0, 10)) {
        const detail = Object.entries(c.byValue)
            .map(([v, ids]) => `${v} (${ids.join(', ')})`).join('  vs  ');
        console.log(`  gid ${c.gid} ${c.key}: ${detail}`);
    }
    if (conflicts.length > 10) console.log(`  … ${conflicts.length - 10} more — eyeball, never bulk-fix`);

    console.log('\nValues changed? Ride or make a DATA_VERSION bump (스킨 모음집 caches skin_labels.json).'
        + ' Commit + push, then 새로고침.');
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
    main().catch((err) => {
        console.error(err?.message ?? err);
        process.exit(1);
    });
}
