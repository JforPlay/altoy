/**
 * scaffold-remaster-notes.mjs — lays out src/data/remaster_banner_notes.json so
 * every 선택 복각 banner, and each of its 함순이 and 장비, has an empty slot to type a
 * note into (no slots for skins / furniture / frames / medals — not needed; a note
 * written for one by hand is still kept and shown):
 *
 *     "6": {
 *         "name": "높은 탑의 장미",
 *         "lines": [],
 *         "items": {
 *             "ship:20516": { "name": "라이온", "lines": [] },
 *
 * `name` is a read-only label, refreshed from the data on every run; the page
 * shows only non-empty `lines`. Written text is never dropped: an extra slot, or
 * one whose banner or reward is gone, stays only while it holds something (the notes
 * integrity test then flags it), and misspelled keys are carried over as-is.
 *
 * Run: npm run data:remaster-notes (also run by the WSL pipeline's deploy, right
 * after it copies a fresh event-timeline/remaster_banners.json).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { itemKey, sortBanners } from '../public/js/event-timeline.remaster.model.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NOTES_FILE = join(ROOT, 'src/data/remaster_banner_notes.json');
const BANNERS_FILE = join(ROOT, 'public/data/event-timeline/remaster_banners.json');

const SLOT_KEYS = ['name', 'lines', 'items'];
const plain = v => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : {});
const extra = v => Object.fromEntries(Object.entries(plain(v)).filter(([k]) => !SLOT_KEYS.includes(k)));
/** A slot's lines; an old bare-array item slot counts as its lines. */
const linesOf = slot => (Array.isArray(slot) ? slot : (plain(slot).lines ?? []));
/** Holds something worth keeping: any line (or a malformed value) or a stray key. */
const holdsText = slot => {
    const lines = linesOf(slot);
    return !(Array.isArray(lines) && lines.length === 0) || Object.keys(extra(slot)).length > 0;
};
const itemSlot = (prev, name) => ({ name: name ?? plain(prev).name ?? '', lines: linesOf(prev), ...extra(prev) });

/** The rewards that get a slot, in view order: 함순이, then 장비. */
function slotRewards(rewards) {
    return ['ship', 'equip'].flatMap(kind => rewards.filter(r => r.kind === kind));
}

/** Notes with a slot for every banner and reward in `data`, keeping what was written. */
export function scaffoldRemasterNotes(notes, data) {
    const old = plain(notes?.banners);
    const banners = {};
    const keptItems = (prev, skip) => Object.fromEntries(Object.entries(plain(prev.items))
        .filter(([key, slot]) => !skip.has(key) && holdsText(slot))
        .map(([key, slot]) => [key, itemSlot(slot)]));

    for (const banner of sortBanners(data.banners)) {
        const prev = plain(old[banner.id]);
        const items = {};
        for (const reward of slotRewards(banner.rewards)) {
            const key = itemKey(reward);
            items[key] = itemSlot(prev.items?.[key], reward.name);
        }
        Object.assign(items, keptItems(prev, new Set(Object.keys(items))));
        banners[banner.id] = { name: banner.name, lines: prev.lines ?? [], items, ...extra(prev) };
    }
    for (const [id, entry] of Object.entries(old)) {
        if (id in banners) continue;
        const items = keptItems(plain(entry), new Set());
        if (!holdsText(entry) && !Object.keys(items).length) continue;
        banners[id] = { name: plain(entry).name ?? '', lines: plain(entry).lines ?? [], items, ...extra(entry) };
    }
    return { timelineRows: notes?.timelineRows ?? [], banners };
}

/** JSON, with arrays spaced the way they're typed by hand: ["a", "b"]. */
const j = v => (Array.isArray(v) ? `[${v.map(x => JSON.stringify(x)).join(', ')}]` : JSON.stringify(v));
const pad = n => ' '.repeat(n);
const inline = slot => `{ ${Object.entries(slot).map(([k, v]) => `${j(k)}: ${j(v)}`).join(', ')} }`;

/** The notes file text: one banner field per line, one item slot per line. */
export function formatRemasterNotes(notes) {
    const banners = Object.entries(notes.banners).map(([id, entry]) => {
        const { items = {}, ...fields } = entry;
        const body = Object.entries(fields).map(([k, v]) => `${pad(12)}${j(k)}: ${j(v)},`);
        const rows = Object.entries(items)
            .map(([k, v]) => `${pad(16)}${j(k)}: ${Object.keys(plain(v)).length ? inline(v) : j(v)}`);
        body.push(rows.length
            ? `${pad(12)}"items": {\n${rows.join(',\n')}\n${pad(12)}}`
            : `${pad(12)}"items": {}`);
        return `${pad(8)}${j(id)}: {\n${body.join('\n')}\n${pad(8)}}`;
    });
    return ['{',
        `${pad(4)}"timelineRows": ${j(notes.timelineRows)},`,
        `${pad(4)}"banners": {`,
        banners.join(',\n'),
        `${pad(4)}}`,
        '}'].join('\n') + '\n';
}

function main() {
    const before = readFileSync(NOTES_FILE, 'utf8');
    const data = JSON.parse(readFileSync(BANNERS_FILE, 'utf8'));
    const notes = scaffoldRemasterNotes(JSON.parse(before), data);
    const text = formatRemasterNotes(notes);
    if (text === before) {
        console.log('remaster notes: already up to date');
        return;
    }
    writeFileSync(NOTES_FILE, text);
    console.log(`remaster notes: wrote ${Object.keys(notes.banners).length} banners to src/data/remaster_banner_notes.json`);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
