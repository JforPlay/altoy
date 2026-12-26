import { openModal, setupModal, setUrlParams, escapeHtml } from '../utils.js';
import { getEquipIconUrl, getRarityBgUrl, getFullEquipData, getLevelStatistics, replaceEquipCodes, getFiringPattern, getVisibleLevelCount, formatLevel, getMergedWeaponProperties, getPrimaryWeaponProperty, getTheoreticalSurfaceDps, ensureCompareData, reloadMaxToSeconds } from './equip.data.js';
import { buildComparisonRows, compareRowFlags, formatDps } from './equip.compare.logic.js';

let state;

export function setup(stateRef) {
    state = stateRef;
}

export function setupCompareModal() {
    setupModal('compareModal', {
        closeOnEscape: true,
        closeOnBackdrop: true,
        restoreFocus: true,
        onClose: () => {
            state.compareItems = [];
            setUrlParams({ compare: null }, { replace: true });
        }
    });
}

export function renderCompareModal(items) {
    const modalBody = document.getElementById('compareModalBody');
    if (!modalBody) return;

    state.compareItems = items.map(it => ({
        equip: it.equip,
        level: it.level ?? Math.max(0, getVisibleLevelCount(it.equip) - 1),
    }));
    state.compareColumns = freezeColumns(state.compareItems);

    modalBody.innerHTML = renderCompareTable();
    setupCompareListeners();
    openModal('compareModal');
}

export async function loadCompareFromUrl(compareParam) {
    const ids = compareParam.split(',').map(id => parseInt(id.trim())).filter(id => !Number.isNaN(id));
    if (ids.length < 2) return;

    await ensureCompareData();
    const equips = await Promise.all(ids.map(id => getFullEquipData(id)));
    const items = equips.filter(Boolean).map(equip => ({ equip }));

    if (items.length >= 2) renderCompareModal(items);
}

// Columns are frozen at modal open and after a row removal: cell ids stay stable, so a level change updates
// values in place. Rebuilding the table would kill a dragging slider. `display` may be styled HTML, hence not
// escaped at render.

const ARMOR_LABELS = ['경장', '중형', '중장'];

function getCompareColumns(items) {
    const cols = [];

    const allAttrs = new Map();
    for (const it of items) {
        for (const attr of (it.equip.attr_info || [])) {
            if (!allAttrs.has(attr.key)) allAttrs.set(attr.key, attr);
        }
    }
    for (const [key, attr] of allAttrs) {
        cols.push({
            key: `attr:${key}`, label: escapeHtml(attr.name), icon: attr.icon || null, dir: 'higher',
            resolve: (equip, level) => getAttrCell(equip, level, key),
        });
    }

    cols.push({
        key: 'damage', label: '데미지', icon: null, dir: 'none',
        resolve: (equip, level) => {
            const d = level && level.damage;
            return { value: null, display: d ? escapeHtml(replaceEquipCodes(d)) : '-' };
        },
    });

    cols.push({
        key: 'coefficient', label: '데미지 수정배율', icon: null, dir: 'higher',
        resolve: (equip, level) => {
            const wp = getPrimaryMergedWeapon(equip, level);
            const c = wp && wp.corrected != null ? wp.corrected : null;
            return { value: c, display: c != null ? `${c}%` : '-' };
        },
    });

    cols.push({
        key: 'reload', label: '사속', icon: null, dir: 'lower',
        resolve: (equip, level) => {
            const r = getReloadValue(equip, level);
            return { value: r, display: r != null ? `${r}s` : '-' };
        },
    });

    for (let a = 0; a < 3; a++) {
        cols.push({
            key: `dps${a}`, label: `${a === 0 ? '이론 DPS · ' : ''}${ARMOR_LABELS[a]}`, icon: null, dir: 'higher',
            resolve: (equip, level) => getDpsCell(equip, level, a),
        });
    }

    cols.push({
        key: 'siren', label: '대형 작전 세이렌 증가 대미지', icon: null, dir: 'higher',
        resolve: (equip, level) => {
            const stats = getLevelStatistics(level.id);
            const siren = stats && stats.anti_siren ? stats.anti_siren : null;
            return { value: siren, display: siren != null ? `${(siren / 100).toFixed(0)}%` : '-' };
        },
    });

    return cols;
}

function freezeColumns(items) {
    const levels = items.map(it => it.equip.levels[it.level] || it.equip.levels[0]);
    const defs = getCompareColumns(items);
    const pseudoRows = defs.map(col => ({
        key: col.key, dir: col.dir,
        cells: items.map((it, i) => col.resolve(it.equip, levels[i])),
    }));
    const surviving = new Set(buildComparisonRows(pseudoRows).map(r => r.key));
    return defs.filter(col => surviving.has(col.key));
}

function renderCompareTable() {
    const headCols = state.compareColumns.map(col =>
        `<th class="compare-stat-head" title="${col.label}">${col.icon ? `<img class="stat-icon" src="${escapeHtml(col.icon)}" alt="">` : ''}${col.label}</th>`
    ).join('');

    return `
        <div class="compare-stats-section">
            <div class="compare-table-scroll scroll-styled">
                <table class="compare-table compare-table--rows">
                    <thead>
                        <tr>
                            <th class="compare-corner">장비</th>
                            <th class="compare-level-head">강화</th>
                            ${headCols}
                        </tr>
                    </thead>
                    <tbody id="compareTableBody">
                        ${renderCompareBodyRows()}
                    </tbody>
                </table>
            </div>
        </div>
    `;
}

function resolveCompareMatrix() {
    const items = state.compareItems;
    const levels = items.map(it => it.equip.levels[it.level] || it.equip.levels[0]);
    return state.compareColumns.map(col => {
        const cells = items.map((it, i) => col.resolve(it.equip, levels[i]));
        const flags = compareRowFlags(cells.map(c => c.value), col.dir);
        return { col, cells, flags };
    });
}

function cellClass(col, flag) {
    const neutral = col.dir === 'none' ? '' : 'compare-equal';
    const tone = flag === 'best' ? 'compare-better' : flag === 'worst' ? 'compare-worse' : neutral;
    return `compare-data-cell ${tone}`.trim();
}

function renderCompareBodyRows() {
    const matrix = resolveCompareMatrix();
    return state.compareItems.map((it, i) => {
        const dataCells = matrix.map(({ col, cells, flags }, ci) =>
            `<td id="cmpCell-${i}-${ci}" class="${cellClass(col, flags[i])}">${cells[i].display}</td>`
        ).join('');
        return `<tr>${renderEquipCell(it, i)}${renderLevelCell(it, i)}${dataCells}</tr>`;
    }).join('');
}

function renderEquipCell(it, i) {
    const iconUrl = getEquipIconUrl(it.equip.icon);
    const name = escapeHtml(it.equip.name);
    const pattern = getFiringPatternValue(it.equip, it.equip.levels[it.level] || it.equip.levels[0]);
    const removeBtn = state.compareItems.length > 2
        ? `<button class="compare-col-remove" data-col="${i}" type="button" aria-label="비교에서 제거" title="비교에서 제거"><span class="material-symbols-outlined">close</span></button>`
        : '';
    return `<td class="compare-equip-cell">
        <div class="compare-equip-id">
            ${removeBtn}
            <div class="compare-slot-icon">
                <img class="equip-icon-bg-img" src="${getRarityBgUrl(it.equip.rarity)}" alt="">
                ${iconUrl ? `<img class="equip-icon-img" src="${iconUrl}" alt="${name}">` : ''}
            </div>
            <div class="compare-equip-meta">
                <span class="compare-col-name" title="${name}">${name}</span>
                ${pattern ? `<span class="compare-equip-pattern" title="${escapeHtml(pattern)}">${escapeHtml(pattern)}</span>` : ''}
            </div>
        </div>
    </td>`;
}

function renderLevelCell(it, i) {
    const maxLevel = getVisibleLevelCount(it.equip);
    if (maxLevel <= 1) return `<td class="compare-level-cell"><span class="compare-level-value">—</span></td>`;
    return `<td class="compare-level-cell">
        <input type="range" min="0" max="${maxLevel - 1}" value="${it.level}" data-col="${i}" class="compare-level-input" aria-label="${escapeHtml(it.equip.name)} 강화 단계">
        <span class="compare-level-value" id="compareLevelValue${i}">${formatLevel(it.level)}</span>
    </td>`;
}

function getAttrCell(equip, level, attrKey) {
    const attr = (equip.attr_info || []).find(a => a.key === attrKey);
    if (!attr) return { value: null, display: '-' };
    const raw = level[`attr_${attr.index}_value`];
    const n = parseFloat(raw);
    if (raw == null || raw === '' || Number.isNaN(n)) return { value: null, display: '-' };
    return { value: n, display: escapeHtml(String(raw)) };
}

function getReloadValue(equip, level) {
    return reloadMaxToSeconds(getPrimaryWeaponProperty(equip, level)?.reload_max);
}

/** An aircraft lists its strafing gun (type 4) first, so take its first ordnance; an AA mount has only guns. */
function getPrimaryMergedWeapon(equip, level) {
    const weapons = getMergedWeaponProperties(equip, level);
    return weapons.find((w) => w.type !== 4) || weapons[0] || null;
}

function getFiringPatternValue(equip, level) {
    const wp = getPrimaryMergedWeapon(equip, level);
    return wp ? getFiringPattern(wp) : null;
}

function getDpsCell(equip, level, armorIndex) {
    const result = getTheoreticalSurfaceDps(equip, level);
    const dps = result ? result.dps[armorIndex] : null;
    if (dps == null) return { value: null, display: '-' };
    const mod = result.mods ? result.mods[armorIndex] : null;
    const modLabel = mod != null ? `<span class="compare-dps-mod">${Math.round(mod * 100)}%</span>` : '';
    return { value: dps, display: `<span class="compare-dps-val">${formatDps(dps)}</span>${modLabel}` };
}

function setupCompareListeners() {
    document.querySelectorAll('#compareModalBody .compare-level-input').forEach(input => {
        input.addEventListener('input', (e) => {
            const col = parseInt(e.target.dataset.col);
            if (!state.compareItems[col]) return;
            state.compareItems[col].level = parseInt(e.target.value);
            const valueEl = document.getElementById(`compareLevelValue${col}`);
            if (valueEl) valueEl.textContent = formatLevel(state.compareItems[col].level);
            refreshCompareCells();
        });
    });

    document.querySelectorAll('#compareModalBody .compare-col-remove').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const col = parseInt(e.currentTarget.dataset.col);
            state.compareItems.splice(col, 1);
            setUrlParams({ compare: state.compareItems.map(it => it.equip.id).join(',') }, { replace: true });
            rerenderCompareModal();
        });
    });
}

function refreshCompareCells() {
    resolveCompareMatrix().forEach(({ col, cells, flags }, ci) => {
        cells.forEach((c, i) => {
            const el = document.getElementById(`cmpCell-${i}-${ci}`);
            if (!el) return;
            el.className = cellClass(col, flags[i]);
            el.innerHTML = c.display;
        });
    });
}

function rerenderCompareModal() {
    const modalBody = document.getElementById('compareModalBody');
    if (!modalBody) return;
    state.compareColumns = freezeColumns(state.compareItems);
    modalBody.innerHTML = renderCompareTable();
    setupCompareListeners();
}
