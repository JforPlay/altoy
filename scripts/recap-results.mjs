/**
 * recap-results.mjs — count a CLOSED 한해 돌아보기 poll, once, into a totals-only results file.
 *
 *   node scripts/recap-results.mjs <year> [--sheet "<response sheet link>"]
 *
 * Downloads the form's response sheet (CSV export) and the live form's question list (its public
 * viewform page), counts, and writes src/data/recap/recap_<year>_results.json: votes per candidate
 * code, voters per question, the choice / rating questions' option counts, responses per day.
 * Written answers and individual responses are never copied.
 *
 * Run it once, after the poll closes (the page shows no interim count — user decision; until then its
 * 투표 결과 tab shows a waiting note). Delete any test responses in the sheet first. To publish: add the
 * year to RESULT_YEARS (public/js/skin/recap.model.js) and its MAPPINGS line (scripts/sync-data.mjs),
 * then `npm run data:sync`, commit, deploy. No version bump (the page reads it with plain fetchJSON).
 *
 * - The sheet link is NOT committed (anyone with it can read every answer): pass it once with
 *   --sheet; it is remembered in the git-ignored scripts/recap-results.local.json.
 * - Needs the snapshot's `form` block, so run the final count BEFORE `recap-snapshot.mjs --form none`.
 * - Sheet columns are matched to form questions by title (the sheet reorders its columns when the
 *   form is reordered); candidate questions are recognised by their option codes ("U03 모스크바").
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeRomanNumerals } from '../public/js/utils.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOCAL = join(ROOT, 'scripts', 'recap-results.local.json');
const CODE = /^([A-Z])\d{2} /;
// Google Forms item types worth counting; 0 / 1 (written answers) and the rest are never read.
const KIND = { 2: 'choice', 3: 'choice', 4: 'choice', 5: 'scale', 18: 'scale' };
const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

/** RFC 4180 CSV → rows (quoted commas, "" escapes, newlines inside quotes, CRLF). */
export function parseCsv(text) {
    const rows = [];
    let row = [];
    let f = '';
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (c !== '"') f += c;
            else if (text[i + 1] === '"') { f += '"'; i++; } else quoted = false;
        } else if (c === '"') quoted = true;
        else if (c === ',') { row.push(f); f = ''; }
        else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
        else if (c !== '\r') f += c;
    }
    if (f || row.length) { row.push(f); rows.push(row); }
    return rows;
}

/** The answerable questions of a public form page: [{ title, type, options[] }] in form order. */
export function readForm(html) {
    const m = String(html).match(/FB_PUBLIC_LOAD_DATA_ = (\[[\s\S]*?\]);<\/script>/);
    if (!m) throw new Error('no FB_PUBLIC_LOAD_DATA_ in the form page (is the form public and open?)');
    return JSON.parse(m[1])[1][1].filter((it) => Array.isArray(it[4]) && it[4].length)
        .map((it) => ({ title: it[1], type: it[3], options: (it[4][0][1] || []).map((o) => o[0]) }));
}

/**
 * One sheet cell → the options it holds. Google joins checkbox answers with ", ", and option names
 * may contain ", " themselves, so known options are matched whole (longest first). Anything else
 * (a typed "기타" answer) is only counted, never returned.
 */
export function splitChoices(cell, options) {
    const byLen = [...options].sort((a, b) => b.length - a.length);
    const values = [];
    let unknown = 0;
    let rest = String(cell || '');
    while (rest) {
        const o = byLen.find((x) => rest === x || rest.startsWith(`${x}, `));
        if (o) { values.push(o); rest = rest.slice(o.length + 2); continue; }
        unknown++;
        const next = Math.min(...byLen.map((x) => { const i = rest.indexOf(`, ${x}`); return i < 0 ? Infinity : i; }));
        rest = Number.isFinite(next) ? rest.slice(next + 2) : '';
    }
    return { values, unknown };
}

/** The response day of a sheet timestamp ("2026. 12. 15 오후 6:58:17" or "12/15/2026 18:58:17"). */
export function stampDate(s) {
    let m = String(s).match(/(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})/);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    m = String(s).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null;
}

/** A Google Sheets link → the CSV export of the linked tab (gid), else null. */
export function exportUrl(link) {
    const id = String(link || '').match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)/)?.[1];
    if (!id) return null;
    const gid = String(link).match(/[?&#]gid=(\d+)/)?.[1] || '0';
    return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`;
}

/**
 * Count the responses. Candidate questions → `questions[key] = { voters, votes: { code: n } }`
 * (codes the snapshot lacks are dropped with a warning); other choice / rating questions → `extra`,
 * options in form order (`img` when `imgOf(label)` knows the name). Written answers are skipped.
 */
export function tally({ header, rows }, form, { codes, imgOf = () => null, now = new Date().toISOString() }) {
    const warnings = [];
    const col = new Map(header.map((h, i) => [norm(h), i]));
    const stampCol = Math.max(0, header.findIndex((h) => /타임스탬프|timestamp/i.test(h)));
    const days = new Map();
    for (const r of rows) {
        const d = stampDate(r[stampCol]);
        if (d) days.set(d, (days.get(d) || 0) + 1);
    }
    const questions = {};
    const extra = [];
    for (const fq of form) {
        const kind = KIND[fq.type];
        if (!kind) continue;
        const ci = col.get(norm(fq.title));
        if (ci === undefined) { warnings.push(`no sheet column for "${norm(fq.title)}"`); continue; }
        const n = new Map(fq.options.map((o) => [o, 0]));
        let voters = 0;
        let other = 0;
        for (const r of rows) {
            const { values, unknown } = splitChoices(r[ci], fq.options);
            if (values.length || unknown) voters++;
            other += unknown;
            for (const v of values) n.set(v, n.get(v) + 1);
        }
        const letters = new Set(fq.options.map((o) => o.match(CODE)?.[1]));
        const key = letters.size === 1 && !letters.has(undefined) ? [...letters][0] : null;
        if (key) {
            const votes = {};
            for (const [o, c] of n) {
                if (!c) continue;
                const code = o.slice(0, 3);
                if (codes.has(code)) votes[code] = c; else warnings.push(`${code} is not in the snapshot — ${c} vote(s) dropped`);
            }
            questions[key] = { voters, votes };
        } else {
            extra.push({
                title: norm(fq.title), kind, voters, other,
                options: fq.options.map((label) => { const img = imgOf(label); return { label, n: n.get(label), ...(img && { img }) }; }),
            });
        }
    }
    return { results: { updated: now, responses: rows.length, days: [...days].sort(), questions, extra }, warnings };
}

async function main() {
    const args = process.argv.slice(2);
    const year = Number(args[0]);
    const snapPath = join(ROOT, `src/data/recap/recap_${year}.json`);
    if (!existsSync(snapPath)) {
        console.error('usage: node scripts/recap-results.mjs <year> [--sheet "<response sheet link>"]');
        process.exit(1);
    }
    const snap = JSON.parse(readFileSync(snapPath, 'utf8'));
    if (!snap.form) {
        console.error(`[recap-results] ${year} has no form block — the final count must run before --form none.`);
        process.exit(1);
    }
    const local = existsSync(LOCAL) ? JSON.parse(readFileSync(LOCAL, 'utf8')) : {};
    const si = args.indexOf('--sheet');
    if (si >= 0) {
        local[year] = args[si + 1];
        writeFileSync(LOCAL, `${JSON.stringify(local, null, 2)}\n`);
    }
    const csvUrl = exportUrl(local[year]);
    if (!csvUrl) {
        console.error(`[recap-results] no sheet link for ${year}: pass --sheet "<response sheet link>" once.`);
        process.exit(1);
    }
    const get = async (url) => {
        const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (!r.ok) throw new Error(`HTTP ${r.status} for ${url.split('?')[0]}`);
        return r.text();
    };
    const [html, csv] = await Promise.all([get(snap.form.url), get(csvUrl)]);
    if (/^\s*<(!doctype|html)/i.test(csv)) throw new Error('the sheet did not export as CSV — is it shared as "anyone with the link"?');
    const [header, ...rows] = parseCsv(csv);

    const lite = JSON.parse(readFileSync(join(ROOT, 'public/data/ship_info_lite.json'), 'utf8'));
    const shipyard = new Map(lite.map((s) => [normalizeRomanNumerals(s.name), s.shipyard]));
    const codes = new Set([...snap.ships, ...snap.skins].map((x) => x.num).filter(Boolean));
    const { results, warnings } = tally({ header, rows: rows.filter((r) => r.some(Boolean)) }, readForm(html), {
        codes, imgOf: (label) => shipyard.get(normalizeRomanNumerals(label.trim())) || null,
    });
    warnings.forEach((w) => console.warn(`[recap-results] ${w}`));
    const out = join(ROOT, `src/data/recap/recap_${year}_results.json`);
    writeFileSync(out, `${JSON.stringify({ year, ...results }, null, 1)}\n`);
    const per = snap.questions.map((q) => `${q.key} ${results.questions[q.key]?.voters ?? '-'}`).join(' · ');
    console.error(`[recap-results] ${year}: ${results.responses} responses (voters per question: ${per})\n  wrote ${out}\n  next: add ${year} to RESULT_YEARS (recap.model.js) and a MAPPINGS line for this file (sync-data.mjs), then npm run data:sync, commit, deploy`);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main().catch((err) => { console.error(`[recap-results] ${err.message}`); process.exit(1); });
