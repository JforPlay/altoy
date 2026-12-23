/**
 * shipgirl-info.stats.js
 * Pure stat math for the 능력치 계산기: base table pick, 개조 node gating, final value.
 *
 * Mirrors ship.lua getShipProperties / getProperties:
 *   calcFloor((기본 + 성장 × (Lv−1)/1000 + 강화) × 호감도 + Σ 개조 노드)
 * The 개조 bonus is added after affinity, so affinity never scales it.
 */

/** transform_data_template effect key → ship stat key; the rest share one name. */
const EFFECT_TO_STAT = {
    durability: 'health', cannon: 'firepower', antiaircraft: 'antiair', air: 'aviation',
    hit: 'accuracy', dodge: 'evasion', antisub: 'asw',
};

const UNAFFECTED_STATS = new Set(['speed', 'luck']);

/** 한계돌파 3: the last own rung, and what the final 개조 node of every ship needs. */
const MAX_RUNG = 3;

/**
 * Which 개조 nodes a ship at this level / 한계돌파 can have, and what they give.
 *
 * Nodes unlock on `level` and `star` (shipremouldlayer.lua canRemould). Every retrofit
 * tops out at exactly max stars, so a node's rung is counted down from its ship's
 * highest `star`. The hull moves to its 改 table only with the 근대화 node; the 안샨-class
 * 후열 form is a further switch node with its own level. Those switches grant no stats
 * and are not counted.
 *
 * @param {Object} ship ship_info_data entry with a `retrofit`
 * @param {Array|null} nodes retrofit_map entry's nodes; null (not loaded) treats the
 *   retrofit as one step available at 한계돌파 3
 * @param {{rung:number, level:number, rear?:boolean}} at
 * @returns {{bonus:Object<string,number>, done:number, total:number, level:number,
 *   complete:boolean, formKey:string|null, rearLevel:number|null}} `formKey` is the 改
 *   table once reached; `level` what the full retrofit needs
 */
export function resolveRetrofit(ship, nodes, { rung, level, rear = false }) {
    if (!nodes || !nodes.length) {
        const complete = rung >= MAX_RUNG;
        return { bonus: complete ? ship.retrofit.bonus || {} : {}, done: 0, total: 0, level: 0,
            complete, formKey: complete ? String(ship.retrofit.id) : null, rearLevel: null };
    }

    const maxStar = Math.max(...nodes.map((n) => n.star));
    const open = (n) => n.level <= level && MAX_RUNG - (maxStar - n.star) <= rung;
    const remodels = nodes.filter((n) => n.kind === 'modernization');
    const isSwitch = (n) => remodels.includes(n) && n.requires.some((id) => remodels.some((m) => m.id === id));
    const steps = nodes.filter((n) => !isSwitch(n));
    const taken = steps.filter(open);

    const bonus = {};
    for (const node of taken) {
        for (const effect of node.grant.effect || []) {
            for (const [key, value] of Object.entries(effect)) {
                const stat = EFFECT_TO_STAT[key] || key;
                bonus[stat] = (bonus[stat] || 0) + value;
            }
        }
    }

    const rearNode = remodels.find((n) => isSwitch(n) && n.grant.shipChange?.[1] !== ship.retrofit.id);
    let formKey = null;
    if (taken.some((n) => n.kind === 'modernization')) {
        formKey = String(rear && rearNode && open(rearNode) ? rearNode.grant.shipChange[1] : ship.retrofit.id);
    }
    return {
        bonus, done: taken.length, total: steps.length,
        level: Math.max(...steps.map((n) => n.level)),
        complete: taken.length === steps.length,
        formKey, rearLevel: rearNode ? rearNode.level : null,
    };
}

/**
 * Every stat's parts and final value for one calculator state.
 * @param {Object} ship ship_info_data entry
 * @param {{tableKey:string, level:number, affinity:number, enhanced:boolean,
 *   retrofit:Object|null}} opts `tableKey` is the 한계돌파 table; `retrofit` a
 *   resolveRetrofit result, or null with 개조 off
 * @returns {Object<string,{base:number,growth:number,enhance:number,retrofit:number,total:number}>}
 */
export function computeStats(ship, { tableKey, level, affinity, enhanced, retrofit }) {
    const key = retrofit?.formKey && ship.base[retrofit.formKey] ? retrofit.formKey : tableKey;
    const out = {};
    for (const [stat, value] of Object.entries(ship.base[key] || {})) {
        const base = value || 0;
        const growth = ship.growth[key]?.[stat] || 0;
        const enhance = (enhanced && ship.enhance?.[stat]) || 0;
        const added = retrofit?.bonus[stat] || 0;
        const scale = UNAFFECTED_STATS.has(stat) ? 1 : affinity;
        out[stat] = {
            base, growth, enhance, retrofit: added,
            // The epsilon is the game's own calcFloor (mathssupport.lua).
            total: Math.floor((base + growth * (level - 1) / 1000 + enhance) * scale + added + 1e-9),
        };
    }
    return out;
}
