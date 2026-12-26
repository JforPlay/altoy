'use strict';

/** Game order; `tech_belong` is the key. */
export const TECH_CATEGORIES = { 1: '본부 인증', 2: '채집', 3: '재배', 4: '사육', 5: '요리', 6: '제조' };

const UNLOCK_QUEST = 1;
const UNLOCK_TECH = 3;

/** Every tech with `needs` and `leadsTo` (tech ids) and `quests` (ids), by id. */
export function indexTechs(data) {
    const byId = new Map(Object.values(data).map(tech => {
        const unlocks = Array.isArray(tech.sys_unlock) ? tech.sys_unlock : [];
        const idsOf = (wanted) => unlocks.filter(([type]) => type === wanted).map(([, id]) => id);
        return [tech.id, {
            ...tech,
            cost: tech.formula_id?.cost || [],
            needs: idsOf(UNLOCK_TECH).filter(id => data[id]),
            quests: idsOf(UNLOCK_QUEST),
            leadsTo: []
        }];
    }));
    for (const tech of byId.values()) {
        for (const id of tech.needs) byId.get(id).leadsTo.push(tech.id);
    }
    return byId;
}

/** The unfinished techs that have to come first, at any depth. `done` is the saved `{ id: true }`. */
export function missingBefore(tech, byId, done, found = new Set()) {
    for (const id of tech.needs) {
        if (done[id] || found.has(id)) continue;
        found.add(id);
        missingBefore(byId.get(id), byId, done, found);
    }
    return [...found];
}

/** `done`, `open` (can be researched now) or `locked`. Quests are not tracked, so they do not lock. */
export function techStatus(tech, done) {
    if (done[tech.id]) return 'done';
    return tech.needs.every(id => done[id]) ? 'open' : 'locked';
}

export function filterTechs(techs, { category = 'all', status = 'all', query = '', done = {} } = {}) {
    const needle = query.trim().toLowerCase();
    return techs.filter(tech => (category === 'all' || String(tech.tech_belong) === category)
        && (status === 'all' || (status === 'todo' ? !done[tech.id] : techStatus(tech, done) === status))
        && (!needle || `${tech.tech_name} ${tech.tech_desc}`.toLowerCase().includes(needle)));
}

/** `[[itemId, amount]]` in item order, for the finished techs or for the rest. */
export function resourceTotals(techs, done, isFinished = false) {
    const totals = {};
    for (const tech of techs) {
        if (Boolean(done[tech.id]) !== isFinished) continue;
        for (const [id, amount] of tech.cost) totals[id] = (totals[id] || 0) + amount;
    }
    return Object.entries(totals);
}

export const NODE = { width: 208, height: 48, gapX: 40, gapY: 14 };

/**
 * One category laid out as in the game (`axis`), without its empty columns and rows. A line turns right after the tech
 * it leaves and runs along the row of the one it enters: that keeps it off the nodes in between.
 */
export function layoutTree(techs) {
    const column = (tech) => Math.floor(tech.axis[0]);
    const order = (values) => [...new Set(values)].sort((a, b) => a - b);
    const columns = order(techs.map(column));
    const rows = order(techs.map(tech => tech.axis[1]));
    const nodes = new Map(techs.map(tech => [tech.id, {
        tech,
        x: columns.indexOf(column(tech)) * (NODE.width + NODE.gapX),
        y: rows.indexOf(tech.axis[1]) * (NODE.height + NODE.gapY)
    }]));

    const middle = NODE.height / 2;
    const lines = techs.flatMap(tech => tech.needs.filter(id => nodes.has(id)).map(from => {
        const a = nodes.get(from);
        const b = nodes.get(tech.id);
        const path = a.x === b.x
            ? `M${a.x + NODE.width / 2} ${a.y + middle}V${b.y + middle}`
            : `M${a.x + NODE.width} ${a.y + middle}H${a.x + NODE.width + NODE.gapX / 2}V${b.y + middle}H${b.x}`;
        return { from, to: tech.id, path };
    }));

    return {
        width: columns.length * (NODE.width + NODE.gapX) - NODE.gapX,
        height: rows.length * (NODE.height + NODE.gapY) - NODE.gapY,
        nodes: [...nodes.values()],
        lines
    };
}
