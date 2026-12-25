/**
 * shipgirl-info.detail.js
 * Detail panel rendering for the shipgirl info page: header, stat calculator, skills, SP weapon, gifts.
 * Part of the shipgirl-info module group (info + data + detail + maps).
 * State is shared via a ref passed to setup() from shipgirl-info.js.
 */

import { createImg, IMG_FALLBACKS, showToast, resolveUrl, showElement, hideElement, escapeHtml, DATA_FOR_TOY_BASE } from '../utils.js';
import { setupTooltipToggles } from '../global.script.js';
import {
    getSkillInfo,
    getAttrKoreanName,
    getShipType,
    getEquipTypeName,
    createAttrMapping,
    loadFullData,
    loadSkillIconData,
    loadSkillToIconId,
    loadSkillDataTemplate,
    loadSkillTags,
    loadArchiveDropEntries,
    loadShipGroupData,
    getSkillTagRows
} from './shipgirl-info.data.js';
import { isEmptyTagRows } from './skill-tags.js';
import { acquisitionRoutes } from './ship-acquisition.js';
import { showMapsModal } from './shipgirl-info.maps.js';
import { renderRetrofitMap } from './shipgirl-info.retrofit.js';
import { renderEquipSlotSection } from './shipgirl-info.equip-slots.js';
import { resolveShip } from './shipgirl-info.resolve.js';
import { computeStats, resolveRetrofit } from './shipgirl-info.stats.js';
import { LIMIT_BREAK_NAMES, limitBreakSteps, statTableKey } from '../ship-stat-table.js';

'use strict';

// ===== Constants =====
const FAVORABILITY_BONUSES = {
    'other': 1.0,
    'friendly': 1.01,
    'crush': 1.03,
    'love': 1.06,
    'oath': 1.09,
    'oath200': 1.12
};

const ARMOR_TYPES = {
    1: '경장갑',
    2: '중형장갑',
    3: '중장갑'
};

/**
 * Format a construction timer string ("HH:MM:SS") for display, always keeping
 * the full hour:minute:second form with zero-padded fields so every build reads
 * consistently (e.g. "00:23:00", "01:05:00"). Returns '' when absent.
 */
function formatBuildTime(timer) {
    if (!timer || typeof timer !== 'string' || timer === '00:00:00') return '';
    const parts = timer.split(':');
    if (parts.length !== 3) return timer;
    return parts.map((p) => String(p).padStart(2, '0')).join(':');
}

// ===== State Reference =====
let state;

/** The current ship's retrofit_map nodes; null until loaded (or when absent). */
let retrofitNodes = null;

/** Totals on screen, so a 개조 switch can mark just the numbers it moved. */
let shownTotals = {};

export function setup(stateRef) {
    state = stateRef;

    // #detailContent is static markup; its innerHTML is rebuilt per ship, but
    // delegation on the container itself survives every re-render.
    document.getElementById('detailContent').addEventListener('click', (e) => {
        const mapsBtn = e.target.closest('[data-action="show-maps"]');
        if (mapsBtn) {
            const shipName = mapsBtn.dataset.shipName;
            if (shipName) showMapsModal(shipName);
            return;
        }
        const skillItem = e.target.closest('[data-skill-url]');
        if (skillItem) {
            window.location.href = skillItem.dataset.skillUrl;
        }
    });
}

// ===== Detail View Entry =====

/**
 * Show the detail view for a ship by name.
 * Waits for full data to load if needed, sets initial state (level 100, love affinity, max LB),
 * then delegates to renderDetailView.
 */
export async function showDetailView(shipName, gid) {
    // Full ship details and skill assets are independent, so start both groups
    // together on first use instead of turning the lazy boundary into a serial
    // interaction delay.
    // Toggle via showElement/hideElement, NOT style.display: init() hides #loading
    // with the `.hidden` class, whose `display: none !important` outranks an
    // inline style — so the spinner never rendered for R11's 5.5 MB first-use load.
    showElement(state.elements.loading);
    const route = location.search;
    try {
        await Promise.all([
            loadFullData(),
            loadSkillIconData(),
            loadSkillToIconId(),
            loadSkillDataTemplate(),
            loadSkillTags(),
            loadArchiveDropEntries(),
            loadShipGroupData()
        ]);
    } catch (error) {
        showToast('상세 데이터를 불러오는데 실패했습니다. 다시 시도해 주세요.', 'error');
        state.showMainView();
        return;
    } finally {
        hideElement(state.elements.loading);
    }
    // Back, or another ship, during the first load: that route draws itself.
    if (location.search !== route) return;

    // Prefer the stable gid (exact); fall back to the name (exact → roman-numeral
    // normalized, never fuzzy). Links across pages carry ?gid= so spelling drift
    // can't dead-end or mis-target. See shipgirl-info.resolve.js / reference_gid_linking.
    const ship = resolveShip(state.fullShipData, { gid, name: shipName });

    if (!ship) {
        showToast('함순이를 찾을 수 없습니다', 'error');
        state.showMainView();
        return;
    }

    state.currentShip = ship;
    state.currentLevel = 100;
    state.currentFavorability = 'love';
    state.currentEnhancement = 'complete';

    // Opens at the max state: 한계돌파 3 with 개조 on. The dropdown is her own ladder
    // only — the 改 table is reached through the switch (shipgirl-info.stats.js).
    state.currentLimitBreak = statTableKey(ship, false);
    state.currentRetrofit = true;
    state.currentRetrofitRear = false;
    retrofitNodes = null;
    shownTotals = {};

    state.elements.mainView.style.display = 'none';
    state.elements.detailView.style.display = 'block';

    renderDetailView(ship);

    // Update prev/next navigation buttons
    if (state.updateNavButtons) state.updateNavButtons();

    // Reset scroll position to top
    window.scrollTo(0, 0);
}

// ===== Detail View Rendering =====

function renderDetailView(ship) {
    const nationalityInfo = state.nationalityData[String(ship.nationality)] || {
        name: ship.nationality,
        code: '',
        image: ''
    };
    const hasRetrofit = !!(ship.retrofit && ship.retrofit.id);

    const detailContent = document.getElementById('detailContent');
    detailContent.innerHTML = `
        ${renderDetailHeader(ship, nationalityInfo)}
        <div class="detail-pair">
            ${renderAcquisitionSection(ship)}
            ${renderFleetTechSection(ship)}
        </div>
        ${renderGiftSection(ship)}
        ${renderStatsSection(ship)}
        ${renderEquipSlotSection(ship, getEquipTypeName)}
        ${renderSkillSection(ship)}
        ${renderSpWeaponSection(ship)}
        ${hasRetrofit ? `<div class="retrofit-section" id="retrofitMapSection"></div>` : ''}
    `;

    setupDetailEventListeners();
    updateStats();
    if (hasRetrofit) {
        renderRetrofitMap(ship.gid).then((entry) => {
            if (!entry || state.currentShip !== ship) return;
            retrofitNodes = entry.nodes;
            updateStats();
        });
    }
}

/**
 * Render the top info card: ship image, basic metadata, retrofit badge, and drop sources.
 */
function renderDetailHeader(ship, nationalityInfo) {
    const hasRetrofit = ship.retrofit && ship.retrofit.id;

    // 진영 tile leads with the faction flag image when available; the other tiles
    // use Font Awesome glyphs (matching the main-page header's icon language).
    const nationalityIcon = nationalityInfo.image
        ? `<span class="info-tile-icon"><img src="${nationalityInfo.image}" alt="${nationalityInfo.code}"></span>`
        : `<span class="info-tile-icon"><i class="fas fa-flag" aria-hidden="true"></i></span>`;
    const nationalityText = `${nationalityInfo.name}${nationalityInfo.code ? ` (${nationalityInfo.code})` : ''}`;

    const buildTime = formatBuildTime(ship.timer);

    // Link by stable ship-group id (name kept for readable/shareable URLs). The skin
    // viewer resolves gid first, so spelling drift across data sources (e.g. base
    // 아드미럴 히퍼 vs canonical 아드미랄 히퍼) can't redirect to the wrong ·META unit.
    const skinViewerHref = resolveUrl(
        `skin/skin-detail-viewer/?character=${encodeURIComponent(ship.name)}&skin=${encodeURIComponent(ship.name)}${ship.gid != null ? `&gid=${encodeURIComponent(ship.gid)}` : ''}`
    );

    return `
        <div class="detail-header">
            <div class="detail-image">
                ${createImg(ship.shipyard, ship.name, { fallback: IMG_FALLBACKS.DETAIL })}
            </div>
            <div class="detail-basic-info">
                <div class="detail-header-top">
                    <h2 class="detail-title">
                        ${ship.name}
                        <span class="rarity-badge rarity-${ship.rarity}">${ship.rarity}</span>
                        ${hasRetrofit ? '<span class="retrofit-available-badge badge badge--success">개조 가능</span>' : ''}
                    </h2>
                    <a href="${skinViewerHref}" class="skin-viewer-button">
                        <i class="fas fa-palette" aria-hidden="true"></i> 스킨/대사 보러가기
                    </a>
                </div>
                <div class="info-tiles">
                    <div class="info-tile">
                        <span class="info-tile-icon"><i class="fas fa-anchor" aria-hidden="true"></i></span>
                        <span class="info-tile-meta">
                            <span class="info-tile-label">함종</span>
                            <span class="info-tile-value">${getShipType(ship.type)}</span>
                        </span>
                    </div>
                    <div class="info-tile">
                        <span class="info-tile-icon"><i class="fas fa-shield-alt" aria-hidden="true"></i></span>
                        <span class="info-tile-meta">
                            <span class="info-tile-label">장갑</span>
                            <span class="info-tile-value">${ARMOR_TYPES[ship.armor] || `장갑 ${ship.armor}`}</span>
                        </span>
                    </div>
                    <div class="info-tile">
                        ${nationalityIcon}
                        <span class="info-tile-meta">
                            <span class="info-tile-label">진영</span>
                            <span class="info-tile-value">${nationalityText}</span>
                        </span>
                    </div>
                    <div class="info-tile">
                        <span class="info-tile-icon"><i class="fas fa-hashtag" aria-hidden="true"></i></span>
                        <span class="info-tile-meta">
                            <span class="info-tile-label">그룹 ID</span>
                            <span class="info-tile-value">${ship.gid}</span>
                        </span>
                    </div>
                    ${buildTime ? `
                    <div class="info-tile">
                        <span class="info-tile-icon"><i class="fas fa-clock" aria-hidden="true"></i></span>
                        <span class="info-tile-meta">
                            <span class="info-tile-label">건조 시간</span>
                            <span class="info-tile-value">${buildTime}</span>
                        </span>
                    </div>
                    ` : ''}
                </div>
                ${ship.description && ship.description.length > 0 ? `
                    <p class="detail-drop-info"><strong>획득 정보 (인게임 툴팁):</strong> <span class="drop-sources">${ship.description.join(', ')}</span></p>
                ` : ''}
            </div>
        </div>
    `;
}

/**
 * 실제 드랍 정보: routes from collected data (build pools, stage drops, archives,
 * MrLar source codes) — the tooltip above is frozen at the ship's debut.
 */
function renderAcquisitionSection(ship) {
    const routes = acquisitionRoutes(ship, state.archiveDropEntries?.[String(ship.gid)]);
    const mapsButton = `
        <button class="view-maps-btn" data-action="show-maps" data-ship-name="${escapeHtml(ship.name)}">
            <i class="fas fa-map-marked-alt" aria-hidden="true"></i> 드랍 지역 보기
        </button>`;
    const body = routes.length
        ? `<dl class="acquisition-list">${routes.map(r => `
            <dt>${r.label}</dt>
            <dd><span>${escapeHtml(r.text)}</span>${r.kind === 'map' ? mapsButton : ''}</dd>`).join('')}
           </dl>`
        : '<p class="acquisition-empty">상시 획득 경로가 없습니다. (이벤트 한정)</p>';
    return `
        <div class="acquisition-section">
            <h3 class="section-title">실제 드랍 정보</h3>
            ${body}
        </div>
    `;
}

/**
 * 함대 기술: what this ship feeds into fleet tech — 진영 기술 points (보유 / 풀돌 /
 * Lv120, the tracker card's labels and order) and the 함종 기술 stat bonus her
 * 입수 / 120렙 grants to the listed hull types. Ships worth no points (부린, 꼬마,
 * μ장비…) get no card, and 실제 드랍 정보 then spans the row alone.
 */
function renderFleetTechSection(ship) {
    const rec = state.shipGroupData?.[String(ship.gid)];
    if (!rec) return '';
    const points = [['보유', rec.pt_get], ['풀돌', rec.pt_upgrage], ['Lv120', rec.pt_level]]
        .map(([label, pt]) => [label, Number(pt) || 0]);
    const total = points.reduce((sum, [, pt]) => sum + pt, 0);
    if (!total) return '';

    const icon = (src) => (src ? `<img src="${escapeHtml(src)}" alt="" loading="lazy">` : '');
    const hull = (id) => {
        const info = state.shipTypeData[String(id)];
        return info ? `<span class="ft-hull">${icon(info.icon)}${escapeHtml(info.type_name)}</span>` : '';
    };
    const bonusRow = (label, attrId, hulls, value) => {
        const attr = state.attrTypeData[String(attrId)];
        if (!attr || !value) return '';
        return `
            <dt><span class="badge badge--neutral">${label}</span></dt>
            <dd>
                <span class="ft-stat">${icon(attr.icon)}${escapeHtml(attr.condition)} <b>+${Number(value)}</b></span>
                <span class="ft-hulls">${(hulls || []).map(hull).join('')}</span>
            </dd>`;
    };
    const bonusRows = bonusRow('입수', rec.add_get_attr, rec.add_get_shiptype, rec.add_get_value)
        + bonusRow('120렙', rec.add_level_attr, rec.add_level_shiptype, rec.add_level_value);
    const nation = state.nationalityData[String(ship.nationality)];

    return `
        <div class="fleet-tech-section">
            <h3 class="section-title">함대 기술</h3>
            <div class="ft-head">
                <span class="ft-head-name">${icon(nation?.image)}진영 기술${nation ? ` <small>${escapeHtml(nation.name)}</small>` : ''}</span>
                <span class="badge badge--info">총 ${total}pt</span>
            </div>
            <div class="ft-points">${points.map(([label, pt]) => `
                <span class="ft-point">${label} <b>+${pt}</b></span>`).join('')}
            </div>
            ${bonusRows ? `
            <div class="ft-head"><span class="ft-head-name">함종 기술</span></div>
            <dl class="ft-bonus">${bonusRows}</dl>` : ''}
        </div>
    `;
}

function renderGiftSection(ship) {
    return `
        <div class="gift-section">
            <h3 class="section-title">선호하는 선물</h3>
            <div class="gift-container">
                <div class="gift-group">
                    <div class="gift-group-title">좋아하는 선물</div>
                    <div class="gift-icons liked-gifts">
                        ${generateGiftIcons(ship.gift_dislike || [], 'liked')}
                    </div>
                </div>
                <div class="gift-group">
                    <div class="gift-group-title">싫어하는 선물</div>
                    <div class="gift-icons disliked-gifts">
                        ${generateGiftIcons(ship.gift_dislike || [], 'disliked')}
                    </div>
                </div>
            </div>
        </div>
    `;
}

function renderStatsSection(ship) {
    const steps = limitBreakSteps(ship);
    const ladder = steps.filter(({ key }) => isOwnRung(ship, key));
    // Only the 안샨-class has two 改 forms, 전열 and 후열.
    const hasRear = steps.length - ladder.length === 2;
    const retrofitControls = ship.retrofit?.id ? `
                    <div class="control-group">
                        <label for="retrofitToggle">개조</label>
                        <div class="retrofit-switch">
                            <input type="checkbox" role="switch" id="retrofitToggle" ${state.currentRetrofit ? 'checked' : ''}>
                            <span class="retrofit-switch-track" aria-hidden="true"></span>
                            <span class="retrofit-switch-text" aria-hidden="true"></span>
                        </div>
                    </div>
                    ${hasRear ? `
                    <div class="control-group">
                        <label for="retrofitFormSelect">개조 형태</label>
                        <select id="retrofitFormSelect">
                            <option value="front">전열</option>
                            <option value="rear">후열</option>
                        </select>
                    </div>` : ''}` : '';
    return `
        <div class="stats-section">
            <h3 class="section-title">
                능력치 계산기
                <button class="tooltip-toggle-button" data-tooltip-target="statInfoTooltip" title="계산 방식 보기">
                    <span class="material-symbols-outlined">help</span>
                </button>
            </h3>
            <div class="info-tooltip" id="statInfoTooltip">
                <div class="tooltip-content">
                    <h4>능력치 계산 공식</h4>
                    <p class="tooltip-formula">최종 능력치 = <strong>⌊(기본 + 성장 × (레벨-1) / 1000 + 강화) × 호감도 보너스 + 개조⌋</strong></p>
                    <div class="tooltip-details">
                        <p><strong>기본:</strong> 한계돌파에 따른 기본 능력치</p>
                        <p><strong>성장:</strong> 레벨업 시 증가하는 성장치</p>
                        <p><strong>강화:</strong> 강화 완료 시 추가되는 수치</p>
                        <p><strong>호감도:</strong> 호감도에 따른 배율 (속도, 행운 제외)</p>
                        <p><strong>개조:</strong> 선택한 레벨과 한계돌파에서 가능한 개조 노드의 합 (호감도 배율 미적용)</p>
                    </div>
                    <p class="tooltip-note">※ ⌊ ⌋는 소수점 버림을 의미합니다</p>
                </div>
            </div>
            <div class="stats-grid card-grid card-grid--fit" id="statsGrid"></div>
            <div class="stat-controls">
                <div class="control-row">
                    <div class="control-group">
                        <label for="limitBreakSelect">한계돌파</label>
                        <select id="limitBreakSelect">
                            ${ladder.map(({ key, label }) => `
                                <option value="${key}" ${key === state.currentLimitBreak ? 'selected' : ''}>
                                    ${label}
                                </option>
                            `).join('')}
                        </select>
                    </div>
                    <div class="control-group">
                        <label for="favorabilitySelect">호감도</label>
                        <select id="favorabilitySelect">
                            <option value="other">기타 (0%)</option>
                            <option value="friendly">호감 61+ (1%)</option>
                            <option value="crush">기쁨 81+ (3%)</option>
                            <option value="love" selected>사랑 100 (6%)</option>
                            <option value="oath">서약 100+ (9%)</option>
                            <option value="oath200">서약 200 (12%)</option>
                        </select>
                    </div>
                    <div class="control-group">
                        <label for="enhancementSelect">강화</label>
                        <select id="enhancementSelect">
                            <option value="none">강화 X</option>
                            <option value="complete" selected>강화 완료</option>
                        </select>
                    </div>
                    ${retrofitControls}
                </div>
                <div class="level-slider-container">
                    <label for="levelSlider">레벨: <span id="levelValue">${state.currentLevel}</span></label>
                    <input type="range" id="levelSlider" min="1" max="125" value="${state.currentLevel}">
                </div>
                ${ship.retrofit?.id ? '<p class="retrofit-note" id="retrofitNote"></p>' : ''}
            </div>
        </div>
    `;
}

function renderSkillSection(ship) {
    if (!ship.skill || Object.keys(ship.skill).length === 0) return '';

    // Two retrofit data patterns coexist in ship_info_data.json:
    //   A) ship.skill entries with requirement === 'Retrofit' — post-retrofit versions
    //      of base/LB skills (e.g. 안샨's 15210 replaces 11040 after retrofit).
    //   B) ship.retrofit.skill_id — an EXTRA retrofit-only skill that's not in
    //      ship.skill at all (e.g. 캐신's 2001).
    // Old logic dropped pattern A entirely; this rebuild includes both.
    //
    // The upstream source data ALSO injects a phantom into ship.skill: when a
    // ship has a transform-based retrofit, the transform record's ID (e.g. 508
    // for 캐신, which is NOT a real skill_data_template ID) gets written into
    // ship.skill[transformId] with requirement='Retrofit'. The WSL processor
    // resolves it into ship.retrofit.skill_id but doesn't strip the phantom.
    // Filter it out here so it doesn't render as "스킬 508 / 정보 없음".
    const phantomTransformId =
        ship.retrofit?.skill &&
        ship.retrofit?.skill_id &&
        ship.retrofit.skill !== ship.retrofit.skill_id
            ? ship.retrofit.skill
            : null;

    const allSkills = Object.values(ship.skill)
        .filter(skill => skill.id !== phantomTransformId)
        .map(skill => ({
            id: skill.id,
            parent: skill.parent,
            requirement: skill.requirement === 'Retrofit' ? '개조' : (skill.requirement || '없음'),
            isRetrofit: skill.requirement === 'Retrofit',
            weapon_true: skill.weapon_true || false,
        }));

    if (ship.retrofit?.skill_id && !allSkills.some(s => s.id === ship.retrofit.skill_id)) {
        allSkills.push({
            id: ship.retrofit.skill_id,
            parent: ship.retrofit.skill_id,
            requirement: '개조',
            isRetrofit: true,
            weapon_true: false,
        });
    }

    // Group retrofit skills at the end so base/LB ordering stays intact.
    // Array.prototype.sort is stable in all modern engines.
    allSkills.sort((a, b) => Number(a.isRetrofit) - Number(b.isRetrofit));

    if (allSkills.length === 0) return '';

    return `
        <div class="stats-section">
            <h3 class="section-title">스킬</h3>
            <ul class="skill-list">
                ${allSkills.map(skill => {
        const skillInfo = getSkillInfo(skill.id);
        const iconUrl = skillInfo.iconUrl;
        const isWeaponSkill = skill.weapon_true === true;
        const skillUrl = resolveUrl(`simulators/sim-weapon/?skill_id=${skill.id}`);

        return `
                        <li class="skill-item ${skill.isRetrofit ? 'retrofit-skill' : ''} ${isWeaponSkill ? 'weapon-skill-clickable' : ''}"
                            ${isWeaponSkill ? `data-skill-url="${skillUrl}"` : ''}>
                            <div class="skill-header">
                                ${iconUrl ? `
                                    <img src="${iconUrl}"
                                         alt="${skillInfo.name}"
                                         class="skill-icon" loading="lazy" data-onfail="hide">
                                ` : `
                                    <div class="skill-icon-placeholder">${skill.id}</div>
                                `}
                                <div class="skill-title">
                                    <div>
                                        <strong>${skillInfo.name}</strong>
                                        ${skill.isRetrofit ? '<span class="retrofit-badge badge badge--success">개조</span>' : ''}
                                        ${isWeaponSkill ? '<span class="weapon-badge badge badge--info">무기 시뮬레이터</span>' : ''}
                                    </div>
                                    <span class="skill-id">ID: ${skill.id}</span>
                                </div>
                            </div>
                            <div class="skill-description">${skillInfo.description}</div>
                            ${renderSkillTagRows(skill.id, isWeaponSkill)}
                            <div class="skill-meta">
                                <span><strong>필요 조건:</strong> ${skill.requirement}</span>
                                ${isWeaponSkill ? '<span class="weapon-sim-hint">클릭하여 무기 시뮬레이터에서 보기 →</span>' : ''}
                            </div>
                        </li>
                    `;
    }).join('')}
            </ul>
        </div>
    `;
}

/**
 * Verification rows beneath a skill description: what the engine's buff graph
 * actually applies, derived in the pipeline and labelled in skill-tags.js.
 *
 * They sit next to the KR text on purpose. 센토's 제공권 확보 + claims
 * "받는 피해량이 상승" while the engine raises damage DEALT — the reader can
 * only catch that if both are visible at once.
 *
 * Every value here comes from generated data, so nothing is escaped: labels are
 * module constants and values are numbers formatted by skill-tags.js.
 */
function renderSkillTagRows(skillId, isBarrage) {
    const rows = getSkillTagRows(skillId, isBarrage);
    if (isEmptyTagRows(rows)) return '';

    const parts = [];
    if (rows.tags.length) {
        parts.push(`<div class="skill-tag-row">${rows.tags
            .map(t => `<span class="badge badge--info">${t}</span>`).join('')}</div>`);
    }
    // One row per recipient. The leading label is what makes the list legible:
    // 114010 sends three effects to three different fleet slices, and a flat
    // list plus a combined 대상 row cannot say which goes where.
    for (const group of rows.groups) {
        const chips = group.effects.map(e => `
            <span class="skill-effect skill-effect--${e.direction}">
                <span class="skill-effect-label">${e.label}</span>
                ${e.value ? `<span class="skill-effect-arrow">${e.direction === 'up' ? '▲' : '▼'}</span>
                <span class="skill-effect-value">${e.value}</span>` : ''}
            </span>`).join('');
        const tags = group.tags
            .map(t => `<span class="badge badge--info">${t}</span>`).join('');
        // A barrage payload can be a dice roll (1% on some ignite effects), so the
        // chance sits beside the recipient it qualifies rather than under the skill.
        const chance = group.chance
            ? `<span class="skill-tag-chance">${group.chance}</span>` : '';
        parts.push(`<div class="skill-tag-row skill-tag-group skill-tag-group--${group.side}">
            <span class="skill-tag-target">${group.targets.join(' / ') || '대상 불명'}</span>
            ${chance}${chips}${tags}</div>`);
    }
    if (rows.targets.length) {
        parts.push(`<div class="skill-tag-row skill-tag-row--meta">
            <span class="skill-tag-key">대상</span>${rows.targets.join(' / ')}</div>`);
    }
    if (rows.conditions.length) {
        parts.push(`<div class="skill-tag-row skill-tag-row--meta">
            <span class="skill-tag-key">조건</span>${rows.conditions.join(' · ')}</div>`);
    }
    // Never let a partial list read as a complete one. Effects and conditions
    // are worded apart: most markers are condition-only, and calling those
    // "missing effects" would misdescribe the rows above them.
    const notes = [];
    if (rows.hiddenEffects > 0) notes.push(`일부 효과 미표시 (${rows.hiddenEffects}개)`);
    if (rows.hiddenConditions > 0) notes.push(`추가 발동 조건 있음 (${rows.hiddenConditions}개)`);
    if (notes.length) {
        parts.push(`<div class="skill-tag-row skill-tag-incomplete"
            title="게임 내부 데이터에만 있고 표시할 이름이 없는 항목입니다">⚠ ${notes.join(' · ')}</div>`);
    }
    return `<div class="skill-tags">${parts.join('')}</div>`;
}

function renderSpWeaponSection(ship) {
    if (!ship.sp_weapon) return '';

    const spWeapon = ship.sp_weapon;
    const iconUrl = `${DATA_FOR_TOY_BASE}/spweapon/${spWeapon.icon}.webp`;

    const skillUpgradeIds = (spWeapon.skill_upgrade || [])
        .filter(skillArray => Array.isArray(skillArray) && skillArray.length > 1)
        .map(skillArray => skillArray[1]);

    return `
        <div class="sp-weapon-section">
            <h3 class="section-title">특수 장비</h3>
            <div class="sp-weapon-header">
                <div class="sp-weapon-icon-container">
                    ${createImg(iconUrl, spWeapon.name, { className: 'sp-weapon-icon', fallback: IMG_FALLBACKS.DEFAULT })}
                </div>
                <div class="sp-weapon-details">
                    <div class="info-tiles">
                        <div class="info-tile info-tile--wide">
                            <span class="info-tile-icon"><i class="fas fa-tag" aria-hidden="true"></i></span>
                            <span class="info-tile-meta">
                                <span class="info-tile-label">이름</span>
                                <span class="info-tile-value">${spWeapon.name}</span>
                            </span>
                        </div>
                        <div class="info-tile">
                            <span class="info-tile-icon"><i class="fas fa-bolt" aria-hidden="true"></i></span>
                            <span class="info-tile-meta">
                                <span class="info-tile-label">속성 1</span>
                                <span class="info-tile-value">${getAttrKoreanName(spWeapon.attribute_1)}</span>
                            </span>
                        </div>
                        <div class="info-tile">
                            <span class="info-tile-icon"><i class="fas fa-bolt" aria-hidden="true"></i></span>
                            <span class="info-tile-meta">
                                <span class="info-tile-label">속성 2</span>
                                <span class="info-tile-value">${getAttrKoreanName(spWeapon.attribute_2)}</span>
                            </span>
                        </div>
                    </div>
                </div>
            </div>
            ${skillUpgradeIds.length > 0 ? `
                <div class="sp-weapon-skills">
                    <h4 class="sp-weapon-skills-title">스킬 강화</h4>
                    <ul class="skill-list">
                        ${skillUpgradeIds.map(skillId => {
        const skillInfo = getSkillInfo(skillId);
        const isWeaponSkill = spWeapon.weapon_true === true;
        const skillUrl = resolveUrl(`simulators/sim-weapon/?skill_id=${skillId}`);

        return `
                                <li class="skill-item ${isWeaponSkill ? 'weapon-skill-clickable' : ''}"
                                    ${isWeaponSkill ? `data-skill-url="${skillUrl}"` : ''}>
                                    <div class="skill-header">
                                        ${skillInfo.iconUrl ? `
                                            <img src="${skillInfo.iconUrl}"
                                                 alt="${skillInfo.name}"
                                                 class="skill-icon"
                                                 data-onfail="hide">
                                        ` : ''}
                                        <div class="skill-title">
                                            <div>
                                                <strong>${skillInfo.name}</strong>
                                                ${isWeaponSkill ? '<span class="weapon-badge badge badge--info">무기 시뮬레이터</span>' : ''}
                                                </div>
                                            <span class="skill-id">ID: ${skillId}</span>
                                        </div>
                                    </div>
                                    <div class="skill-description">${skillInfo.description}</div>
                                    ${renderSkillTagRows(skillId, isWeaponSkill)}
                                    <div class="skill-meta">
                                        <span><strong>타입:</strong> 특수 장비 강화 스킬</span>
                                        ${isWeaponSkill ? '<span class="weapon-sim-hint">클릭하여 무기 시뮬레이터에서 보기 →</span>' : ''}
                                    </div>
                                </li>
                            `;
    }).join('')}
                    </ul>
                </div>
            ` : ''}
        </div>
    `;
}

export function setupDetailEventListeners() {
    const levelSlider = document.getElementById('levelSlider');
    const levelValue = document.getElementById('levelValue');
    const limitBreakSelect = document.getElementById('limitBreakSelect');
    const favorabilitySelect = document.getElementById('favorabilitySelect');
    const enhancementSelect = document.getElementById('enhancementSelect');

    levelSlider.addEventListener('input', (e) => {
        state.currentLevel = parseInt(e.target.value);
        levelValue.textContent = state.currentLevel;
        updateStats();
    });

    limitBreakSelect.addEventListener('change', (e) => {
        state.currentLimitBreak = e.target.value;
        updateStats();
    });

    favorabilitySelect.addEventListener('change', (e) => {
        state.currentFavorability = e.target.value;
        updateStats();
    });

    enhancementSelect.addEventListener('change', (e) => {
        state.currentEnhancement = e.target.value;
        updateStats();
    });

    document.getElementById('retrofitToggle')?.addEventListener('change', (e) => {
        state.currentRetrofit = e.target.checked;
        updateStats({ mark: true });
    });

    document.getElementById('retrofitFormSelect')?.addEventListener('change', (e) => {
        state.currentRetrofitRear = e.target.value === 'rear';
        updateStats({ mark: true });
    });

    // Reinitialize tooltip functionality for dynamically loaded content
    if (typeof setupTooltipToggles === 'function') {
        setupTooltipToggles();
    }
}

// ===== Gift & Stats Sections =====

/**
 * Generate icon chips for the gift preference display.
 * Gift IDs 180001–180009; liked = all gifts NOT in the disliked set.
 * The 'type' parameter controls which set is rendered, not which icons are "liked".
 */
function generateGiftIcons(dislikedGifts, type) {
    // IDs run from 180001 to 180009
    const allGiftIds = Array.from({ length: 9 }, (_, i) => 180001 + i);
    const dislikedSet = new Set(dislikedGifts || []);
    const baseUrl = `${DATA_FOR_TOY_BASE}/props/`;

    let targetGiftIds;

    // Determine which set of gifts to display based on the 'type' parameter
    if (type === 'liked') {
        // Liked gifts are all gifts that are NOT in the disliked set
        targetGiftIds = allGiftIds.filter(id => !dislikedSet.has(id));
    } else { // type === 'disliked'
        // Disliked gifts are simply the ones provided in the list
        targetGiftIds = [...dislikedSet];
    }

    // If there are no gifts in the target list, display a message
    if (targetGiftIds.length === 0) {
        return '<span class="no-gifts" style="color: var(--text-secondary);">없음</span>';
    }

    // Generate the HTML for each gift icon
    return targetGiftIds.map(giftId => {
        // Extract the last two digits from the ID to build the filename (e.g., 180005 -> 05)
        const fileNumber = String(giftId).slice(-2);
        const imageUrl = `${baseUrl}gift${fileNumber}.webp`;

        // Return the HTML for a single gift icon, now using an <img> tag
        return `
            <div class="gift-icon ${type}" data-gift-id="${giftId}">
                <img src="${imageUrl}" alt="Gift ${fileNumber}" title="선물 ID: ${giftId}" style="width: 100%; height: 100%;">
            </div>
        `;
    }).join('');
}

/** True for a key on the ship's own 한계돌파 ladder, false for a 改 table. */
function isOwnRung(ship, key) {
    const rung = Number(key) - ship.sid;
    return rung >= 0 && rung < LIMIT_BREAK_NAMES.length;
}

/**
 * Recompute and re-render all stat cells from the current controls.
 * The math and the 개조 node gating live in shipgirl-info.stats.js.
 * @param {{mark?: boolean}} [opts] highlight the totals this change moved
 */
function updateStats({ mark = false } = {}) {
    const ship = state.currentShip;
    const statsGrid = document.getElementById('statsGrid');
    if (!ship || !statsGrid) return;

    const reach = ship.retrofit?.id ? resolveRetrofit(ship, retrofitNodes, {
        rung: Number(state.currentLimitBreak) - ship.sid,
        level: state.currentLevel,
        rear: state.currentRetrofitRear,
    }) : null;
    const stats = computeStats(ship, {
        tableKey: state.currentLimitBreak,
        level: state.currentLevel,
        affinity: FAVORABILITY_BONUSES[state.currentFavorability] || 1.06,
        enhanced: state.currentEnhancement === 'complete',
        retrofit: state.currentRetrofit ? reach : null,
    });
    const attrMapping = createAttrMapping();

    statsGrid.innerHTML = Object.entries(stats).map(([stat, v]) => {
        const attrInfo = attrMapping[stat.toLowerCase()] || {};
        const koreanName = attrInfo.condition || stat;
        const icon = attrInfo.icon || '';
        // The line stays in place for a stat 개조 can raise, so switching never moves a card.
        const extras = v.enhance || ship.retrofit?.bonus?.[stat] ? `
                        <span class="stat-extras">
                            ${v.enhance ? `<span class="stat-enhance">강화 ${v.enhance}</span>` : ''}
                            ${v.retrofit ? `<span class="stat-retrofit">개조 +${v.retrofit}</span>` : ''}
                        </span>` : '';
        const moved = mark && stat in shownTotals && shownTotals[stat] !== v.total;

        return `
            <div class="stat-item${moved ? ' stat-item--moved' : ''}">
                <div class="stat-name">
                    ${icon ? `<img src="${icon}" alt="${koreanName}" style="height: 20px; vertical-align: middle; margin-right: 5px;">` : ''}
                    ${koreanName}
                </div>
                <div class="stat-values">
                    <span class="stat-calculated">${v.total}</span>
                    <div class="stat-breakdown">
                        <span class="stat-base">기본 ${v.base}</span>
                        <span class="stat-separator">|</span>
                        <span class="stat-growth">성장 ${v.growth}</span>
                        ${extras}
                    </div>
                </div>
            </div>
        `;
    }).join('');
    shownTotals = Object.fromEntries(Object.entries(stats).map(([stat, v]) => [stat, v.total]));

    if (reach) renderRetrofitState(ship, reach);
}

/** The switch's own text, the 형태 select's lock, and the line saying what is applied. */
function renderRetrofitState(ship, reach) {
    const on = state.currentRetrofit;
    document.querySelector('.retrofit-switch-text').textContent = on ? '적용' : '미적용';
    const form = document.getElementById('retrofitFormSelect');
    if (form) form.disabled = !on;

    const parts = [];
    if (!on) {
        parts.push('개조 스탯 미적용');
    } else if (reach.complete) {
        parts.push('개조 완료 상태');
        const names = [ship.type, ship.retrofit.type].map((id) => state.shipTypeData[String(id)]?.type_name);
        if (!form && names[0] && names[1] && names[0] !== names[1]) parts.push(`함종 ${names[0]} → ${names[1]}`);
        if (state.currentRetrofitRear && state.currentLevel < reach.rearLevel) {
            parts.push(`후열 전환은 Lv ${reach.rearLevel}부터`);
        }
    } else {
        parts.push(reach.total ? `현재 조건에서 개조 노드 ${reach.done}/${reach.total} 적용` : '개조 스탯 미적용');
        parts.push(`개조 완료 조건: 한계돌파 3${reach.level ? `, Lv ${reach.level}` : ''}`);
    }
    document.getElementById('retrofitNote').textContent = parts.join(' · ');
}
