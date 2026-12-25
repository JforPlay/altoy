import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { tier, parseFormLink } from '../public/js/skin/recap.model.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const isMeta = (s) => s.name.includes('META');
const isPaidMotion = (s) => s.price && ['듀얼', 'L2D+', 'L2D'].includes(tier(s));
const isPetit = (s) => ['특수 쁘띠모션', '쁘띠모션'].includes(tier(s));
const isCollab = (s) => COLLAB.has(s.faction);

const YEARS = {
    2026: {
        start: '2025-12-31', // 「창공에 울리는 소리」 (렉싱턴Ⅱ, 윌리엄 D 포터)
        title: '룽섭 1년 돌아보기',
        passIds: ['401472', '702013'],
        questions: [
            { key: 'U', group: '신규 함순이', name: 'UR', pick: 3, from: 'ships', filter: (s) => !isCollab(s) && s.rarity === 'UR' && !isMeta(s) },
            { key: 'S', group: '신규 함순이', name: 'SSR · SR', pick: 5, required: true, from: 'ships', filter: (s) => !isCollab(s) && !isMeta(s) && s.rarity !== 'UR' },
            { key: 'M', group: '신규 함순이', name: 'META', pick: 3, from: 'ships', filter: isMeta },
            { key: 'C', group: '신규 함순이', name: '콜라보 함순이', pick: 3, from: 'ships', filter: isCollab },
            { key: 'L', group: '스킨', name: '듀얼 · L2D+ · L2D', pick: 5, required: true, from: 'skins', filter: (s) => !isCollab(s) && isPaidMotion(s) },
            { key: 'P', group: '스킨', name: '특수 쁘띠모션 · 쁘띠모션', pick: 5, required: true, from: 'skins', filter: (s) => !isCollab(s) && s.price && isPetit(s) },
            { key: 'N', group: '스킨', name: '일반', pick: 5, required: true, from: 'skins', filter: (s) => !isCollab(s) && s.price && tier(s) === '일반' },
            { key: 'F', group: '스킨', name: '시즌 패스 · 서약 · 배포', pick: 3, from: 'skins', filter: (s) => !isCollab(s) && !s.price },
            { key: 'K', group: '스킨', name: '콜라보 스킨', pick: 3, from: 'skins', filter: isCollab },
        ],
    },
};

const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const COLLAB = new Set(Object.entries(readJson('public/data/mapping/nationality_mapping.json'))
    .filter(([k]) => Number(k) >= 100).map(([, v]) => v.name));
const iso = (d) => {
    const m = String(d).match(/(\d{4})\.\s*(\d+)\.\s*(\d+)/);
    return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null;
};

function build(year, cfg) {
    const dates = readJson('public/data/skin/skin_release_dates.json');
    const rows = readJson('public/data/skin/skin_voiceline_data.json');
    const lite = readJson('public/data/ship_info_lite.json');
    const nat = readJson('public/data/mapping/nationality_mapping.json');
    const types = readJson('public/data/mapping/ship_type_mapping.json');
    const timeline = readJson('src/data/kr_event_timeline.json');
    const { start } = cfg;

    const allEvents = timeline.map((e) => ({
        name: e['이벤트명'], kind: e['분류'], rerun: e['복각여부'] || '', link: e['링크'] || null,
        date: iso(e['날짜']), ships: String(e['함순이'] || '').split(',').map((s) => s.trim()).filter(Boolean),
    }));
    const events = allEvents.filter((e) => e.date >= start && !['복각', '상시편입'].includes(e.rerun) && !/복각|상시편입/.test(e.name));
    // A skin can't be pinned to one event, so it carries every event of its update day.
    const eventOnDate = (d) => events.filter((e) => e.date === d).map((e) => e.name).join(' · ') || null;
    const inRange = (id) => /^\d{4}-\d{2}-\d{2}$/.test(dates[id] || '') && dates[id] >= start;
    const byGid = new Map(lite.map((s) => [String(s.gid), s]));
    const faction = (ship) => nat[ship?.nationality]?.name || '기타';

    const ships = lite.filter((s) => inRange(String(s.gid * 10))).map((s) => {
        const id = String(s.gid * 10);
        const ev = events.find((e) => e.ships.includes(s.name));
        return {
            kind: 'ship', id, gid: s.gid, name: s.name, rarity: s.rarity, date: dates[id],
            type: types[s.type]?.type_name || '?', faction: faction(s), event: ev?.name || eventOnDate(dates[id]), img: s.shipyard,
        };
    }).sort((a, b) => a.date.localeCompare(b.date) || a.gid - b.gid);

    const rawSkins = rows.filter((r) => inRange(String(r['클뜯 id'])) && r['스킨 타입 - 한글']).map((r) => {
        const id = String(r['클뜯 id']);
        const gid = Number(r['클뜯 함순이 id']);
        const ship = byGid.get(String(gid));
        // Trimmed: Forms collapses stray spaces ('시나노 '), and option text must match exactly.
        const rowChar = String(r['함순이 이름'] || '').trim();
        const full = String(r['한글 함순이 + 스킨 이름'] || '').trim();
        return {
            kind: 'skin', id, gid, rowChar,
            char: ship?.name || rowChar,
            name: full.startsWith(rowChar) ? full.slice(rowChar.length).trim() : full, full,
            type: r['스킨 타입 - 한글'],
            tags: String(r['스킨 태그'] || '').split(',').map((t) => t.trim()).filter((t) => t && !/^\d+$/.test(t)),
            rarity: ship?.rarity || r['레어도'], faction: faction(ship),
            price: r['재화'] || 0, date: dates[id], event: eventOnDate(dates[id]), img: r['깔끔한 일러'],
        };
    }).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);

    // 듀얼 forms and (입막음) variants are extra rows of the same purchase ("이름 (듀얼, L2D, 배경)" / "이름 (입막음)"): keep
    // the paid row, union the tags.
    const merged = new Map();
    for (const s of rawSkins) {
        const base = s.name.replace(/\s*\([^)]*\)\s*$/, '');
        const key = `${s.gid}|${base}`;
        const prev = merged.get(key);
        if (!prev) { merged.set(key, { ...s, name: base, variants: [s.id] }); continue; }
        const keep = s.price > prev.price ? { ...s, name: base, variants: prev.variants } : prev;
        keep.tags = [...new Set([...prev.tags, ...s.tags])];
        keep.variants = [...prev.variants, s.id];
        merged.set(key, keep);
    }

    // The skin data has no source field (non-gem skins just have no price), so pass skins come from the
    // timeline's 시즌 패스 entries ("<함순이> 스킨 획득 임무", same day).
    const passByDay = new Set(timeline.filter((e) => e['분류'] === '시즌 패스').flatMap((e) =>
        [...String(e['임무 보상'] || '').matchAll(/([^,]+?)\s*스킨 획득 임무/g)].map((m) => `${iso(e['날짜'])}|${m[1].trim()}`)));
    const skins = [...merged.values()].map((s) => {
        const pass = [s.char, s.rowChar].some((c) => passByDay.has(`${s.date}|${c}`)) || cfg.passIds.includes(s.id);
        return { ...s, src: s.price ? '유료' : pass ? '시즌 패스' : s.type === '서약' ? '서약' : '배포' };
    });

    const pools = { ships, skins: skins.filter((s) => s.type !== '개조') };
    const questions = cfg.questions.map(({ key, group, name, pick, required, from, filter }) => {
        pools[from].filter(filter).forEach((it, i) => { it.num = `${key}${String(i + 1).padStart(2, '0')}`; });
        return { key, group, name, pick, ...(required && { required }) };
    });

    const last = [...ships, ...skins, ...events].map((x) => x.date).sort().at(-1);
    return {
        year, title: cfg.title, range: [start, last], form: null, questions,
        events: events.map(({ name, kind, link, date }) => ({ name, kind, link, date })),
        ships: ships.map(({ kind, ...s }) => s),
        skins: skins.map(({ kind, rowChar, ...s }) => s),
    };
}

function stringify(snap) {
    const val = (v) => (Array.isArray(v)
        ? `[\n${v.map((x) => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]`
        : JSON.stringify(v));
    return `{\n${Object.entries(snap).map(([k, v]) => `  ${JSON.stringify(k)}: ${val(v)}`).join(',\n')}\n}\n`;
}

function printOptions(snap) {
    const title = (it) => ('char' in it ? `${it.char} · ${it.name}` : it.name);
    const all = [...snap.ships, ...snap.skins].filter((it) => it.num);
    snap.questions.forEach((q, i) => {
        const items = all.filter((it) => it.num[0] === q.key).sort((a, b) => a.num.localeCompare(b.num));
        console.log(`## Q${i + 1} ${q.group} · ${q.name} — 후보 ${items.length}, 최대 ${q.pick}개 선택`);
        items.forEach((it) => console.log(`${it.num} ${title(it)}`));
        console.log('');
    });
}

const args = process.argv.slice(2);
const year = Number(args.find((a) => /^\d{4}$/.test(a)));
const cfg = YEARS[year];
if (!cfg) {
    console.error(`usage: node scripts/recap-snapshot.mjs <year> [--force | --form "<link>"|none]  (years: ${Object.keys(YEARS).join(', ')})`);
    process.exit(2);
}
const out = join(ROOT, `src/data/recap/recap_${year}.json`);
const prev = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null;

const formAt = args.indexOf('--form');
if (formAt >= 0) {
    const link = args[formAt + 1];
    if (!prev) { console.error(`[recap-snapshot] no snapshot for ${year} yet: run without --form first.`); process.exit(1); }
    const form = link === 'none' ? null : parseFormLink(link);
    if (link !== 'none' && !form) {
        console.error('[recap-snapshot] not a 양식 미리 작성 link with a candidate ticked (an option starting with a code like "U01 ").');
        process.exit(1);
    }
    writeFileSync(out, stringify({ ...prev, form }));
    const missing = prev.questions.filter((q) => !form?.entries[q.key]).map((q) => q.name);
    console.error(form ? `[recap-snapshot] form stored for ${year}${missing.length ? ` — questions not found in the link: ${missing.join(', ')}` : ''}` : `[recap-snapshot] form cleared for ${year}`);
    process.exit(0);
}

if (prev?.form && !args.includes('--force')) {
    console.error(`[recap-snapshot] ${year} has a form block: its codes are frozen. Pass --force only if the form is rebuilt too.`);
    process.exit(1);
}
const snap = build(year, cfg);
if (prev?.form) snap.form = prev.form;
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, stringify(snap));
printOptions(snap);
console.error(`[recap-snapshot] wrote ${out}: ships ${snap.ships.length}, skins ${snap.skins.length}, events ${snap.events.length}`);
