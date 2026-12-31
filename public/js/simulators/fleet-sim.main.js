import {
    getUrlParam,
    setUrlParams,
    showToast,
    setupModal,
    openModal,
    closeModal,
    getStorageItem,
    setStorageItem,
    createMaterialIcon,
    renderStatus,
    syncedStorage,
    IMG_FALLBACKS,
    createImgElement,
    showElement,
    toggleElement,
} from '../utils.js';
import {
    MAX_SAVE_SLOTS, MAX_FLEETS, MAX_SUB_FLEETS, SUB_FLEET_SIZE, SUPPORT_SIZE, SAVES_VERSION,
    parseSaves, migrateSaves, serializeFleet, deserializeFleet, serializeSections, deserializeSections,
    clampLevel, encodeFleetConfig, decodeFleetConfig, presetCode, defaultWindow,
    SLOT_COUNT, slotRef, slotRow, emptySlots,
} from './fleet-sim.saves.js';

import {
    setup as setupData,
    loadAllData,
    getShipByGid,
    getShipForSlot,
    getEquipById,
    getMaxEnhanceLevel,
    getMetaBoss,
    getShipPortraitUrl,
    getEquipIconUrl,
    getRarityBgUrl,
    getSPWeaponIconUrl,
    getDedicatedSPWeapon,
    getSPWeaponById,
} from './fleet-sim.data.js';

import { setup as setupCalc, getShipTypeTechCaps } from './fleet-sim.calc.js';
import { hasFateSimulation } from './fleet-sim.skills.js';
import { TECH_OVERRIDE_VERSION, parseTechOverride, shipTypeTechFromProgress } from './fleet-sim.tech.js';
import { setupTechUI, openTechModal } from './fleet-sim.tech-ui.js';
import { setup as setupUI, renderFleet, toggleStats, clearDamageCache } from './fleet-sim.ui.js';
import { setup as setupCardPop, toggleCardPop, closeCardPop, readBulk } from './fleet-sim.card-menu.js';
import { setup as setupPicker, openShipPicker, openEquipPicker, openSPWeaponPicker, openBossPicker } from './fleet-sim.picker.js';
import { setup as setupEquipCodeUI, openEquipCodeModal, gearEntries, gearContext } from './fleet-sim.equip-code-ui.js';
import { planImport } from './fleet-sim.code-apply.js';
import { setGear, swapGear, withShip, swapShip } from './fleet-sim.alternatives.js';

const STORAGE_KEY = 'fleetSimSaves';

const savesStore = syncedStorage(STORAGE_KEY, {
    version: SAVES_VERSION,
    parse: parseSaves,
    migrate: migrateSaves,
    onRemoteChange: () => {
        const modal = document.getElementById('saveLoadModal');
        // `.active` is openModal's own open marker; do not read style.display.
        if (modal && modal.classList.contains('active')) _renderSaveSlotList();
    },
});

const techStore = syncedStorage('fleetSimTechOverride', {
    version: TECH_OVERRIDE_VERSION,
    parse: parseTechOverride,
    onRemoteChange: (next) => {
        state.techOverride = next;
        renderFleet();
    },
});

const state = {
    // Slots 0-2 = main (back row), 3-5 = vanguard (front row).
    fleets: [new Array(6).fill(null)],
    activeFleet: 0,
    get ships() { return this.fleets[this.activeFleet]; },
    set ships(v) { this.fleets[this.activeFleet] = v; },

    subFleets: [emptySlots(SUB_FLEET_SIZE)],
    activeSubFleet: 0,
    support: emptySlots(SUPPORT_SIZE),
    scope: 'main',
    getSlot(slot) { const r = slotRef(this, slot); return r ? r[0][r[1]] : null; },
    setSlot(slot, v) { const r = slotRef(this, slot); if (r) r[0][r[1]] = v; },

    shipData: [],
    shipByGid: {},
    equipLiteData: [],
    equipById: {},
    equipFullData: null,
    weaponPropertyData: null,
    passiveSkillData: null,
    shipGroupData: null,
    presets: [],
    techOverride: {},

    shipTypeData: {},
    nationalityData: {},
    equipTypeData: {},

    damageTarget: _loadDamageTarget(),
};

/**
 * getStorageItem returns a RAW string and setStorageItem stores AS-IS, so JSON both ways. A function
 * declaration, so the state initializer above can call it.
 */
function _loadDamageTarget() {
    const fallback = { kind: 'preset', presetKey: 'heavy', adapt: 'base', difficulty: 'hard', bossId: null, tier: null, overrides: {}, window: defaultWindow('preset') };
    const raw = getStorageItem('fleetSimDamageTarget', null);
    if (raw) {
        try {
            const t = JSON.parse(raw);
            // A stored META target at 90 carries a default, not a choice: META runs 80s.
            if (t && t.kind === 'meta' && t.window === 90) t.window = defaultWindow('meta');
            if (t && (t.presetKey || t.bossId)) return { ...fallback, ...t, overrides: { ...(t.overrides || {}) } };
        } catch { /* malformed — fall through to defaults */ }
    }
    return fallback;
}

export function setDamageTarget(patch) {
    _applyDamageTarget(patch);
    renderFleet();
}

/** No render, for callers that render right afterwards: renderFleet fans out into four async damage sims. */
function _applyDamageTarget(patch) {
    state.damageTarget = { ...state.damageTarget, ...patch };
    setStorageItem('fleetSimDamageTarget', JSON.stringify(state.damageTarget));
}

const VIEW_KEY = 'fleetSimView';
const DRAWER_KEY = 'fleetSimDrawer';

const PHONE = matchMedia('(max-width: 768px)');
const DOCKED = matchMedia('(min-width: 1280px)');

function _applyView(view) {
    const mode = ['compact', 'full'].includes(view) ? view : (PHONE.matches ? 'compact' : 'full');
    document.querySelectorAll('.fleet-grid').forEach((grid) => { grid.dataset.view = mode; });
    document.querySelectorAll('[data-action="set-view"]').forEach((btn) => _markActive(btn, btn.dataset.view === mode));
}

function _markActive(btn, on) {
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-pressed', String(on));
}

const _drawerOpen = () => document.getElementById('result-drawer').classList.contains('is-open');

function _setDrawer(open) {
    document.getElementById('result-drawer').classList.toggle('is-open', open);
    document.getElementById('result-backdrop').classList.toggle('visible', open && !DOCKED.matches);
    document.getElementById('result-strip').setAttribute('aria-expanded', String(open));
}

const _restoreDrawer = () => _setDrawer(DOCKED.matches && getStorageItem(DRAWER_KEY, 'open') !== 'closed');

function _toggleDrawer() {
    const open = !_drawerOpen();
    document.getElementById('result-drawer').classList.add('is-animated');
    _setDrawer(open);
    if (DOCKED.matches) setStorageItem(DRAWER_KEY, open ? 'open' : 'closed');
    // Each state hides the control that was just pressed, so hand focus to its twin.
    document.getElementById(open ? 'result-close' : 'result-strip').focus({ preventScroll: true });
}

const SCOPE_SLOTS = { main: [0, 6], sub: [6, 9], support: [9, 15] };

function _setScope(scope) {
    state.scope = SCOPE_SLOTS[scope] ? scope : 'main';
    document.querySelectorAll('[data-scope-panel]').forEach((el) => toggleElement(el, el.dataset.scopePanel === state.scope));
    document.querySelectorAll('[data-action="switch-scope"]').forEach((btn) => _markActive(btn, btn.dataset.scope === state.scope));
    _renderAllFleetTabs();
}

function _scopeConfigs() {
    const [from, to] = SCOPE_SLOTS[state.scope];
    const out = [];
    for (let slot = from; slot < to; slot++) {
        const cfg = state.getSlot(slot);
        if (cfg) out.push(cfg);
    }
    return out;
}

function _scopeTitle() {
    if (state.scope === 'support') return '지원함대';
    const g = FLEET_GROUPS[state.scope];
    return g.name(state[g.active]);
}

function _applyBulk() {
    const { level, affinity } = readBulk();
    const lv = parseInt(level, 10);
    if (!(lv >= 1 && lv <= 125)) { showToast('레벨은 1~125 사이로 입력하세요', 'error'); return; }
    const configs = _scopeConfigs();
    for (const cfg of configs.flatMap((c) => [c, c.alt])) if (cfg) { cfg.level = lv; cfg.affinity = affinity; }
    closeCardPop();
    renderFleet();
    showToast(`${_scopeTitle()} ${configs.length}척에 적용했습니다`, 'success');
}

const FLEET_GROUPS = {
    main: {
        el: 'fleet-tabs', list: 'fleets', active: 'activeFleet', max: MAX_FLEETS, size: 6,
        name: (i) => `${i + 1}함대`, add: '함대 추가', remove: '함대 삭제',
        del: (i) => `${i + 1}함대를 삭제할까요?`, damage: true,
    },
    sub: {
        el: 'sub-fleet-tabs', list: 'subFleets', active: 'activeSubFleet', max: MAX_SUB_FLEETS, size: SUB_FLEET_SIZE,
        name: (i) => `잠수함대 ${i + 1}`, add: '잠수함대 추가', remove: '잠수함대 삭제',
        del: (i) => `잠수함대 ${i + 1}을(를) 삭제할까요?`, damage: false,
    },
};

const _fleetChromeBtn = (action, icon, label, disabled, group) =>
    `<button type="button" class="btn btn-secondary btn-icon" data-action="${action}" data-group="${group}"`
    + ` title="${label}" aria-label="${label}"${disabled ? ' disabled' : ''}>`
    + `<span class="material-symbols-outlined">${icon}</span></button>`;

function _renderFleetTabs(group = 'main') {
    const g = FLEET_GROUPS[group];
    const el = document.getElementById(g.el);
    if (!el) return;
    const fleets = state[g.list];
    const tabs = fleets.map((_, i) => {
        const active = i === state[g.active] && state.scope === group;
        return `<button type="button" class="btn btn-secondary${active ? ' is-active' : ''}"`
            + ` data-action="switch-fleet" data-group="${group}" data-fleet="${i}" aria-pressed="${active}">${g.name(i)}</button>`;
    }).join('');
    const onTab = el.contains(document.activeElement) && document.activeElement.dataset.fleet != null;
    el.innerHTML = `<div class="btn-group">${tabs}</div>`
        + _fleetChromeBtn('add-fleet', 'add', g.add, fleets.length >= g.max, group)
        + _fleetChromeBtn('remove-fleet', 'close', g.remove, fleets.length <= 1, group);
    if (onTab) el.querySelector('.is-active')?.focus();
}

function _renderAllFleetTabs() {
    for (const group of Object.keys(FLEET_GROUPS)) _renderFleetTabs(group);
}

const _group = (el) => (FLEET_GROUPS[el.dataset.group] ? el.dataset.group : 'main');

function _switchFleet(index, group = 'main') {
    if (state.scope !== group) _setScope(group);
    const g = FLEET_GROUPS[group];
    if (!Number.isInteger(index) || index < 0 || index >= state[g.list].length) return;
    if (index === state[g.active]) return;
    state[g.active] = index;
    if (g.damage) clearDamageCache();
    _renderFleetTabs(group);
    renderFleet();
}

function _addFleet(group = 'main') {
    const g = FLEET_GROUPS[group];
    if (state[g.list].length >= g.max) return;
    state[g.list].push(emptySlots(g.size));
    _switchFleet(state[g.list].length - 1, group);
}

function _removeFleet(group = 'main') {
    const g = FLEET_GROUPS[group];
    const fleets = state[g.list];
    if (fleets.length <= 1) return;
    if (state.scope !== group) _setScope(group);
    const index = state[g.active];
    if (fleets[index].some(Boolean) && !confirm(g.del(index))) return;
    fleets.splice(index, 1);
    state[g.active] = Math.max(0, index - 1);
    if (g.damage) clearDamageCache();
    _renderFleetTabs(group);
    renderFleet();
}

function _fitDrawer() {
    const drawer = document.getElementById('result-drawer');
    const column = drawer.parentElement;
    if (!DOCKED.matches) { column.style.minHeight = ''; return; }
    const stick = parseFloat(getComputedStyle(drawer).top);
    const floor = window.innerHeight - (stick - document.querySelector('.navbar').offsetHeight);
    const { top } = column.getBoundingClientRect();
    column.style.minHeight = `${floor - top - window.scrollY}px`;
    const bottom = Math.min(floor, column.getBoundingClientRect().bottom);
    drawer.style.setProperty('--panel-max', `${bottom - Math.max(top, stick)}px`);
}

async function init() {
    // Before the data load, so the wrong view does not flash.
    _applyView(getStorageItem(VIEW_KEY, null));
    _restoreDrawer();
    DOCKED.addEventListener('change', _restoreDrawer);
    // Animate the toggle only; a window resize must not slide the drawer around.
    const drawer = document.getElementById('result-drawer');
    drawer.addEventListener('transitionend', (e) => {
        if (e.target === drawer || e.target.id === 'result-panel') drawer.classList.remove('is-animated');
    });
    // The navbar wraps to two lines at some widths; the drawer sits right under it.
    const navbar = document.querySelector('.navbar');
    const layout = new ResizeObserver(() => {
        drawer.style.setProperty('--navbar-height', `${navbar.offsetHeight}px`);
        _fitDrawer();
    });
    for (const el of [navbar, document.body]) layout.observe(el);
    window.addEventListener('scroll', _fitDrawer, { passive: true });
    window.addEventListener('resize', _fitDrawer);

    setupData(state);
    setupCalc(state);
    setupUI(state);
    setupCardPop(state);
    setupPicker(state, {
        onShipSelected: handleShipSelected,
        onEquipSelected: handleEquipSelected,
        onSPWeaponSelected: handleSPWeaponSelected,
        onTargetSelected: handleTargetSelected,
    });
    setupEquipCodeUI(state, {
        onApplied: () => renderFleet(),
        onShipSelected: handleShipSelected,
    });

    await loadAllData();
    // Overrides clamp against the roster ceiling, which needs ship_group_data —
    // so they load after, never in the module-scope store construction.
    state.techOverride = techStore.load();

    const fleetParam = getUrlParam('fleet');
    if (fleetParam) {
        restoreFromUrl(fleetParam);
    }

    setupEventListeners();

    setupModal('saveLoadModal', { restoreFocus: true });
    setupModal('presetModal', { restoreFocus: true });
    setupTechUI(state, {
        caps: getShipTypeTechCaps,
        derived: () => shipTypeTechFromProgress(state.shipGroupData, _trackerProgress()),
        onChange: () => { techStore.save(state.techOverride); renderFleet(); },
    });

    if (state.presets.length) showElement('preset-btn');

    _renderAllFleetTabs();
    renderFleet();
}

function _trackerProgress() {
    const raw = getStorageItem('shipgirlTrackerProgress', null);
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
}

function setupEventListeners() {
    const page = document.querySelector('.fleet-sim-page');
    if (!page) return;

    page.addEventListener('click', (e) => {
        const target = e.target;

        const addBtn = target.closest('.ship-card-add');
        if (addBtn) {
            const slot = _getSlot(addBtn);
            if (slot !== -1) openShipPicker(slot);
            return;
        }

        const actionEl = target.closest('[data-action]');
        if (!actionEl) return;

        const action = actionEl.dataset.action;
        const slot = _getSlot(actionEl);

        switch (action) {
            case 'set-view': {
                _applyView(actionEl.dataset.view);
                setStorageItem(VIEW_KEY, actionEl.dataset.view);
                break;
            }
            case 'toggle-drawer': {
                _toggleDrawer();
                break;
            }
            case 'switch-scope': {
                _setScope(actionEl.dataset.scope);
                break;
            }
            case 'open-config': {
                toggleCardPop(e, actionEl, 'config', slot);
                break;
            }
            case 'open-menu': {
                toggleCardPop(e, actionEl, 'menu', slot);
                break;
            }
            case 'open-bulk': {
                toggleCardPop(e, actionEl, 'bulk', null, { title: _scopeTitle(), count: _scopeConfigs().length });
                break;
            }
            case 'apply-bulk': {
                _applyBulk();
                break;
            }
            case 'open-tech': {
                openTechModal();
                break;
            }
            case 'switch-fleet': {
                _switchFleet(parseInt(actionEl.dataset.fleet, 10), _group(actionEl));
                break;
            }
            case 'add-fleet': {
                _addFleet(_group(actionEl));
                break;
            }
            case 'remove-fleet': {
                _removeFleet(_group(actionEl));
                break;
            }
            case 'change-ship': {
                if (slot !== -1) openShipPicker(slot);
                break;
            }
            case 'remove-ship': {
                if (slot !== -1) {
                    state.setSlot(slot, null);
                    renderFleet();
                }
                break;
            }
            case 'change-equip': {
                const equipIndex = _getEquipIndex(actionEl);
                if (slot !== -1 && equipIndex !== -1) {
                    openEquipPicker(slot, equipIndex);
                }
                break;
            }
            case 'swap-ship': {
                state.setSlot(slot, swapShip(state.getSlot(slot)));
                _renderSwap(actionEl);
                break;
            }
            case 'swap-equip': {
                swapGear(state.getSlot(slot), _getEquipIndex(actionEl));
                _renderSwap(actionEl);
                break;
            }
            case 'change-equip-level': {
                const equipIndex = _getEquipIndex(actionEl);
                if (slot !== -1 && equipIndex !== -1) {
                    _showEnhancePopover(actionEl, slot, equipIndex);
                }
                break;
            }
            case 'change-sp-weapon': {
                if (slot !== -1) openSPWeaponPicker(slot);
                break;
            }
            case 'change-sp-level': {
                if (slot !== -1) _showSPLevelPopover(actionEl, slot);
                break;
            }
            case 'equip-code': {
                if (slot !== -1 && state.getSlot(slot)) openEquipCodeModal(slot);
                break;
            }
            case 'step-level': {
                if (slot !== -1) {
                    const dir = parseInt(actionEl.dataset.dir, 10) || 0;
                    _stepLevel(slot, dir, e.shiftKey);
                }
                break;
            }
            case 'edit-level': {
                if (slot !== -1) _inlineEditLevel(actionEl, slot);
                break;
            }
            case 'toggle-stats': {
                if (slot !== -1) toggleStats(slot);
                break;
            }
            case 'dmg-adapt': {
                setDamageTarget({ adapt: actionEl.dataset.adapt });
                break;
            }
            case 'dmg-difficulty': {
                setDamageTarget({ difficulty: actionEl.dataset.difficulty });
                break;
            }
            case 'dmg-open-picker': {
                openBossPicker();
                break;
            }
        }
    });

    page.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !DOCKED.matches && _drawerOpen()) { _toggleDrawer(); return; }
        const tab = e.target.closest('[data-action="switch-fleet"]');
        if (tab && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            const count = state[FLEET_GROUPS[_group(tab)].list].length;
            e.preventDefault();
            _switchFleet((Number(tab.dataset.fleet) + (e.key === 'ArrowRight' ? 1 : count - 1)) % count, _group(tab));
            return;
        }
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const target = e.target;
        if (target instanceof HTMLButtonElement || target instanceof HTMLSelectElement || target instanceof HTMLInputElement) return;

        const actionEl = target.closest('[data-action]');
        if (!actionEl) return;

        e.preventDefault();
        actionEl.click();
    });

    page.addEventListener('change', (e) => {
        const target = e.target;
        const actionEl = target.closest('[data-action]');
        if (!actionEl) return;

        const action = actionEl.dataset.action;
        const slot = _getSlot(actionEl);

        if (action === 'change-affinity' && slot !== -1) {
            const slotConfig = state.getSlot(slot);
            if (slotConfig) {
                slotConfig.affinity = actionEl.value;
                renderFleet();
            }
        }

        if (action === 'toggle-retrofit' && slot !== -1) {
            const slotConfig = state.getSlot(slot);
            if (slotConfig) {
                slotConfig.retrofit = actionEl.checked;
                renderFleet();
            }
        }

        if (action === 'toggle-fate' && slot !== -1) {
            const slotConfig = state.getSlot(slot);
            if (slotConfig) {
                slotConfig.fate = actionEl.checked;
                renderFleet();
            }
        }

        if (action === 'dmg-tier') {
            const tier = Number(actionEl.value);
            if (!Number.isNaN(tier)) setDamageTarget({ tier });
        }
    });

    // Debounced: each edit triggers a full renderFleet + 4 async damage calcs.
    let _dmgEditTimer = null;
    let _dmgWindowTimer = null;
    page.addEventListener('input', (e) => {
        const winEl = e.target.closest('[data-action="dmg-window"]');
        if (winEl) {
            const raw = winEl.value.trim();
            clearTimeout(_dmgWindowTimer);
            _dmgWindowTimer = setTimeout(() => {
                const n = Number(raw);
                if (Number.isFinite(n) && n >= 10 && n <= 600) {
                    setDamageTarget({ window: Math.round(n) });
                }
            }, 300);
            return;
        }

        const actionEl = e.target.closest('[data-action="dmg-edit"]');
        if (!actionEl) return;
        const field = actionEl.dataset.field;
        if (!field) return;
        const raw = actionEl.value.trim();
        clearTimeout(_dmgEditTimer);
        _dmgEditTimer = setTimeout(() => {
            const overrides = { ...state.damageTarget.overrides };
            if (raw === '') {
                delete overrides[field];
            } else {
                overrides[field] = Number(raw);
            }
            setDamageTarget({ overrides });
        }, 250);
    });

    for (const grid of document.querySelectorAll('.ship-card-grid')) {

        grid.addEventListener('dragstart', (e) => {
            const card = e.target.closest('.ship-card');
            if (!card || card.classList.contains('ship-card--empty')) { e.preventDefault(); return; }
            card.classList.add('dragging');
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', card.dataset.slot);
        });

        grid.addEventListener('dragend', (e) => {
            const card = e.target.closest('.ship-card');
            if (card) card.classList.remove('dragging');
            grid.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
        });

        grid.addEventListener('dragover', (e) => {
            const card = e.target.closest('.ship-card');
            if (!card) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            card.classList.add('drag-over');
        });

        grid.addEventListener('dragleave', (e) => {
            const card = e.target.closest('.ship-card');
            if (card) card.classList.remove('drag-over');
        });

        grid.addEventListener('drop', (e) => {
            e.preventDefault();
            const targetCard = e.target.closest('.ship-card');
            if (!targetCard) return;
            targetCard.classList.remove('drag-over');

            const sourceSlot = parseInt(e.dataTransfer.getData('text/plain'), 10);
            const targetSlot = parseInt(targetCard.dataset.slot, 10);
            if (isNaN(sourceSlot) || isNaN(targetSlot) || sourceSlot === targetSlot) return;

            if (slotRow(sourceSlot) !== slotRow(targetSlot)) return;

            const temp = state.getSlot(sourceSlot);
            state.setSlot(sourceSlot, state.getSlot(targetSlot));
            state.setSlot(targetSlot, temp);
            renderFleet();
        });
    }

    const presetBtn = document.getElementById('preset-btn');
    if (presetBtn) {
        presetBtn.addEventListener('click', handleOpenPresets);
    }

    const saveLoadBtn = document.getElementById('save-load-btn');
    if (saveLoadBtn) {
        saveLoadBtn.addEventListener('click', handleOpenSaveLoad);
    }

    const shareBtn = document.getElementById('share-btn');
    if (shareBtn) {
        shareBtn.addEventListener('click', handleShare);
    }

    const saveBtn = document.getElementById('save-btn');
    if (saveBtn) {
        saveBtn.addEventListener('click', handleSave);
    }
}

function _getSlot(el) {
    const slot = el.dataset.slot;
    if (slot == null) return -1;
    const num = parseInt(slot, 10);
    return (isNaN(num) || num < 0 || num >= SLOT_COUNT) ? -1 : num;
}

function _getEquipIndex(el) {
    const idx = el.dataset.equipIndex;
    if (idx == null) return -1;
    const num = parseInt(idx, 10);
    return (isNaN(num) || num < 0 || num > 4) ? -1 : num;
}

/** The card is rebuilt, so the button that was pressed has to be found again for the keyboard. */
function _renderSwap({ dataset: { action, slot, equipIndex } }) {
    renderFleet();
    const at = equipIndex === undefined ? '' : `[data-equip-index="${equipIndex}"]`;
    document.querySelector(`[data-action="${action}"][data-slot="${slot}"]${at}`)?.focus({ preventScroll: true });
}

function _newShip(gid) {
    const ship = getShipByGid(gid);
    return {
        gid,
        level: 125,
        affinity: 'love',
        equips: new Array(5).fill(null),
        spWeapon: _defaultSPWeapon(ship),
        retrofit: ship?.retrofit ? true : undefined,
        fate: hasFateSimulation(ship) ? true : undefined,
    };
}

/** She starts with what fits her of the main ship's gear, by the rules a pasted 장비 코드 follows. */
function _newAltShip(slotIndex, gid) {
    const alt = _newShip(gid);
    const plan = planImport(gearEntries(state.getSlot(slotIndex)), gearContext(alt, getShipForSlot(gid, slotIndex)));
    for (const { slot, baseId, level } of plan.apply) setGear(alt, slot, { id: baseId, level });
    if (plan.sp && !alt.spWeapon) alt.spWeapon = { id: plan.sp.baseId, level: plan.sp.level };
    return alt;
}

function handleShipSelected(slotIndex, gid, asAlt = false) {
    const card = state.getSlot(slotIndex);
    if (!asAlt) state.setSlot(slotIndex, withShip(card, _newShip(gid)));
    else if (gid) card.alt = _newAltShip(slotIndex, gid);
    else delete card.alt;
    renderFleet();
}

function _defaultSPWeapon(ship) {
    if (!ship?.sp_weapon) return null;
    const dedicated = getDedicatedSPWeapon(ship.gid);
    if (!dedicated) return null;
    return { id: Number(dedicated.id), level: _spMaxLevel(dedicated.id) };
}

/** SP weapons run to levels.length - 1 (+10, except 슈퍼 레인보우 망치 1호 at +0). */
function _spMaxLevel(spWeaponId) {
    const w = getSPWeaponById(spWeaponId);
    return Math.max(0, (w?.levels?.length || 11) - 1);
}

function _fillDedicatedSP(ships) {
    for (const slot of ships.flatMap((s) => [s, s?.alt])) {
        if (!slot || slot.spWeapon !== undefined) continue;
        slot.spWeapon = _defaultSPWeapon(getShipByGid(slot.gid));
    }
    return ships;
}

function handleEquipSelected(slotIndex, equipIndex, equipId, level, asAlt = false) {
    const slotConfig = state.getSlot(slotIndex);
    if (!slotConfig) return;
    setGear(slotConfig, equipIndex, equipId ? { id: equipId, level: clampLevel(level, 0, 13) } : null, asAlt);
    renderFleet();
}

function handleSPWeaponSelected(slotIndex, spWeaponId, maxLevel) {
    const slotConfig = state.getSlot(slotIndex);
    if (!slotConfig) return;
    slotConfig.spWeapon = spWeaponId
        ? { id: spWeaponId, level: clampLevel(maxLevel, 0, _spMaxLevel(spWeaponId)) }
        : null;
    renderFleet();
}

function handleTargetSelected(sel) {
    if (sel.kind === 'meta') {
        setDamageTarget({ kind: 'meta', bossId: sel.bossId, tier: sel.tier ?? null, window: defaultWindow('meta') });
    } else {
        setDamageTarget({ kind: 'preset', presetKey: sel.presetKey, window: defaultWindow('preset') });
    }
}

function _stepLevel(slotIndex, dir, shiftKey) {
    const slotConfig = state.getSlot(slotIndex);
    if (!slotConfig) return;
    const step = shiftKey ? 10 : 1;
    slotConfig.level = Math.max(1, Math.min(125, (slotConfig.level || 125) + dir * step));
    renderFleet();
}

function _inlineEditLevel(el, slotIndex) {
    const slotConfig = state.getSlot(slotIndex);
    if (!slotConfig) return;

    const current = slotConfig.level || 125;
    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'stepper-edit';
    input.value = current;
    input.min = 1;
    input.max = 125;

    let done = false; // re-rendering drops the focused input, which fires blur again
    const finish = (save) => {
        if (done) return;
        done = true;
        const parsed = parseInt(input.value, 10);
        if (save && parsed >= 1 && parsed <= 125) slotConfig.level = parsed;
        renderFleet();
    };

    input.addEventListener('blur', () => finish(true));
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        if (e.key === 'Escape') finish(false);
    });

    el.replaceWith(input);
    input.select();
}

let _activePopover = null;

function _closeActivePopover() {
    if (_activePopover) {
        _activePopover.remove();
        _activePopover = null;
    }
}

/** Appended to document.body: inside the card, overflow:hidden would clip it. */
function _showLevelPopover(badge, min, max, currentVal, onChange, onCommit) {
    _closeActivePopover();

    const popover = document.createElement('div');
    popover.className = 'enhance-popover';
    popover.innerHTML = `
        <input type="range" min="${min}" max="${max}" value="${currentVal}" />
        <span class="enhance-level-display">+${currentVal}</span>
    `;

    const rect = badge.getBoundingClientRect();
    popover.style.position = 'fixed';
    popover.style.left = `${rect.right}px`;
    popover.style.top = `${rect.top - 4}px`;
    popover.style.visibility = 'hidden';
    document.body.appendChild(popover);
    const popoverHeight = popover.offsetHeight;
    popover.style.top = `${rect.top - 4 - popoverHeight}px`;
    popover.style.visibility = '';

    const slider = popover.querySelector('input[type="range"]');
    const display = popover.querySelector('.enhance-level-display');

    let _outsideHandler = null;
    const cleanup = () => {
        if (_outsideHandler) {
            document.removeEventListener('pointerdown', _outsideHandler);
            _outsideHandler = null;
        }
        _closeActivePopover();
    };

    slider.addEventListener('input', () => {
        const val = parseInt(slider.value, 10);
        display.textContent = `+${val}`;
        onChange(val);
    });

    slider.addEventListener('change', () => {
        cleanup();
        onCommit();
    });

    _activePopover = popover;

    _outsideHandler = (e) => {
        if (!popover.contains(e.target) && e.target !== badge) {
            cleanup();
            onCommit();
        }
    };
    requestAnimationFrame(() => document.addEventListener('pointerdown', _outsideHandler));

    slider.focus();
}

function _showEnhancePopover(badge, slotIndex, equipIndex) {
    const eq = state.getSlot(slotIndex)?.equips?.[equipIndex];
    if (!eq) return;

    const equipInfo = getEquipById(eq.id);
    const maxLevel = getMaxEnhanceLevel(equipInfo);

    _showLevelPopover(badge, 0, maxLevel, eq.level || 0,
        (val) => { eq.level = val; badge.textContent = `+${val}`; },
        () => renderFleet()
    );
}

function _showSPLevelPopover(badge, slotIndex) {
    const sp = state.getSlot(slotIndex)?.spWeapon;
    if (!sp) return;

    _showLevelPopover(badge, 0, _spMaxLevel(sp.id), sp.level || 0,
        (val) => { sp.level = val; badge.textContent = `+${val}`; },
        () => renderFleet()
    );
}

function handleOpenSaveLoad() {
    _renderSaveSlotList();
    openModal('saveLoadModal');

    const nameInput = document.getElementById('save-name-input');
    if (nameInput) {
        requestAnimationFrame(() => nameInput.focus());
    }
}

function handleSave() {
    if (!_hasAnyShip()) {
        showToast('저장할 편성이 없습니다', 'error');
        return;
    }

    const nameInput = document.getElementById('save-name-input');
    const name = (nameInput?.value || '').trim() || `편성 ${_getNextSlotNumber()}`;

    const saves = _getSaves();

    if (saves.length >= MAX_SAVE_SLOTS) {
        showToast(`최대 ${MAX_SAVE_SLOTS}개까지 저장할 수 있습니다`, 'error');
        return;
    }

    saves.push(_fleetRecord(name));
    savesStore.save(saves);

    if (nameInput) nameInput.value = '';
    _renderSaveSlotList();

    showToast('저장 완료', 'success');
}

function _fleetRecord(name) {
    const record = {
        name,
        timestamp: Date.now(),
        ships: serializeFleet(state.fleets[0]),
        ...serializeSections(state),
    };
    if (state.fleets.length > 1) record.fleets = state.fleets.map(serializeFleet);
    const dt = state.damageTarget;
    if (dt && dt.kind === 'meta' && dt.bossId != null) {
        record.target = { bossId: dt.bossId, tier: dt.tier ?? null };
    }
    return record;
}

function _handleLoad(saveIndex) {
    const saves = _getSaves();
    const save = saves[saveIndex];
    if (!save) return;

    state.fleets = _saveFleets(save).slice(0, MAX_FLEETS)
        .map(f => _fillDedicatedSP(deserializeFleet(f)));
    state.activeFleet = 0;
    _applySections(deserializeSections(save));
    clearDamageCache();
    closeModal('saveLoadModal');
    _setScope('main');
    renderFleet();
    showToast('불러오기 완료', 'success');
}

function _applySections({ subFleets, activeSubFleet, support }) {
    state.subFleets = subFleets.map(_fillDedicatedSP);
    state.activeSubFleet = activeSubFleet;
    state.support = _fillDedicatedSP(support);
}

/** prompt() on purpose: an inline editor would be a second focus/commit/escape implementation. */
function _handleRename(saveIndex) {
    const saves = _getSaves();
    const save = saves[saveIndex];
    if (!save) return;

    const next = (prompt('편성 이름', save.name || '') || '').trim();
    if (!next || next === save.name) return;

    // maxlength on the save input is 30; prompt() enforces nothing.
    save.name = next.slice(0, 30);
    savesStore.save(saves);
    _renderSaveSlotList();
    showToast('이름을 변경했습니다', 'success');
}

/** The record is REPLACED, not merged: a merge would leave a stale `fleets` or `target` behind. */
function _handleOverwrite(saveIndex) {
    const saves = _getSaves();
    const save = saves[saveIndex];
    if (!save) return;
    if (!_hasAnyShip()) {
        showToast('저장할 편성이 없습니다', 'error');
        return;
    }
    if (!confirm(`'${save.name}'을(를) 현재 편성으로 덮어쓸까요?`)) return;

    saves[saveIndex] = _fleetRecord(save.name);
    savesStore.save(saves);
    _renderSaveSlotList();
    showToast('덮어쓰기 완료', 'success');
}

function _handleDelete(saveIndex) {
    const saves = _getSaves();
    if (saveIndex < 0 || saveIndex >= saves.length) return;

    saves.splice(saveIndex, 1);
    savesStore.save(saves);
    _renderSaveSlotList();
    showToast('삭제 완료', 'info');
}

function _getSaves() {
    return savesStore.load();
}

function _saveFleets(save) {
    return Array.isArray(save.fleets) && save.fleets.length ? save.fleets : [save.ships];
}

function _hasAnyShip() {
    return [...state.fleets, ...state.subFleets, state.support].some(f => f.some(Boolean));
}

function _getNextSlotNumber() {
    const saves = _getSaves();
    return saves.length + 1;
}

function _renderSaveSlotList() {
    const listEl = document.getElementById('save-slot-list');
    if (!listEl) return;

    const saves = _getSaves();

    if (saves.length === 0) {
        _renderSaveEmptyState(listEl);
        return;
    }

    const frag = document.createDocumentFragment();

    for (let i = 0; i < saves.length; i++) {
        const save = saves[i];
        const date = new Date(save.timestamp);
        const dateStr = `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')}`;

        const fleets = _saveFleets(save);
        const shipCount = [...fleets, ...(save.subFleets || []), save.support].reduce(
            (n, f) => n + (Array.isArray(f) ? f.filter(s => s !== null).length : 0), 0);

        const shipNames = _getSaveShipNames(save.ships);

        const slot = document.createElement('div');
        slot.className = 'save-slot-item';
        const info = document.createElement('button');
        info.className = 'save-slot-info';
        info.type = 'button';
        info.dataset.saveIndex = String(i);
        info.title = '불러오기';

        const name = document.createElement('div');
        name.className = 'save-slot-name';
        name.textContent = save.name || '';

        const meta = document.createElement('div');
        meta.className = 'save-slot-meta';
        const count = document.createElement('span');
        count.textContent = `${shipCount}척`;
        const separator = document.createElement('span');
        separator.textContent = '·';
        const dateEl = document.createElement('span');
        dateEl.textContent = dateStr;
        meta.append(count, separator, dateEl);
        if (fleets.length > 1) {
            const fleetCount = document.createElement('span');
            fleetCount.textContent = `· ${fleets.length}함대`;
            meta.appendChild(fleetCount);
        }

        info.append(name, meta);
        if (shipNames) {
            const ships = document.createElement('div');
            ships.className = 'save-slot-ships';
            ships.textContent = shipNames;
            info.appendChild(ships);
        }

        const actions = document.createElement('div');
        actions.className = 'save-slot-actions';
        actions.append(
            _rowActionButton('save-slot-load', i, 'download', '불러오기'),
            _rowActionButton('save-slot-overwrite', i, 'save_as', '현재 편성으로 덮어쓰기', 'btn-secondary'),
            _rowActionButton('save-slot-rename', i, 'edit', '이름 변경', 'btn-secondary'),
            _rowActionButton('save-slot-delete', i, 'delete', '삭제', 'btn-danger')
        );

        const bossBadge = _bossBadge(save.target);
        if (bossBadge) slot.append(info, bossBadge, actions);
        else slot.append(info, actions);

        frag.appendChild(slot);
    }

    listEl.innerHTML = '';
    listEl.appendChild(frag);

    listEl.onclick = (e) => {
        const el = e.target.closest('[data-save-index]');
        if (!el) return;
        const idx = parseInt(el.dataset.saveIndex, 10);
        if (isNaN(idx)) return;

        if (el.classList.contains('save-slot-delete')) _handleDelete(idx);
        else if (el.classList.contains('save-slot-rename')) _handleRename(idx);
        else if (el.classList.contains('save-slot-overwrite')) _handleOverwrite(idx);
        else _handleLoad(idx);
    };
}

function _getSaveShipNames(savedShips) {
    if (!Array.isArray(savedShips)) return '';

    const names = [];
    for (const s of savedShips) {
        if (!s || !s.gid) continue;
        const ship = getShipByGid(s.gid);
        if (ship) names.push(ship.name);
    }

    if (names.length === 0) return '';
    if (names.length <= 3) return names.join(', ');
    return names.slice(0, 3).join(', ') + ` 외 ${names.length - 3}척`;
}

function _renderSaveEmptyState(listEl) {
    renderStatus(listEl, '저장된 편성이 없습니다.', 'empty', { compact: true });
}

function _rowActionButton(className, index, iconName, label, variant = 'btn-primary', datasetKey = 'saveIndex') {
    const button = document.createElement('button');
    button.className = `btn btn-sm ${variant} ${className}`;
    button.type = 'button';
    button.dataset[datasetKey] = String(index);
    button.title = label;
    button.setAttribute('aria-label', label);

    button.appendChild(createMaterialIcon(iconName));

    return button;
}

/** Test portrait-or-tier: boss-or-bossShip could emit a childless 0x0 div. */
function _bossBadge(target) {
    if (!target || target.bossId == null) return null;

    const boss = getMetaBoss(target.bossId);
    const bossShip = getShipByGid(target.bossId);
    const portraitUrl = bossShip && bossShip.skin_id ? getShipPortraitUrl(bossShip.skin_id) : '';
    const hasTier = target.tier != null;
    if (!portraitUrl && !hasTier) return null;

    const badge = document.createElement('div');
    badge.className = 'save-slot-boss';
    badge.title = (boss && boss.name) || (bossShip && bossShip.name) || '';
    if (portraitUrl) {
        badge.appendChild(createImgElement(portraitUrl, badge.title, {
            className: 'save-slot-boss-portrait',
            fallback: IMG_FALLBACKS.DEFAULT,
        }));
    }
    if (hasTier) {
        const tierChip = document.createElement('span');
        tierChip.className = 'save-slot-boss-tier';
        tierChip.textContent = `T${target.tier}`;
        badge.appendChild(tierChip);
    }
    return badge;
}

function handleOpenPresets() {
    _renderPresetList();
    openModal('presetModal');
}

/** The picture with its alternative in the corner, as on the card. */
function _withAlt(img, altImg) {
    if (!altImg) return img;
    altImg.classList.add('preset-alt');
    const stack = document.createElement('span');
    stack.className = 'preset-stack';
    stack.append(img, altImg);
    return stack;
}

/** A picture of the gear, for a list row whose button already names the ships. */
function _presetGear(cfg) {
    const gear = document.createElement('span');
    gear.className = 'preset-gear';
    gear.setAttribute('aria-hidden', 'true');
    const picture = (item, level, icon, rarity, prefix = '') => {
        const img = createImgElement(icon, '', { fallback: IMG_FALLBACKS.DEFAULT });
        img.title = `${prefix}${item.name} +${level ?? 0}`;
        img.style.backgroundImage = `url("${getRarityBgUrl(rarity)}")`;
        return img;
    };
    const equipPicture = (worn, prefix) => {
        const equip = worn && getEquipById(worn.id);
        return equip && picture(equip, worn.level, getEquipIconUrl(equip.icon), equip.rarity, prefix);
    };
    for (const worn of cfg.equips || []) {
        const img = equipPicture(worn);
        if (img) gear.appendChild(_withAlt(img, equipPicture(worn.alt, '대체: ')));
    }
    const sp = cfg.spWeapon && getSPWeaponById(cfg.spWeapon.id);
    if (sp) gear.appendChild(picture(sp, cfg.spWeapon.level, getSPWeaponIconUrl(sp.icon), sp.rarity + 1));
    return gear;
}

function _presetFleet(label, slots) {
    const fleet = document.createElement('span');
    fleet.className = 'preset-fleet';
    if (label) {
        const caption = document.createElement('span');
        caption.className = 'preset-fleet-label';
        caption.textContent = label;
        fleet.appendChild(caption);
    }
    for (const row of [slots.slice(0, 3), slots.slice(3)]) {
        const rowEl = document.createElement('span');
        rowEl.className = 'preset-fleet-row';
        for (const cfg of row) {
            const ship = cfg && getShipByGid(cfg.gid);
            if (!ship) continue;
            const img = createImgElement(getShipPortraitUrl(ship.skin_id), ship.name, { fallback: IMG_FALLBACKS.DEFAULT });
            img.title = ship.name;
            const alt = cfg.alt && getShipByGid(cfg.alt.gid);
            const altImg = alt && createImgElement(getShipPortraitUrl(alt.skin_id), '', { fallback: IMG_FALLBACKS.DEFAULT });
            if (altImg) altImg.title = `대체: ${alt.name}`;
            const shipEl = document.createElement('span');
            shipEl.className = 'preset-ship';
            shipEl.append(_withAlt(img, altImg), _presetGear(cfg));
            rowEl.appendChild(shipEl);
        }
        if (rowEl.childElementCount) fleet.appendChild(rowEl);
    }
    return fleet;
}

function _renderPresetList() {
    const listEl = document.getElementById('preset-list');
    if (!listEl) return;

    const frag = document.createDocumentFragment();
    let rendered = 0;

    state.presets.forEach((preset, i) => {
        const config = decodeFleetConfig(presetCode(preset.code), _spMaxLevel);
        if (!config || !config.fleets.some(f => f.some(Boolean))) return;
        rendered++;

        const fleets = config.fleets;
        const shipCount = [...fleets, ...config.subFleets, config.support]
            .reduce((n, f) => n + f.filter(Boolean).length, 0);

        const item = document.createElement('div');
        item.className = 'save-slot-item';

        const info = document.createElement('button');
        info.className = 'save-slot-info';
        info.type = 'button';
        info.dataset.presetIndex = String(i);

        const name = document.createElement('div');
        name.className = 'save-slot-name';
        name.textContent = preset.name || preset.id || '';

        const meta = document.createElement('div');
        meta.className = 'save-slot-meta';
        meta.textContent = fleets.length > 1
            ? `${shipCount}척 · ${fleets.length}함대`
            : `${shipCount}척`;

        const head = document.createElement('div');
        head.className = 'preset-head';
        head.append(name, meta);

        const groups = [
            ...fleets.map((f, n) => [`${n + 1}함대`, f]),
            ...config.subFleets.map((f) => ['잠수함대', f]),
            ['지원함대', config.support],
        ].filter(([, f]) => f.some(Boolean));
        const lineup = document.createElement('div');
        lineup.className = 'preset-lineup';
        lineup.append(...groups.map(([label, f]) => _presetFleet(groups.length > 1 ? label : '', f)));

        info.append(head, lineup);
        if (preset.note) {
            const note = document.createElement('div');
            note.className = 'preset-note';
            note.textContent = preset.note;
            info.appendChild(note);
        }

        const actions = document.createElement('div');
        actions.className = 'save-slot-actions';
        const load = _rowActionButton('preset-load', i, 'download', '불러오기', 'btn-primary', 'presetIndex');
        load.textContent = '불러오기';
        actions.appendChild(load);

        const bossBadge = _bossBadge(preset);
        if (bossBadge) item.append(info, bossBadge, actions);
        else item.append(info, actions);

        frag.appendChild(item);
    });

    if (!rendered) {
        renderStatus(listEl, '추천 편성이 없습니다.', 'empty', { compact: true });
        return;
    }

    listEl.innerHTML = '';
    listEl.appendChild(frag);

    listEl.onclick = (e) => {
        const el = e.target.closest('[data-preset-index]');
        if (!el) return;
        const idx = parseInt(el.dataset.presetIndex, 10);
        if (!isNaN(idx)) _handlePresetLoad(idx);
    };
}

function _handlePresetLoad(index) {
    const preset = state.presets[index];
    if (!preset) return;

    clearDamageCache();
    restoreFromUrl(presetCode(preset.code));
    closeModal('presetModal');
    _setScope('main');
    renderFleet();
    showToast('불러오기 완료', 'success');
}

function handleShare() {
    if (!_hasAnyShip()) {
        showToast('공유할 편성이 없습니다', 'info');
        return;
    }

    setUrlParams({ fleet: encodeFleetConfig(state) }, { replace: true });

    navigator.clipboard.writeText(window.location.href).then(() => {
        showToast('URL이 클립보드에 복사되었습니다', 'success');
    }).catch(() => {
        showToast('URL을 주소창에서 복사하세요', 'info');
    });
}

function restoreFromUrl(encoded) {
    const config = decodeFleetConfig(encoded, _spMaxLevel);
    if (!config) {
        showToast('링크의 편성 코드를 읽을 수 없습니다. 링크가 잘리지 않았는지 확인하세요.', 'error');
        return;
    }
    state.fleets = config.fleets.map(_fillDedicatedSP);
    state.activeFleet = config.activeFleet;
    _applySections(config);
    if (config.target) _applyDamageTarget(config.target);
}

init().catch(err => {
    console.error('Fleet sim init failed:', err);
    const overlay = document.getElementById('loading-overlay');
    if (overlay) {
        overlay.innerHTML = '';
        const message = document.createElement('p');
        message.style.color = 'var(--danger-color)';
        message.textContent = `로딩 실패: ${err.message}`;
        overlay.appendChild(message);
    }
});
