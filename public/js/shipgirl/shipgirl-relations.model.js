/** Keep DOM-free: the data:split builder (scripts/relmap-graph.mjs) scores links with this same code. */

export const SOURCES = ['fleet', 'mention', 'story', 'juus'];
export const SOURCE_COLOR = { fleet: '#e0a030', mention: '#3b82f6', story: '#8b5cf6', juus: '#10b981', class: '#64748b' };
export const SOURCE_LABEL = { fleet: '함대 특수대사', mention: '언급', story: '스토리', juus: 'JUUS', class: '함급' };
export const ALL_ON = { fleet: true, mention: true, story: true, juus: true };

const NATION_HUE = { 1: 210, 2: 262, 3: 340, 4: 12, 5: 48, 6: 140, 7: 188, 8: 300, 9: 90, 96: 28, 97: 0, 98: 0 };

// Mentions cap at 5 so one chatty pair can't dominate.
function terms(l, on) {
    return {
        fleet: on.fleet ? l.f * 3 : 0,
        mention: on.mention ? Math.min(l.m, 5) * 2 : 0,
        story: on.story ? l.sw : 0,
        juus: on.juus ? l.j * 0.5 : 0,
    };
}

export function scoreLink(l, on = ALL_ON) {
    const t = terms(l, on);
    return t.fleet + t.mention + t.story + t.juus;
}

export function dominantSource(l, on = ALL_ON) {
    const t = terms(l, on);
    return SOURCES.reduce((best, s) => (t[s] > t[best] ? s : best), SOURCES[0]);
}

/** Digits are read in Korean (Z23 = 이십삼); a trailing "(μ장비)" doesn't count. */
export function josaWa(word) {
    const last = String(word).trim().replace(/\s*\([^)]*\)$/, '').slice(-1);
    if (/[013678]/.test(last)) return '과';
    const c = last.charCodeAt(0);
    return c >= 0xAC00 && c <= 0xD7A3 && (c - 0xAC00) % 28 ? '과' : '와';
}

export function fleetTrigger(names, need) {
    const list = names.join('·');
    if (need >= names.length) return `${list}${josaWa(names[names.length - 1])} 함께`;
    return `${list} 중 ${need === 1 ? '한 ' : need}명과 함께`;
}

/** 97 / 98 are META / 기타, kept near-grey. */
export function nationColor(nat) {
    if (nat in NATION_HUE) return { hue: NATION_HUE[nat], sat: nat === 97 || nat === 98 ? 5 : 60 };
    return { hue: (nat * 47) % 360, sat: 60 };
}

export function parseGraph(json) {
    const nodes = json.nodes.map(([gid, name, nat, x, y, r, linkCount, province], i) => ({
        i, gid, name, nat, x, y, r, linkCount, province, adj: [], classes: [], mates: new Set(),
    }));
    const links = json.links.map(([a, b, f, m, sw, j, stories], i) => {
        const l = { i, a, b, f, m, sw, j, stories, s: 0, d: 'fleet', vis: false };
        nodes[a].adj.push(l);
        nodes[b].adj.push(l);
        return l;
    });
    const classes = json.classes.map(([kr, tag, members, subs = []]) => {
        const subOf = new Map();
        for (const [name, idxs] of subs) for (const i of idxs) subOf.set(i, { name, size: idxs.length });
        return { kr, tag, members, subOf };
    });
    classes.forEach((c, ci) => {
        for (const m of c.members) {
            nodes[m].classes.push(ci);
            for (const o of c.members) if (o !== m) nodes[m].mates.add(o);
        }
    });
    const nations = json.nations.map(([nat, name, labelX, labelY, count, hull]) => ({ nat, name, labelX, labelY, count, hull }));
    const provinces = json.provinces.map(([cls, nat, labelX, labelY, hull]) => ({ cls, nat, labelX, labelY, hull }));
    const groups = (json.groups ?? []).map(([name, labelX, labelY, hull]) => ({ name, labelX, labelY, hull }));
    const model = { id: json.id, nodes, links, nations, classes, provinces, groups, byGid: new Map(nodes.map((n) => [n.gid, n])) };
    visibleLinks(model, ALL_ON, 0);
    return model;
}

export function visibleLinks(model, on, minScore) {
    const out = [];
    for (const l of model.links) {
        l.s = scoreLink(l, on);
        l.d = dominantSource(l, on);
        l.vis = l.s > 0 && l.s >= minScore;
        if (l.vis) out.push(l);
    }
    return out.sort((x, y) => x.s - y.s);
}

export function resolveDeepLink(model, raw) {
    if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return null;
    return model.byGid.get(Number(raw)) ?? null;
}

export async function loadMatchingEvidence(fetchEvidence, graphId) {
    let ev = await fetchEvidence(false);
    if (ev.id !== graphId) ev = await fetchEvidence(true);
    if (ev.id !== graphId) throw new Error(`relmap evidence stamp ${ev.id} does not match graph ${graphId}`);
    return ev;
}
