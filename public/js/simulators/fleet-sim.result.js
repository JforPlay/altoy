/**
 * Fleet Build Simulator — result drawer builders.
 * Pure result → HTML string (node-tested); fleet-sim.ui.js owns the async sim and
 * decides which container each string lands in.
 */

import { escapeHtml } from '../utils.js';
import { ARMOR_PRESETS, BATTLE_START_DELAY } from '../engine/damage/index.js';

/** Format number with thousands separators, rounded to nearest integer. */
export const fmt = (n) => Math.round(n).toLocaleString('en-US');

const KINDS = [
    { key: 'equip', label: '장비' },
    { key: 'barrage', label: '탄막' },
    { key: 'dot', label: '지속 피해' },
];

/**
 * Split a ship's DPS by where it comes from. A row with a cadence came from a skill;
 * of those, only a 지속 피해 row has no hit rate (it lands with the bullet that lit it).
 */
export function damageByKind(perWeapon) {
    const out = { equip: 0, barrage: 0, dot: 0 };
    for (const w of perWeapon || []) {
        if (w.excluded) continue;
        out[w.cadence ? (w.hitRate == null ? 'dot' : 'barrage') : 'equip'] += w.dps;
    }
    return out;
}

/** DPS that empties `hp` before the limit, over the time the fleet can actually fire. */
export function requiredDps(hp, limit) {
    const firing = limit - BATTLE_START_DELAY;
    return hp > 0 && firing > 0 ? hp / firing : null;
}

/** The clear verdict in display terms, or null when the target carries no 내구. */
export function verdictOf(result, limit) {
    const cc = result.clearCheck;
    const hp = result.target?.hp;
    if (!cc || !(hp > 0)) return null;
    return {
        clears: !!cc.clears,
        text: cc.clears ? `${cc.ttkSeconds.toFixed(1)}초에 클리어` : `${limit}초 내 미클리어`,
        short: cc.clears ? '클리어' : '미클리어',
        // Floored: 99.7% must not read as a full bar beside 미클리어.
        pct: cc.clears ? 100 : Math.max(0, Math.min(99, Math.floor((result.total / hp) * 100))),
        left: cc.clears ? 0 : cc.hpRemaining,
    };
}

/** Stacked 장비 / 탄막 / 지속 피해 bar, scaled to the fleet's top DPS. */
export function kindBarHTML(shipResult, maxDps) {
    const kinds = damageByKind(shipResult?.perWeapon);
    const parts = KINDS.filter(({ key }) => kinds[key] > 0);
    const label = parts.map(({ key, label: l }) => `${l} ${fmt(kinds[key])}`).join(' · ');
    const segs = maxDps > 0 ? parts.map(({ key }) =>
        `<i class="dps-seg dps-seg--${key}" style="width:${((kinds[key] / maxDps) * 100).toFixed(2)}%"></i>`).join('') : '';
    return `<span class="dps-bar" role="img" aria-label="${label || '피해 없음'}" title="${label}">${segs}</span>`;
}

export const maxDpsOf = (result) => Math.max(0, ...(result?.perShip || []).map((s) => s.dps));

const LEGEND = `<span class="dps-legend">${KINDS.map(({ key, label }) =>
    `<span><i class="dps-seg--${key}"></i>${label}</span>`).join('')}</span>`;

const portraitHTML = (url, cls) => (url
    ? `<img class="${cls}" src="${escapeHtml(url)}" alt="" />`
    : `<span class="${cls} ${cls}--none material-symbols-outlined" aria-hidden="true">crisis_alert</span>`);

/** Closed strip (desktop) and bottom bar (phone) — one markup, two layouts. */
export function buildStripHTML({ result, limit, bossName, bossPortrait }) {
    const v = verdictOf(result, limit);
    const tier = result.target?.tier != null ? ` T${result.target.tier}` : '';
    const sub = `${bossName}${tier}${v && !v.clears ? ` · 잔여 ${fmt(v.left)}` : ''}`;
    return `
        ${portraitHTML(bossPortrait, 'fs-strip-boss')}
        ${v ? `<strong class="fs-strip-verdict ${v.clears ? 'is-clear' : 'is-fail'}"><span class="fs-short">${v.short}</span><span class="fs-long">${escapeHtml(v.text)}</span></strong>
        <span class="fs-strip-bar" style="--pct:${v.pct}%"><i></i></span>
        <span class="fs-strip-pct">${v.pct}%</span>` : ''}
        <span class="fs-strip-dps"><strong>${fmt(result.dps)}</strong> <span>DPS</span></span>
        <span class="fs-strip-sub">${escapeHtml(sub)}</span>`;
}

/**
 * Main drawer body: target, verdict, fleet figures, per-ship bars, armor compare.
 * @param {object} p
 * @param {(ref:number) => {name:string, portrait:string}} p.shipInfo
 * @param {Array<{tier:number}>} p.tiers  the META boss's selectable tiers ([] for presets)
 */
export function buildPanelHTML({ result, compare, limit, bossName, bossPortrait, tiers, activeTier, shipInfo }) {
    const target = result.target || {};
    const tierSelect = tiers.length > 1
        ? `<span class="select-wrap"><select class="dmg-tier-select" data-action="dmg-tier" aria-label="난이도 티어">${tiers.map((t) =>
            `<option value="${t.tier}"${t.tier === activeTier ? ' selected' : ''}>T${t.tier}</option>`).join('')}</select></span>`
        : '';

    // A META boss's own always-on 받는 피해 skill is already inside every number
    // below, so it is named here rather than left as an invisible multiplier —
    // 요크타운's -60% otherwise reads as the fleet being bad.
    // The burn debuff half is split back out: it is already inside target.injureRatio
    // but it is the FLEET's doing, and labelling it 보스 스킬 would say the opposite.
    const fromDots = target.injureFromDots || 0;
    const injure = (target.injureRatio || 0) - fromDots;
    // Every number here goes through the weapon armor-mod (damageType[armorType-1]),
    // so 장갑 decides which weapons are worth bringing more than 회피/대공 do.
    const armor = ['경장', '중형', '중장'][(target.armorType || 0) - 1] || '';
    const chips = [
        armor ? `<span class="badge badge--neutral">${armor}</span>` : '',
        injure ? `<span class="dmg-target-injure${injure < 0 ? ' is-resist' : ''}" title="보스 스킬 · 받는 피해">보스 스킬 ${injure > 0 ? '+' : ''}${Math.round(injure * 100)}%</span>` : '',
        fromDots ? `<span class="dmg-target-injure" title="지속 피해 · 받는 피해">지속 피해 +${Math.round(fromDots * 100)}%</span>` : '',
    ].join('');

    const v = verdictOf(result, limit);
    const verdict = v ? `
        <div class="dmg-verdict">
            <strong class="dmg-verdict-text ${v.clears ? 'is-clear' : 'is-fail'}">${escapeHtml(v.text)}</strong>
            <span class="dmg-hpbar" role="img" aria-label="보스 내구의 ${v.pct}%"><i style="width:${v.pct}%"></i></span>
            <div class="dmg-verdict-sub">
                <span title="${escapeHtml(result.window.toFixed(1))}초 동안의 누적 피해 (전투 시작 ${BATTLE_START_DELAY}초 제외, 보스 격파 시 격파 시점까지)">누적 ${fmt(result.total)} (${v.pct}%)</span>
                <span>${v.clears ? `제한 ${escapeHtml(String(limit))}초` : `잔여 ${fmt(v.left)}`}</span>
            </div>
        </div>` : '';

    const need = requiredDps(target.hp, limit);
    const figures = `
        <div class="dmg-figures">
            <div><span class="dmg-fig-label">함대 DPS</span><strong class="dmg-fig-value">${fmt(result.dps)}</strong></div>
            ${need ? `<div><span class="dmg-fig-label" title="내구 ÷ 발사 가능 시간 (제한 시간 − ${BATTLE_START_DELAY}초)">클리어 필요 DPS</span><span class="dmg-fig-value is-need">${fmt(need)}</span></div>` : ''}
        </div>`;

    const max = maxDpsOf(result);
    const rows = [...result.perShip].sort((a, b) => b.dps - a.dps).map((s) => {
        const { name, portrait } = shipInfo(s.ref);
        return `<div class="dmg-ship-row" title="일격 ${fmt(s.oneShotExpected)} · 누적 ${fmt(s.total)}">
            <img class="dmg-ship-portrait" src="${escapeHtml(portrait)}" alt="" />
            <span class="dmg-ship-main"><span class="dmg-ship-name">${escapeHtml(name)}</span>${kindBarHTML(s, max)}</span>
            <strong class="dmg-dps">${fmt(s.dps)}</strong>
        </div>`;
    }).join('');

    const cells = compare.map(([key, r]) => (r
        ? `<span class="dmg-cmp-cell"><em>${escapeHtml(ARMOR_PRESETS[key].shipClass)}</em><strong>${fmt(r.dps)}</strong></span>` : '')).join('');

    return `
        <div class="dmg-panel">
            <div class="dmg-target">
                ${portraitHTML(bossPortrait, 'dmg-target-portrait')}
                <div class="dmg-target-main">
                    <span class="dmg-target-name">${escapeHtml(bossName)}</span>
                    <div class="dmg-target-select">
                        ${tierSelect}
                        <button type="button" class="btn btn-sm btn-secondary" data-action="dmg-open-picker">변경</button>
                    </div>
                </div>
            </div>
            ${target.bossMissing ? '<div class="dmg-missing-note">저장된 보스 데이터를 찾을 수 없어 기본 타겟으로 계산했습니다.</div>' : ''}
            ${chips ? `<div class="dmg-chips">${chips}</div>` : ''}
            ${verdict}
            ${figures}
            <div class="dmg-ship-list">
                <div class="dmg-list-head"><h3>함순이별 DPS</h3>${LEGEND}</div>
                ${rows}
            </div>
            ${cells ? `<div class="dmg-compare" role="group" aria-label="장갑별 DPS" title="같은 편성의 장갑별 DPS (아비터 기준)">${cells}</div>` : ''}
        </div>`;
}

/** 타겟 조건: time limit, 난이도/적응 (presets only) and the editable enemy stats. */
export function buildConditionsHTML(tgt, target) {
    const seg = (action, attr, current, options) => `<div class="btn-group">${options.map(([v, label]) =>
        `<button type="button" class="btn btn-secondary btn-sm dmg-adapt-btn${v === current ? ' is-active' : ''}" data-action="${action}" data-${attr}="${v}" aria-pressed="${v === current}">${label}</button>`).join('')}</div>`;
    // A META boss has neither; its tier select is the equivalent.
    const adaptRow = tgt.kind === 'meta' ? '' : `<div class="dmg-adapt-row">
        ${seg('dmg-difficulty', 'difficulty', tgt.difficulty || 'hard', [['hard', '하드'], ['normal', '일반']])}
        ${seg('dmg-adapt', 'adapt', tgt.adapt, [['base', '기본'], ['noAdapt', '무적응'], ['full', '완전적응']])}</div>`;

    // The placeholder carries the value in use when the field is blank. `target` has
    // already resolved every default, so it IS what the sim just used.
    const ov = tgt.overrides || {};
    const fields = [['hp', '내구'], ['level', '레벨'], ['evasion', '회피'], ['antiAir', '대공'], ['armorReduce', '경감']]
        .map(([k, label]) => {
            const shown = target && target[k] != null ? fmt(target[k]) : '기본';
            return `<label class="dmg-edit-label">${label}<input class="dmg-edit-input" type="number" data-action="dmg-edit" data-field="${k}" value="${escapeHtml(String(ov[k] ?? ''))}" placeholder="${escapeHtml(shown)}" /></label>`;
        }).join('');

    return `${adaptRow}<div class="dmg-edit-row">
        <label class="dmg-edit-label">제한 시간<input class="dmg-edit-input" type="number" min="10" max="600" step="10" data-action="dmg-window" aria-label="제한 시간(초)" value="${escapeHtml(String(tgt.window))}" /></label>
        ${fields}</div>`;
}

/** Collapsed-row summary for 타겟 조건. */
export function conditionsSummary(tgt, target) {
    return [`${tgt.window}초`,
        target?.evasion != null ? `회피 ${fmt(target.evasion)}` : '',
        target?.antiAir != null ? `대공 ${fmt(target.antiAir)}` : ''].filter(Boolean).join(' · ');
}

/** Everything the total leaves out, as text lines. Disclosed rather than guessed at. */
export function excludedItems(result, shipName) {
    const items = [];
    const boss = result.target?.unmodeledBuffs || 0;
    if (boss) items.push(`조건부로 발동하는 보스 스킬 ${boss}개`);
    for (const s of result.perShip) {
        const what = [
            s.unmodeledBarrages ? `발동 조건 미구현 탄막 ${s.unmodeledBarrages}개` : '',
            s.inactiveBarrages ? `발동하지 않는 탄막 ${s.inactiveBarrages}개` : '',
            s.unmodeledDots ? `지속 피해 ${s.unmodeledDots}개` : '',
            s.perWeapon.some((w) => w.excluded) ? '사거리 밖 부포' : '',
        ].filter(Boolean);
        if (what.length) items.push(`${shipName(s.ref)} · ${what.join(', ')}`);
    }
    return items;
}
