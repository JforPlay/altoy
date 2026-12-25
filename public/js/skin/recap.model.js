export const RECAP_YEARS = [2026];
export const RESULT_YEARS = [];

const TIERS = ['듀얼', 'L2D+', 'L2D', '특수 쁘띠모션', '쁘띠모션'];
const CODE = /^[A-Z]\d{2}$/;

export function tier(item) {
    if (item.kind === 'ship') return null;
    return TIERS.find((t) => item.tags.includes(t)) || '일반';
}

export function pickYear(param) {
    const y = Number(param);
    return RECAP_YEARS.includes(y) ? y : Math.max(...RECAP_YEARS);
}

// 'YYYY-MM-DD' parses as UTC midnight, so read it in UTC — local getDay() is a day early west of UTC.
export const weekday = (date) => '일월화수목금토'[new Date(date).getUTCDay()];

export const title = (it) => (it.kind === 'ship' ? it.name : `${it.char} · ${it.name}`);
export const optionText = (it) => `${it.num} ${title(it)}`;

export function prepare(data) {
    // The timeline marks non-events (3D숙소 오픈, 해역 개방) as 'X'.
    const events = data.events.map((e) => ({ ...e, kind: e.kind === 'X' ? '기타' : e.kind }));
    const ships = data.ships.map((s) => ({ ...s, kind: 'ship' }));
    const skins = data.skins.filter((s) => s.type !== '개조').map((s) => ({ ...s, kind: 'skin' }));
    const items = [...ships, ...skins];
    const byCode = new Map(items.filter((it) => it.num).map((it) => [it.num, it]));
    const questions = data.questions.map((q) => ({
        ...q,
        items: items.filter((it) => it.num?.[0] === q.key).sort((a, b) => a.num.localeCompare(b.num)),
    }));
    for (const q of questions) for (const it of q.items) it.q = q;
    const eventsByDay = new Map();
    for (const e of events) eventsByDay.set(e.date, [...(eventsByDay.get(e.date) || []), e]);
    for (const it of items) {
        const day = (eventsByDay.get(it.date) || []).map((e) => `${e.name} ${e.kind}`).join(' ');
        it.text = norm(`${it.name} ${it.char || ''} ${it.full || ''} ${it.type} ${it.faction} ${it.event || ''} ${day}`);
    }
    return { ...data, events, ships, skins, items, questions, byCode, eventsByDay };
}

/**
 * Search normalization: NFKC folds Ⅱ → II and full-width forms, then case and spaces go — so
 * 렉싱턴ii / 렉싱턴II / 렉싱턴Ⅱ all match (normalizeRomanNumerals only folds UPPER-case ASCII).
 */
const norm = (s) => String(s || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();

// scope: which kind a facet describes; picking a value in a one-kind facet hides the other kind.
export const FACETS = [
    { key: 'rarity', label: '레어도', scope: 'all', get: (it) => it.rarity, order: ['UR', 'SSR', 'SR', 'R'] },
    { key: 'faction', label: '진영', scope: 'all', get: (it) => it.faction },
    { key: 'stype', label: '함종', scope: 'ship', get: (it) => it.type },
    { key: 'tier', label: '스킨 등급', scope: 'skin', get: tier, order: [...TIERS, '일반'] },
    { key: 'theme', label: '스킨 테마', scope: 'skin', get: (it) => it.type },
    { key: 'src', label: '스킨 획득', scope: 'skin', get: (it) => it.src, order: ['유료', '시즌 패스', '서약', '배포'] },
    { key: 'evkind', label: '그날의 이벤트 분류', scope: 'all', get: (it, p) => [...new Set((p.eventsByDay.get(it.date) || []).map((e) => e.kind))] },
];

const values = (f, it, p) => [].concat(f.get(it, p) ?? []);
const inScope = (f, it) => f.scope === 'all' || f.scope === it.kind;
function passes(f, it, p, sel) {
    const set = sel[f.key];
    if (!set?.size) return true;
    return inScope(f, it) && values(f, it, p).some((v) => set.has(v));
}

export function filterItems(p, state, pool = p.items) {
    const q = norm(state.q);
    const base = pool.filter((it) => (state.kind === 'all' || state.kind === it.kind) && (!q || it.text.includes(q)));
    const counts = {};
    for (const f of FACETS) {
        const m = new Map();
        for (const it of base) {
            if (!inScope(f, it) || !FACETS.every((g) => g === f || passes(g, it, p, state.sel))) continue;
            for (const v of values(f, it, p)) m.set(v, (m.get(v) || 0) + 1);
        }
        counts[f.key] = m;
    }
    return { items: base.filter((it) => FACETS.every((f) => passes(f, it, p, state.sel))), counts };
}

export function facetValues(p, f) {
    const total = new Map();
    for (const it of p.items) if (inScope(f, it)) for (const v of values(f, it, p)) total.set(v, (total.get(v) || 0) + 1);
    return f.order ? f.order.filter((v) => total.has(v)) : [...total.keys()].sort((a, b) => total.get(b) - total.get(a));
}

export function groupTimeline(items, p) {
    const months = new Map([...new Set(p.items.map((it) => it.date.slice(0, 7)))].sort().map((ym) => [ym, new Map()]));
    const sorted = [...items].sort((a, b) => a.date.localeCompare(b.date) || title(a).localeCompare(title(b), 'ko'));
    for (const it of sorted) {
        const days = months.get(it.date.slice(0, 7));
        if (!days.has(it.date)) days.set(it.date, { date: it.date, events: p.eventsByDay.get(it.date) || [], ships: [], skins: [] });
        days.get(it.date)[`${it.kind}s`].push(it);
    }
    return [...months].map(([ym, days]) => ({ ym, days: [...days.values()] }));
}

export function parsePicks(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out = {};
    for (const [year, codes] of Object.entries(raw)) {
        if (!Array.isArray(codes)) continue;
        const ok = codes.filter((c) => typeof c === 'string' && CODE.test(c));
        if (ok.length) out[year] = ok;
    }
    return out;
}

export const missingRequired = (codes, p) => p.questions.filter((q) => q.required && !codes.some((c) => c[0] === q.key));

export function cleanPicks(codes, p) {
    const out = [];
    for (const c of codes) {
        const it = p.byCode.get(c);
        if (!it || out.includes(c)) continue;
        if (out.filter((o) => o[0] === c[0]).length < it.q.pick) out.push(c);
    }
    return out;
}

export function togglePick(codes, item, p) {
    if (codes.includes(item.num)) return { codes: codes.filter((c) => c !== item.num), refused: false };
    const inQ = codes.filter((c) => p.byCode.get(c)?.q === item.q).length;
    if (inQ >= item.q.pick) return { codes, refused: true };
    return { codes: [...codes, item.num], refused: false };
}

export function prefillUrl(form, codes, p) {
    const params = new URLSearchParams({ usp: 'pp_url' });
    for (const c of codes) {
        const it = p.byCode.get(c);
        const entry = it && form.entries[it.q.key];
        if (entry) params.append(entry, optionText(it));
    }
    return `${form.url}?${params}`;
}

export function parseFormLink(raw) {
    let u;
    try { u = new URL(String(raw).trim()); } catch { return null; }
    if (u.hostname !== 'docs.google.com' || !u.pathname.includes('/forms/')) return null;
    const entries = {};
    for (const [k, v] of u.searchParams) if (/^entry\.\d+$/.test(k) && /^[A-Z]\d{2} /.test(v)) entries[v[0]] = k;
    return Object.keys(entries).length ? { url: `${u.origin}${u.pathname}`, entries } : null;
}

const byVotes = (a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), 'ko');
function rankBy(rows, key) {
    rows.forEach((row, i) => { row.rank = i && row[key] === rows[i - 1][key] ? rows[i - 1].rank : i + 1; });
    return rows;
}

export function rankResults(p, res) {
    return p.questions.map((q) => {
        const r = res.questions?.[q.key] || { voters: 0, votes: {} };
        const rows = q.items.map((it) => ({ it, votes: r.votes[it.num] || 0 }))
            .sort((a, b) => b.votes - a.votes || a.it.num.localeCompare(b.it.num));
        rows.forEach((row) => { row.share = r.voters ? row.votes / r.voters : 0; });
        rankBy(rows, 'votes');
        return { q, voters: r.voters, total: rows.reduce((n, x) => n + x.votes, 0), rows };
    });
}

export function factionVotes(p, res) {
    const sum = new Map();
    for (const r of Object.values(res.questions || {})) {
        for (const [code, n] of Object.entries(r.votes)) {
            const it = p.byCode.get(code);
            if (it) sum.set(it.faction, (sum.get(it.faction) || 0) + n);
        }
    }
    return [...sum].sort(byVotes);
}

export function characterVotes(p, res) {
    const by = new Map();
    for (const r of Object.values(res.questions || {})) {
        for (const [code, n] of Object.entries(r.votes)) {
            const it = p.byCode.get(code);
            if (!it) continue;
            const c = by.get(it.gid) || { gid: it.gid, name: it.kind === 'ship' ? it.name : it.char, ship: 0, skin: 0, img: null, best: -1 };
            if (it.kind === 'ship') { c.ship += n; c.name = it.name; c.img = it.img; c.best = Infinity; } else {
                c.skin += n;
                if (n > c.best) { c.img = it.img; c.best = n; }
            }
            by.set(it.gid, c);
        }
    }
    return rankBy([...by.values()].map(({ best, ...c }) => ({ ...c, total: c.ship + c.skin }))
        .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'ko')), 'total');
}

export function kstStamp(iso) {
    const d = new Date(Date.parse(iso) + 9 * 3600e3);
    const hm = [d.getUTCHours(), d.getUTCMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${hm}`;
}

export function scaleAverage(q) {
    const n = q.options.reduce((s, o) => s + o.n, 0);
    return n ? q.options.reduce((s, o) => s + Number(o.label) * o.n, 0) / n : null;
}
