import { showElement, hideElement, IMG_FALLBACKS, resolveUrl, escapeHtml, renderStatus } from '../utils.js';
import {
    fmt, kindBarHTML, maxDpsOf, buildPanelHTML, buildStripHTML, buildConditionsHTML, conditionsSummary, critLabel,
    excludedItems,
} from './fleet-sim.result.js';
import { configLabel, refreshCardPop, keepFocus } from './fleet-sim.card-menu.js';
import { getShipByGid, getShipForSlot, getEquipById, getEquipIconUrl, getRarityBgUrl, getShipPortraitUrl, getSlotName, getSPWeaponIconUrl, getMetaBoss } from './fleet-sim.data.js';
import {
    DISPLAY_STATS,
    pickVitalStats,
    calculateShipStats,
    calculateFleetTechBonuses,
    resolvePassiveBuffs,
    passiveStates,
    computeHighlights,
    SHIPTYPE_TECH_KEY,
    spRandomRolls,
} from './fleet-sim.calc.js';
import { simulateFleetDamage, effectiveProficiency } from './fleet-sim.damage.js';
import { ARMOR_PRESETS } from '../engine/damage/index.js';
import { SLOT_COUNT } from './fleet-sim.saves.js';

let state;

let cardElements = [];
let summarySection = null;
let techBonusList = null;
let passiveSkillList = null;
let loadingOverlay = null;
let damageResultsEl = null;

const statsCollapsed = new Set(Array.from({ length: SLOT_COUNT }, (_, i) => i));

let _lastDamageResult = null;
let _damageKey = null;

const EQUIP_RARITY_MAP = {
    6: 'ur',
    5: 'ssr',
    4: 'sr',
    3: 'r',
    2: 'n',
};

/** SP weapon rarity is shifted by 1 vs regular equip: 2=R, 3=SR, 4=SSR */
const SP_RARITY_MAP = {
    5: 'ur',
    4: 'ssr',
    3: 'sr',
    2: 'r',
};

export function setup(stateRef) {
    state = stateRef;
    _cacheDOM();
}

export function clearDamageCache() {
    _lastDamageResult = null;
    _damageKey = null;
    _renderToken++;
}

export function toggleStats(slotIndex) {
    if (statsCollapsed.has(slotIndex)) {
        statsCollapsed.delete(slotIndex);
    } else {
        statsCollapsed.add(slotIndex);
    }

    const card = cardElements[slotIndex];
    if (!card) return;

    const toggle = card.querySelector('.stats-toggle');
    const collapsible = card.querySelector('.ship-stats-collapsible');
    if (toggle && collapsible) {
        const isCollapsed = statsCollapsed.has(slotIndex);
        toggle.classList.toggle('collapsed', isCollapsed);
        collapsible.classList.toggle('collapsed', isCollapsed);
        toggle.setAttribute('aria-expanded', String(!isCollapsed));
    }
}

export function renderFleet() {
    const techBonuses = calculateFleetTechBonuses();

    const fleetShips = _renderGroup(0, state.ships, techBonuses, true);
    _renderGroup(6, state.subFleets[state.activeSubFleet], techBonuses, false);
    _renderGroup(9, state.support.slice(0, 3), techBonuses, false);
    _renderGroup(12, state.support.slice(3), techBonuses, false);

    _renderFleetSummary(techBonuses, fleetShips);

    _renderScopeCounts();
    refreshCardPop();

    if (loadingOverlay) {
        hideElement(loadingOverlay);
    }

    const hasAnyShip = fleetShips.some(s => s !== null);
    if (damageResultsEl) {
        if (hasAnyShip) {
            // An alternative takes no part in the damage, so adding one is no reason to run it again.
            const key = JSON.stringify([state.ships, state.damageTarget, techBonuses], (k, v) => (k === 'alt' ? undefined : v));
            if (key === _damageKey) return;
            _damageKey = key;
            renderDamagePanel(damageResultsEl).catch((err) => {
                _damageKey = null;
                console.warn('[fleet-sim] damage panel error:', err);
            });
        } else {
            clearDamageCache();   // an in-flight result must not land on an empty fleet
            _renderEmptyResult();
        }
    }
}

function _renderScopeCounts() {
    const filled = (slots) => slots.filter(Boolean).length;
    const main = document.getElementById('main-count');
    const sub = document.getElementById('sub-count');
    const support = document.getElementById('support-count');
    if (main) main.textContent = `${filled(state.ships)}/6`;
    if (sub) sub.textContent = `${state.subFleets.reduce((n, f) => n + filled(f), 0)}/${state.subFleets.length * 3}`;
    if (support) support.textContent = `${filled(state.support)}/6`;
}

/**
 * With `positional` false each ship passes -1: the 주력/전열/기함 modes then match nobody, and self is matched by
 * gid.
 */
function _renderGroup(offset, slots, techBonuses, positional) {
    const ships = slots.map((s, i) => (s && s.gid ? getShipForSlot(s.gid, offset + i) : null));
    const results = slots.map((slotConfig, i) => (ships[i]
        ? calculateShipStats(slotConfig, techBonuses,
            resolvePassiveBuffs(ships[i], ships, positional ? i : -1, slots, offset === 6), ships[i])
        : null));
    const highlights = computeHighlights(results.map((r) => (r ? r.stats : null)));
    results.forEach((r, i) => _renderCard(offset + i, r, highlights));
    return ships;
}

function _renderCard(slotIndex, calcResult, highlights) {
    const card = cardElements[slotIndex];
    if (!card) return;

    const slotConfig = state.getSlot(slotIndex);

    if (!slotConfig || !slotConfig.gid) {
        _renderEmptyCard(card, slotIndex);
        return;
    }

    const ship = getShipForSlot(slotConfig.gid, slotIndex);
    if (!ship) {
        _renderEmptyCard(card, slotIndex);
        return;
    }

    // Main fleet only: rows are matched by gid, so a ship also placed in 잠수/지원 would borrow its main-fleet
    // rows.
    const shipDmgResult = _lastDamageResult && slotIndex < 6
        ? _resultFor(_lastDamageResult, slotIndex, slotConfig.gid)
        : null;

    _renderPopulatedCard(card, slotIndex, ship, slotConfig, calcResult, highlights, shipDmgResult);
}

function _renderEmptyCard(card, slotIndex) {
    card.className = 'ship-card ship-card--empty';
    card.draggable = false;
    card.dataset.slot = slotIndex;
    card.innerHTML = `
        <button class="ship-card-add" data-action="change-ship" data-slot="${slotIndex}" aria-label="함순이 추가">
            <span class="material-symbols-outlined">add</span>
            <span class="add-label">함순이 추가</span>
        </button>
    `;
}

function _renderPopulatedCard(card, slotIndex, ship, slotConfig, calcResult, highlights, shipDmgResult = null) {
    card.className = 'ship-card';
    card.dataset.slot = slotIndex;
    card.draggable = true;

    const frag = document.createDocumentFragment();
    const wrapper = document.createElement('div');

    const isCollapsed = statsCollapsed.has(slotIndex);
    const html = [
        _buildIdentityHTML(slotIndex, ship, slotConfig, calcResult),
        _buildEquipSlotsHTML(slotIndex, ship, slotConfig),
        _buildFootHTML(slotIndex, calcResult, isCollapsed, shipDmgResult),
        `<div class="ship-stats-collapsible${isCollapsed ? ' collapsed' : ''}"><div class="ship-stats-collapsible-inner">`,
        _buildStatsHTML(slotIndex, calcResult, highlights),
        _buildWeaponBreakdownHTML(shipDmgResult),
        `</div></div>`,
    ].join('');

    wrapper.innerHTML = html;

    while (wrapper.firstChild) {
        frag.appendChild(wrapper.firstChild);
    }

    card.innerHTML = '';
    card.appendChild(frag);

    _setupImageFallbacks(card);
}

function _buildIdentityHTML(slotIndex, ship, slotConfig, calcResult) {
    const typeNation = [_getShipTypeName(ship.type), _getNationalityName(ship.nationality)].filter(Boolean).join(' · ');
    const safeShipName = escapeHtml(ship.name || '');
    const safeTypeNation = escapeHtml(typeNation);
    // ship.rarity is already the rarity.css palette-class suffix (N/R/SR/SSR/UR).
    const rarityGrade = escapeHtml(String(ship.rarity || '').toUpperCase());

    return `
        <div class="ship-card-identity" data-rarity="${rarityGrade}">
            <div class="ship-portrait-wrap">
                <img class="ship-portrait"
                     src="${getShipPortraitUrl(ship.skin_id)}"
                     alt="${safeShipName}"
                     title="함순이 변경"
                     role="button"
                     tabindex="0"
                     data-action="change-ship"
                     data-slot="${slotIndex}"
                     draggable="false"
                     loading="lazy" />
                ${_buildAltShipHTML(slotIndex, slotConfig.alt)}
            </div>
            <div class="ship-identity-main">
                <div class="ship-name-row">
                    ${rarityGrade ? `<span class="rarity-badge rarity-${rarityGrade} ship-rarity-badge">${rarityGrade}</span>` : ''}
                    <div class="ship-name" title="${safeShipName}">${safeShipName}</div>
                    <button type="button" class="btn btn-secondary btn-sm ship-config-btn" popovertarget="card-pop"
                            data-action="open-config" data-slot="${slotIndex}" title="레벨 · 호감도 · 개장 설정">${escapeHtml(configLabel(ship, slotConfig))}</button>
                    <button type="button" class="btn btn-close btn-sm ship-menu-btn" popovertarget="card-pop"
                            data-action="open-menu" data-slot="${slotIndex}" title="장비 코드 · 변경 · 제거" aria-label="${safeShipName} 메뉴">
                        <span class="material-symbols-outlined">more_horiz</span>
                    </button>
                </div>
                <div class="ship-type-nation" title="${safeTypeNation}">${safeTypeNation}</div>
                ${_buildVitalsHTML(calcResult)}
            </div>
        </div>
    `;
}

/** A sibling of the tile it sits on, never a child: that tile is a button itself. */
function _altButtonHTML(attrs, label, images) {
    const text = escapeHtml(label);
    return `<button type="button" class="alt-swap" ${attrs} title="${text} (클릭하면 교체)" aria-label="${text}, 교체">${images}</button>`;
}

function _buildAltShipHTML(slotIndex, alt) {
    const ship = alt && getShipByGid(alt.gid);
    if (!ship) return '';
    return _altButtonHTML(`data-action="swap-ship" data-slot="${slotIndex}"`, `대체 함순이: ${ship.name}`,
        `<img src="${getShipPortraitUrl(ship.skin_id)}" alt="" draggable="false" loading="lazy" />`);
}

function _buildAltEquipHTML(slotIndex, equipIndex, alt) {
    const equip = alt && getEquipById(alt.id);
    if (!equip) return '';
    return _altButtonHTML(`data-action="swap-equip" data-slot="${slotIndex}" data-equip-index="${equipIndex}"`,
        `대체 장비: ${equip.name} +${alt.level || 0}`,
        [getRarityBgUrl(equip.rarity), getEquipIconUrl(equip.icon)].filter(Boolean)
            .map((src) => `<img src="${src}" alt="" draggable="false" loading="lazy" />`).join(''));
}

function _buildEquipSlotsHTML(slotIndex, ship, slotConfig) {
    const equips = slotConfig.equips || [];
    const isRetrofit = slotConfig.retrofit !== false && !!ship.retrofit;
    let slotsHTML = '';

    for (let i = 0; i < 5; i++) {
        const slotHTML = _buildSingleEquipSlotHTML(slotIndex, i, equips[i], ship, isRetrofit);
        const altHTML = _buildAltEquipHTML(slotIndex, i, equips[i]?.alt);
        slotsHTML += altHTML ? `<div class="equip-cell">${slotHTML}${altHTML}</div>` : slotHTML;
    }

    slotsHTML += _buildSPSlotHTML(slotIndex, ship, slotConfig);

    return `<div class="equip-slots-grid">${slotsHTML}</div>`;
}

function _buildSingleEquipSlotHTML(slotIndex, equipIndex, equipConfig, ship, isRetrofit) {
    const slotName = getSlotName(ship, equipIndex, isRetrofit);
    const safeSlotName = escapeHtml(slotName);
    const equip = equipConfig && equipConfig.id ? getEquipById(equipConfig.id) : null;

    if (!equip) {
        return `
            <div class="equip-slot"
                 role="button"
                 tabindex="0"
                 data-action="change-equip"
                 data-slot="${slotIndex}"
                 data-equip-index="${equipIndex}"
                 title="${safeSlotName}">
                <div class="equip-slot-icon-box">
                    <span class="equip-slot-empty"><span class="material-symbols-outlined">add</span></span>
                </div>
                <span class="equip-slot-caption equip-slot-caption--label">${safeSlotName}</span>
            </div>
        `;
    }

    const iconUrl = getEquipIconUrl(equip.icon);
    const bgUrl = getRarityBgUrl(equip.rarity);
    const rarityAttr = EQUIP_RARITY_MAP[equip.rarity] || '';
    const enhanceLevel = equipConfig.level || 0;
    const safeEquipName = escapeHtml(equip.name || '');

    // effectiveProficiency fills gaps with `?? 1`, so a `!= null` guard is always true: gate on the VALUE.
    let effBadge = '';
    if (equipIndex < 3) {
        const eff = effectiveProficiency(ship, isRetrofit)[equipIndex];
        if (eff != null && eff !== 1) {
            effBadge = `<span class="equip-slot-badge equip-eff-badge" title="장비 효율">${Math.round(eff * 100)}%</span>`;
        }
    }

    return `
        <div class="equip-slot equipped"
             role="button"
             tabindex="0"
             data-action="change-equip"
             data-slot="${slotIndex}"
             data-equip-index="${equipIndex}"
             data-equip-rarity="${rarityAttr}"
             title="${safeSlotName}: ${safeEquipName}">
            <div class="equip-slot-icon-box">
                <div class="equip-icon-wrapper">
                    <img class="equip-icon-bg" src="${bgUrl}" alt="" loading="lazy" />
                    ${iconUrl ? `<img class="equip-icon-fg" src="${iconUrl}" alt="${safeEquipName}" loading="lazy" />` : ''}
                </div>
                ${effBadge}
                <span class="equip-slot-badge equip-enhance-badge"
                      data-action="change-equip-level"
                      data-slot="${slotIndex}"
                      data-equip-index="${equipIndex}">+${enhanceLevel}</span>
            </div>
            <span class="equip-slot-caption" title="${safeEquipName}">${safeEquipName}</span>
        </div>
    `;
}

function _buildSPSlotHTML(slotIndex, ship, slotConfig) {
    const spConfig = slotConfig.spWeapon;
    if (spConfig && spConfig.id) {
        const spWeapon = _getSPWeaponDataById(spConfig.id);
        if (spWeapon) {
            const iconUrl = getSPWeaponIconUrl(spWeapon.icon);
            const bgUrl = getRarityBgUrl(spWeapon.rarity + 1);
            const safeName = escapeHtml(spWeapon.name || '');
            const rolls = spRandomRolls(spWeapon);
            const rollText = rolls.map((r) => `${r.label} +${r.value}`).join(' · ');
            const title = rolls.length ? `${safeName}&#10;랜덤 스탯 최대치 적용: ${escapeHtml(rollText)}` : safeName;
            return `
                <div class="equip-slot equipped sp-slot"
                     role="button"
                     tabindex="0"
                     data-action="change-sp-weapon"
                     data-slot="${slotIndex}"
                     data-equip-rarity="${SP_RARITY_MAP[spWeapon.rarity] || ''}"
                     title="${title}">
                    <div class="equip-slot-icon-box">
                        <div class="equip-icon-wrapper">
                            <img class="equip-icon-bg" src="${bgUrl}" alt="" loading="lazy" />
                            ${iconUrl ? `<img class="equip-icon-fg" src="${iconUrl}" alt="${safeName}" loading="lazy" />` : ''}
                        </div>
                        ${rolls.length ? '<span class="equip-slot-badge equip-eff-badge sp-roll-badge" aria-hidden="true">MAX</span>' : ''}
                        <span class="equip-slot-badge equip-enhance-badge"
                              data-action="change-sp-level"
                              data-slot="${slotIndex}">+${spConfig.level ?? 0}</span>
                    </div>
                    <span class="equip-slot-caption" title="${safeName}">${safeName}</span>
                </div>`;
        }
    }

    return `
        <div class="equip-slot sp-slot"
             role="button"
             tabindex="0"
             data-action="change-sp-weapon"
             data-slot="${slotIndex}"
             title="특수 장비 선택">
            <div class="equip-slot-icon-box">
                <span class="equip-slot-empty"><span class="material-symbols-outlined">add</span></span>
            </div>
            <span class="equip-slot-caption equip-slot-caption--label">특수 장비</span>
        </div>`;
}

function _getSPWeaponDataById(id) {
    if (!state.spWeaponData || !state.spWeaponData.weapons) return null;
    return state.spWeaponData.weapons[String(id)] || null;
}

function _buildFootHTML(slotIndex, calcResult, isCollapsed, shipResult) {
    const reloads = ((calcResult && calcResult.reloads) || []).map(({ label, seconds }) =>
        `<span class="reload-item">${escapeHtml(String(label))} <span class="reload-value">${seconds.toFixed(2)}s</span></span>`).join('');
    const isMain = slotIndex < 6;
    return `
        ${isMain ? `<div class="ship-dps-bar">${kindBarHTML(shipResult, maxDpsOf(_lastDamageResult))}</div>` : ''}
        <div class="ship-card-foot">
            <span class="ship-reloads">${reloads}</span>
            ${isMain ? `<span class="ship-dps"><strong>${shipResult ? fmt(shipResult.dps) : '–'}</strong> DPS</span>` : ''}
            <button type="button" class="btn btn-ghost btn-sm stats-toggle${isCollapsed ? ' collapsed' : ''}" aria-expanded="${String(!isCollapsed)}" data-action="toggle-stats" data-slot="${slotIndex}">
                상세<span class="material-symbols-outlined">expand_less</span>
            </button>
        </div>
    `;
}

function _buildStatsHTML(slotIndex, calcResult, highlights) {
    const stats = calcResult ? calcResult.stats : null;
    const breakdown = calcResult ? calcResult.breakdown : null;

    const rows = DISPLAY_STATS.map(({ key, label }) => {
        const value = stats ? (stats[key] || 0) : 0;
        const isZero = value === 0;
        const isBest = highlights[key] && highlights[key].has(slotIndex);

        let valueClasses = 'stat-value';
        if (isZero) valueClasses += ' stat-zero';
        else if (isBest) valueClasses += ' stat-best';

        const displayValue = isZero ? '---' : Math.floor(value);
        const marker = (!isZero && isBest) ? '<span class="stat-best-marker">★</span>' : '';

        let breakdownHTML = '';
        if (!isZero && breakdown && breakdown[key]) {
            breakdownHTML = _buildBreakdownHTML(breakdown[key]);
        }

        return `
            <div class="ship-stat-row${breakdownHTML ? ' has-breakdown' : ''}">
                <span class="stat-label">${label}</span>
                <span class="${valueClasses}">${displayValue}${marker}</span>
                ${breakdownHTML}
            </div>
        `;
    }).join('');

    return `<div class="ship-stats-grid">${rows}</div>`;
}

function _buildBreakdownHTML(bd) {
    const parts = [];
    parts.push(`<span class="bd-base">${bd.base}</span>`);

    if (bd.equip) parts.push(`<span class="bd-equip">+${bd.equip}</span>`);
    if (bd.aux) parts.push(`<span class="bd-equip">+${bd.aux}<small>(설비 30%)</small></span>`);
    if (bd.tech) parts.push(`<span class="bd-tech">+${bd.tech}</span>`);
    if (bd.buffFlat) parts.push(`<span class="bd-buff">+${bd.buffFlat}</span>`);
    if (bd.buffRatio) {
        const pct = bd.buffRatioPercent % 1 === 0
            ? bd.buffRatioPercent.toFixed(0) : bd.buffRatioPercent.toFixed(1);
        parts.push(`<span class="bd-buff">+${bd.buffRatio}<small>(${pct}%)</small></span>`);
    }

    if (parts.length <= 1) return '';

    return `<span class="stat-breakdown">${parts.join('')}</span>`;
}

/** 대공 stays in 상세: it never feeds the boss DPS this page is about. */
function _buildVitalsHTML(calcResult) {
    const items = pickVitalStats(calcResult ? calcResult.stats : null)
        .filter(({ key }) => key !== 'antiair')
        .map(({ label, value }) => `
        <span class="vital-stat">
            <span class="vital-label">${escapeHtml(label)}</span>
            <span class="vital-value">${value}</span>
        </span>`).join('');
    return items ? `<div class="ship-vitals">${items}</div>` : '';
}

function _renderFleetSummary(techBonuses, fleetShips) {
    const hasAnyShip = fleetShips.some(s => s !== null);

    if (!hasAnyShip) {
        if (summarySection) hideElement(summarySection);
        return;
    }

    if (summarySection) showElement(summarySection);

    _renderTechBonuses(techBonuses);
    _renderPassiveSkills(fleetShips);
}

function _renderTechBonuses(techBonuses) {
    if (!techBonusList) return;
    _setText('sum-tech', techBonuses ? `${Object.keys(techBonuses).length}개 적용` : '기록 없음');

    if (!techBonuses) {
        const basePath = resolveUrl('shipgirl/shipgirl-tracker');
        techBonusList.innerHTML = `
            <div class="page-status page-status-empty page-status--compact">
                <span class="material-symbols-outlined page-status-icon">info</span>
                <p class="page-status-msg">함대 기술 데이터 없음</p>
                <a class="page-status-action" href="${basePath}">함순이 육성트래커로 이동</a>
            </div>
        `;
        return;
    }

    const frag = document.createDocumentFragment();

    for (const [groupId, data] of Object.entries(techBonuses)) {
        const item = document.createElement('div');
        item.className = 'tech-bonus-item';
        const name = document.createElement('span');
        name.textContent = data.name || '';
        const value = document.createElement('span');
        value.className = 'tech-bonus-value';
        value.textContent = groupId === SHIPTYPE_TECH_KEY
            ? `${Object.keys(data.bonusByShipType || {}).length}개 함종`
            : `Lv.${data.level} (${data.score}pt)`;
        item.append(name, value);
        frag.appendChild(item);
    }

    techBonusList.innerHTML = '';
    techBonusList.appendChild(frag);
}

function _renderPassiveSkills(fleetShips) {
    if (!passiveSkillList) return;

    const seenSkillIds = new Set();
    const skillEntries = [];

    for (const [slot, ship] of fleetShips.entries()) {
        if (!ship || !ship.skill || !state.passiveSkillData) continue;

        for (const [skillId, applies] of passiveStates(fleetShips, slot, state.ships)) {
            const passiveData = state.passiveSkillData[skillId];

            // Two ships can wear the same gear, and each has its own effect.
            const key = passiveData.target_mode === 'self' ? `${slot}:${skillId}` : `${skillId}:${applies}`;
            if (seenSkillIds.has(key)) continue;
            seenSkillIds.add(key);
            skillEntries.push({
                id: skillId,
                name: passiveData.name || `스킬 ${skillId}`,
                target: passiveData.target_mode === 'self' ? '자신' : '함대',
                applies,
                ownerName: ship.name,
            });
        }
    }

    _setText('sum-passive', `${skillEntries.length}개`);
    if (skillEntries.length === 0) {
        passiveSkillList.innerHTML = `
            <div class="page-status page-status-empty page-status--compact">
                <span class="material-symbols-outlined page-status-icon">info</span>
                <p class="page-status-msg">적용 가능한 패시브 스킬 없음</p>
            </div>
        `;
        return;
    }

    const frag = document.createDocumentFragment();

    for (const entry of skillEntries) {
        const item = document.createElement('div');
        item.className = 'passive-skill-item';
        const name = document.createElement('span');
        name.textContent = entry.name;
        const value = document.createElement('span');
        value.className = 'passive-skill-value';
        const note = { false: '조건 미충족', unknown: '조건 확인 불가' }[entry.applies];
        value.textContent = `${entry.ownerName} (${note ?? entry.target})`;
        item.append(name, value);
        frag.appendChild(item);
    }

    passiveSkillList.innerHTML = '';
    passiveSkillList.appendChild(frag);
}

function _setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
}

function _cacheDOM() {
    // Indexed by slot, never pushed: a missing card must not shift the ones after it.
    cardElements = [];
    for (let i = 0; i < SLOT_COUNT; i++) {
        cardElements[i] = document.querySelector(`.ship-card[data-slot="${i}"]`);
    }

    summarySection = document.getElementById('fleet-summary');
    techBonusList = document.querySelector('#fleet-tech-bonuses .tech-bonus-list');
    passiveSkillList = document.querySelector('#fleet-passive-skills .passive-skill-list');
    loadingOverlay = document.getElementById('loading-overlay');
    damageResultsEl = document.getElementById('damage-results');
}

function _setupImageFallbacks(card) {
    const images = card.querySelectorAll('img');
    for (const img of images) {
        img.onerror = function () {
            this.onerror = null;
            this.src = IMG_FALLBACKS.DEFAULT;
        };
    }
}

function _getShipTypeName(typeId) {
    if (!state.shipTypeData) return '';
    const typeInfo = state.shipTypeData[String(typeId)];
    return typeInfo ? typeInfo.type_name : '';
}

function _getNationalityName(natId) {
    if (!state.nationalityData) return '';
    const natInfo = state.nationalityData[String(natId)];
    return natInfo ? natInfo.name : '';
}

/** Read-only detail: both numbers are already inside `oneSalvoExpected`. */
function _volleyLabel(w) {
    if (!w.mounts || !w.bulletsPerSalvo) return '';
    const num = (n) => String(+n.toFixed(1));
    const each = num(w.bulletsPerSalvo / w.mounts);
    const title = w.cadence && w.mounts === 1
        ? `보스에 명중하는 탄 약 ${each}발 (추정치)`
        : `함재기·포좌 ${w.mounts} × 1기당 ${each}발 = ${num(w.bulletsPerSalvo)}발`;
    return ` <span class="dmg-volley" title="${escapeHtml(title)}">${w.mounts}×${each}</span>`;
}

function _buildWeaponBreakdownHTML(shipResult) {
    if (!shipResult || !Array.isArray(shipResult.perWeapon) || shipResult.perWeapon.length === 0) return '';
    const winLabel = (_lastDamageResult?.window ?? 90).toFixed(1).replace(/\.0$/, '');
    // An excluded weapon keeps its row, with the DPS struck through. The label carries the reason too:
    // dimming the row further would be a contrast failure.
    const rows = shipResult.perWeapon.map((w) => `
        <tr class="${w.cadence ? 'dmg-row-barrage' : ''}${w.excluded ? ' dmg-row-excluded' : ''}">
            <td>${escapeHtml(w.label || '')}${_volleyLabel(w)}${w.excluded ? ' · 사거리 밖' : ''}</td>
            <td>${fmt(w.oneSalvoExpected)}</td>
            <td>${w.cadence ? escapeHtml(w.cadence) : `${w.reloadInterval.toFixed(2)}s`}</td>
            <td>${w.salvoCount % 1 ? w.salvoCount.toFixed(1) : w.salvoCount}</td>
            <td>${w.excluded ? `<s>${fmt(w.dps)}</s>` : fmt(w.dps)}</td>
        </tr>`).join('');
    const unmodeled = (shipResult.unmodeledBarrages
        ? `<p class="dmg-unmodeled-note">발동 조건이 아직 구현되지 않은 탄막 ${shipResult.unmodeledBarrages}개는 제외되었습니다.</p>`
        : '')
        + (shipResult.inactiveBarrages
        ? `<p class="dmg-unmodeled-note">현재 편성에서 발동하지 않는 탄막 ${shipResult.inactiveBarrages}개는 제외되었습니다.</p>`
        : '')
        + (shipResult.uncheckedPassives
        ? `<p class="dmg-unmodeled-note">조건을 확인할 수 없는 패시브 ${shipResult.uncheckedPassives}개는 제외되었습니다.</p>`
        : '')
        + (shipResult.unmodeledDots
        ? `<p class="dmg-unmodeled-note">계산에 필요한 값이 없는 지속 피해 ${shipResult.unmodeledDots}개는 제외되었습니다.</p>`
        : '')
        + (shipResult.perWeapon.some((w) => w.excluded)
        ? '<p class="dmg-unmodeled-note">주력함대에서 사거리가 짧은 무기는 보스에게 닿지 않으므로 합계에서 제외되었습니다.</p>'
        : '')
        + (shipResult.unmodeledSpEffect
        ? '<p class="dmg-unmodeled-note">장착한 특수장비의 고유 효과는 계산에 포함되지 않았습니다.</p>'
        : '');
    // Hit comes from the ship's stats, not the weapon, so one figure covers the table.
    const rated = shipResult.perWeapon.find((w) => w.hitRate != null);
    const line = [`일격 ${fmt(shipResult.oneShotExpected)}`, `${winLabel}초 누적 ${fmt(shipResult.total)}`,
        ...(rated ? [`명중 ${Math.round(rated.hitRate * 100)}%`, critLabel(shipResult.perWeapon)] : [])].join(' · ');
    return `<table class="dmg-weapon-table">
        <thead><tr>
            <th>무기</th><th>일격</th><th>주기</th><th title="${escapeHtml(winLabel)}초 동안의 발사(살보) 횟수">횟수</th><th>DPS</th>
        </tr></thead>
        <tbody>${rows}</tbody>
    </table><p class="dmg-weapon-line">${escapeHtml(line)}</p>${unmodeled}`;
}

let _renderToken = 0;

async function renderDamagePanel(container) {
    if (!state.damageTarget) return;
    const hasAnyShip = (state.ships || []).some(Boolean);
    if (!hasAnyShip) { _renderEmptyResult(); return; }

    const tgt = state.damageTarget;
    const myToken = ++_renderToken;

    if (container.querySelector('.dmg-panel')) container.setAttribute('aria-busy', 'true');
    else renderStatus(container, '계산 중...', 'loading', { compact: true });

    let result, compareResults;
    try {
        const preset = (presetKey) => simulateFleetDamage(state.ships, {
            presetKey,
            overrides: { ...tgt.overrides, adapt: tgt.adapt, difficulty: tgt.difficulty },
            window: tgt.window,
        });
        const isPreset = tgt.kind !== 'meta';
        const active = isPreset ? preset(tgt.presetKey) : simulateFleetDamage(state.ships,
            { kind: 'meta', bossId: tgt.bossId, tier: tgt.tier, overrides: tgt.overrides, window: tgt.window });
        [result, ...compareResults] = await Promise.all([
            active,
            ...['light', 'medium', 'heavy'].map((k) =>
                (isPreset && k === tgt.presetKey ? active : preset(k)).catch(() => null)),
        ]);
    } catch (err) {
        console.warn('[fleet-sim] damage panel calc failed:', err);
        if (myToken !== _renderToken) return;
        _damageKey = null;
        container.removeAttribute('aria-busy');
        renderStatus(container, '피해를 계산하지 못했습니다.', 'error', { compact: true });
        return;
    }

    if (myToken !== _renderToken) return;

    _lastDamageResult = result;

    const isMeta = tgt.kind === 'meta';
    const boss = isMeta && tgt.bossId != null ? getMetaBoss(tgt.bossId) : null;
    const bossShip = boss ? getShipByGid(tgt.bossId) : null;
    const view = {
        result,
        compare: ['light', 'medium', 'heavy'].map((k, i) => [k, compareResults[i]]),
        limit: tgt.window,
        bossName: result.target?.name || (isMeta ? '' : (ARMOR_PRESETS[tgt.presetKey]?.name || '')),
        bossPortrait: bossShip?.skin_id ? getShipPortraitUrl(bossShip.skin_id) : '',
        tiers: boss && Array.isArray(boss.tiers) ? boss.tiers : [],
        activeTier: result.target?.tier ?? tgt.tier,
        shipInfo: (ref) => {
            const ship = getShipByGid(ref);
            return { name: ship ? ship.name : String(ref), portrait: ship ? getShipPortraitUrl(ship.skin_id) : IMG_FALLBACKS.DEFAULT };
        },
    };
    keepFocus(container, () => { container.innerHTML = buildPanelHTML(view); });
    container.removeAttribute('aria-busy');

    const conditions = document.getElementById('dmg-conditions');
    keepFocus(conditions, () => { conditions.innerHTML = buildConditionsHTML(tgt, result.target); });
    _setText('sum-conditions', conditionsSummary(tgt, result.target));

    const excluded = excludedItems(result, (ref) => view.shipInfo(ref).name);
    _setText('sum-excluded', excluded.length ? `${excluded.length}건` : '없음');
    document.getElementById('dmg-excluded').innerHTML =
        excluded.map((line) => `<li>${escapeHtml(line)}</li>`).join('') || '<li>제외된 항목이 없습니다.</li>';

    const strip = document.getElementById('result-strip-body');
    strip.innerHTML = buildStripHTML(view);
    _setupImageFallbacks(strip);
    _setupImageFallbacks(container);

    _updateCardBreakdowns(result);
}

function _renderEmptyResult() {
    damageResultsEl.removeAttribute('aria-busy');
    renderStatus(damageResultsEl, '1함대에 함순이를 추가하면 계산 결과가 표시됩니다.', 'empty', { compact: true });
    document.getElementById('result-strip-body').innerHTML = '<span class="fs-strip-sub is-empty">계산 결과</span>';
}

/** Her row on this card. A card that was just moved keeps the row of its old place until the new run lands. */
function _resultFor(result, slotIndex, gid) {
    const hers = result.perShip.filter((s) => s.ref === gid);
    return hers.find((s) => s.slot === slotIndex) || hers[0] || null;
}

function _updateCardBreakdowns(damageResult) {
    const max = maxDpsOf(damageResult);
    for (let i = 0; i < 6; i++) {
        const slotConfig = state.ships[i];
        if (!slotConfig || !slotConfig.gid) continue;

        const card = cardElements[i];
        if (!card) continue;

        const collapsibleInner = card.querySelector('.ship-stats-collapsible-inner');
        if (!collapsibleInner) continue;

        // Remove every sibling _buildWeaponBreakdownHTML returns, not only the table: one left behind is an
        // orphaned stale note after each recompute.
        const existing = collapsibleInner.querySelector('.dmg-weapon-table');
        if (existing) existing.remove();
        collapsibleInner.querySelectorAll('.dmg-unmodeled-note, .dmg-weapon-line').forEach((n) => n.remove());

        const shipResult = damageResult
            ? _resultFor(damageResult, i, slotConfig.gid)
            : null;

        card.querySelector('.ship-dps strong').textContent = shipResult ? fmt(shipResult.dps) : '–';
        card.querySelector('.ship-dps-bar').innerHTML = kindBarHTML(shipResult, max);

        const html = _buildWeaponBreakdownHTML(shipResult);
        if (html) {
            const wrapper = document.createElement('div');
            wrapper.innerHTML = html;
            while (wrapper.firstChild) {
                collapsibleInner.appendChild(wrapper.firstChild);
            }
        }
    }
}
