/**
 * Fleet Build Simulator — Ship & Equipment Picker Module
 * Manages two picker modals: ship selection and equipment selection.
 * Both support fuzzy search (Fuse.js) and filter chips (type, rarity, nationality).
 */

import { createSearchIndex, ensureFuse, debounce, setupModal, openModal, closeModal, fetchJSONWithCache, IMG_FALLBACKS, RARITY_TIERS_DESC as RARITY_ORDER, renderStatus } from '../utils.js';
import {
    getShipForSlot,
    getShipsByPosition,
    getEquipsByAllowedTypes,
    getShipPortraitUrl,
    getEquipIconUrl,
    getRarityBgUrl,
    getGenericSPWeapons,
    getDedicatedSPWeapon,
    getSPWeaponIconUrl,
    getMaxEnhanceLevel,
    getSlotAllowedTypes,
    getEffectiveShipType,
    getAllMetaBosses,
} from './fleet-sim.data.js';
import { SLOT_COUNT, ROW, slotRow } from './fleet-sim.saves.js';
import { ARMOR_PRESETS } from '../engine/damage/index.js';

// ===== State =====
let state;
let callbacks;

// ===== Active Picker Context =====
let activeSlotIndex = -1;
let activeEquipIndex = -1;

// ===== Search Indexes =====
let shipSearchIndex = null;
let equipSearchIndex = null;

// 별명 for the equip picker's search — fetched on first picker open, never at boot.
let equipAliases = null;      // equipId → hearing entry, once the fetch lands
let equipAliasPromise = null;

// ===== Current Data Lists =====
let currentShipList = [];
let currentEquipList = [];

// ===== Active Filters =====
let shipFilters = { type: null, rarity: null, nation: null, query: '' };
let equipFilters = { rarity: null, query: '' };
let bossFilters = { category: null, query: '' };
let bossSearchIndex = null;
let currentBossList = [];
let bossSearchInput = null;
let bossCategoryChips = null;
let bossGrid = null;

// ===== DOM Cache =====
let shipSearchInput = null;
let shipTypeChips = null;
let shipRarityChips = null;
let shipNationChips = null;
let shipGrid = null;
let equipSearchInput = null;
let equipRarityChips = null;
let equipGrid = null;

// ===== Setup =====

/**
 * Initialize the picker module.
 * @param {object} stateRef - Shared state reference
 * @param {object} cbs - Callbacks: { onShipSelected, onEquipSelected }
 */
export function setup(stateRef, cbs) {
    state = stateRef;
    callbacks = cbs;
    _cacheDOM();
    _setupModals();
    _setupEventListeners();
    // Picker functions (openShipPicker / openEquipPicker / openSPWeaponPicker) are
    // synchronous event handlers that build a Fuse index per picker open. Kick off
    // the lazy Fuse load now so the indexes are ready by the time a picker opens.
    // If the user opens a picker before Fuse loads, createSearchIndex returns null
    // and the picker's substring filter fallback handles it until next open.
    ensureFuse();
}

// ===== Public API =====

/** ship_type_mapping `position` per slot row (fleet-sim.saves.js ROW). 잠수 covers
 *  잠수함 / 잠수모함 / 범선-잠수 (템페스타), so the MOT sailboats come with it. */
const ROW_POSITION = {
    [ROW.MAIN]: '후열', [ROW.VANGUARD]: '전열', [ROW.SUB]: '잠수',
    [ROW.SUPPORT_CARRIER]: '후열', [ROW.SUPPORT_SUB]: '잠수',
};
/** 지원함대 항모 row: 경항모 / 항모 only. */
const SUPPORT_CARRIER_TYPES = new Set([6, 7]);

/** Every 함순이 the given card slot accepts. */
export function shipsForSlot(slotIndex) {
    const row = slotRow(slotIndex);
    const ships = getShipsByPosition(ROW_POSITION[row]);
    return row === ROW.SUPPORT_CARRIER ? ships.filter((s) => SUPPORT_CARRIER_TYPES.has(s.type)) : ships;
}

/**
 * Open the ship picker for a given card slot (layout: fleet-sim.saves.js slotRef).
 * @param {number} slotIndex - card slot index (0-14)
 */
export function openShipPicker(slotIndex) {
    activeSlotIndex = slotIndex;

    // Get filtered ship list for this slot's row
    currentShipList = shipsForSlot(slotIndex);

    // Create search index
    shipSearchIndex = currentShipList.length > 0
        ? createSearchIndex(currentShipList, { keys: ['name'], threshold: 0.3 })
        : null;

    // Reset filters
    shipFilters = { type: null, rarity: null, nation: null, query: '' };

    // Populate filter chips
    _fillChips(shipTypeChips, 'type', _idChips(currentShipList, 'type', _getShipTypeName));
    _fillChips(shipRarityChips, 'rarity', _rarityChips(currentShipList, 'rarity'));
    _fillChips(shipNationChips, 'nation', _idChips(currentShipList, 'nationality', _getNationalityName));

    // Clear search input
    if (shipSearchInput) shipSearchInput.value = '';

    // Render grid and open modal
    _renderShipGrid();
    openModal('shipPickerModal');

    // Focus search input after modal opens
    if (shipSearchInput) {
        requestAnimationFrame(() => shipSearchInput.focus());
    }
}

/**
 * Fetch 별명 once, lazily. Resolves even on failure — losing the hearing file
 * must cost nicknames, never the picker's own search.
 *
 * ponytail: reuses the 123 KB hearing file for its 3.6 KB of aliases. It is the
 * same cached URL 장비 DB and Ctrl+K already fetch through, so most visitors pay
 * nothing; split out an alias-only artifact if a cold visit ever measures badly.
 */
function _ensureEquipAliases() {
    if (!equipAliasPromise) {
        equipAliasPromise = fetchJSONWithCache('data/equip/equip_hearing.json')
            .then((hearing) => { equipAliases = hearing?.entries || {}; })
            .catch(() => { equipAliases = {}; });
    }
    return equipAliasPromise;
}

/**
 * (Re)build the search index over currentEquipList, folding 별명 onto each entry
 * as an ARRAY — 30 of them are comma-joined ("황탄, 노탄"), and left joined the
 * second nickname matches at neither position 0 nor most of the string, so it
 * scores badly. SP weapons are skipped: equip_hearing is keyed by equip id.
 */
function _buildEquipSearchIndex() {
    if (currentEquipList.length === 0) {
        equipSearchIndex = null;
        return;
    }
    if (equipAliases) {
        for (const e of currentEquipList) {
            if (e._isSPWeapon || e._alias !== undefined) continue;
            e._alias = String(equipAliases[e.id]?.alias || '')
                .split(',')
                .map((a) => a.trim())
                .filter(Boolean);
        }
    }
    equipSearchIndex = createSearchIndex(currentEquipList, {
        keys: [{ name: 'name', weight: 2 }, { name: '_alias', weight: 2 }],
        threshold: 0.3,
    });
}

/**
 * Open the equipment picker for a given fleet slot and equipment index.
 * @param {number} slotIndex - Fleet slot index (0-5)
 * @param {number} equipIndex - Equipment slot index within the ship (0-4)
 */
export function openEquipPicker(slotIndex, equipIndex) {
    activeSlotIndex = slotIndex;
    activeEquipIndex = equipIndex;

    // Get the ship at this slot
    const slotConfig = state.getSlot(slotIndex);
    const ship = slotConfig && slotConfig.gid ? getShipForSlot(slotConfig.gid, slotIndex) : null;

    // Determine allowed equip types from ship's equip_X field, honoring the retrofit
    // toggle — retrofits sometimes change a slot's allowed types and/or the ship type
    // (which feeds ship_type_forbidden filtering).
    let filteredEquips = [];
    if (ship) {
        const isRetrofit = slotConfig?.retrofit !== false && !!ship.retrofit;
        const allowedTypes = getSlotAllowedTypes(ship, equipIndex, isRetrofit);
        const effectiveType = getEffectiveShipType(ship, isRetrofit);

        if (allowedTypes.length > 0) {
            filteredEquips = getEquipsByAllowedTypes(allowedTypes, effectiveType);
        } else {
            // Fallback: show all equips (equip_X field not yet available)
            filteredEquips = state.equipLiteData || [];
        }
    } else {
        // No ship in slot — show all equips
        filteredEquips = state.equipLiteData || [];
    }

    currentEquipList = filteredEquips;

    // Index with whatever is on hand now; 별명 fold in when the lazy fetch lands,
    // so a slow network delays nickname matching but never the picker itself.
    _buildEquipSearchIndex();
    if (!equipAliases) {
        _ensureEquipAliases().then(() => {
            _buildEquipSearchIndex();
            // A query typed before the 별명 landed was matched on names only.
            if (equipFilters.query) _renderEquipGrid();
        });
    }

    // Reset filters
    equipFilters = { rarity: null, query: '' };

    // Both pickers share this modal, so restore the title the SP picker
    // overwrites — otherwise every equip picker after one SP open is headed
    // 특수 장비 선택.
    const header = document.getElementById('equipPickerModal-title');
    if (header) header.textContent = '장비 선택';

    // Populate rarity chips
    _fillChips(equipRarityChips, 'rarity', _rarityChips(currentEquipList, 'rarity_name'));

    // Clear search input
    if (equipSearchInput) equipSearchInput.value = '';

    // Render grid and open modal
    _renderEquipGrid();
    openModal('equipPickerModal');

    // Focus search input after modal opens
    if (equipSearchInput) {
        requestAnimationFrame(() => equipSearchInput.focus());
    }
}

/**
 * Open the SP weapon picker for a given fleet slot.
 * Reuses the equip picker modal with SP weapon data.
 * @param {number} slotIndex - Fleet slot index (0-5)
 */
export function openSPWeaponPicker(slotIndex) {
    activeSlotIndex = slotIndex;
    activeEquipIndex = -1; // Flag: SP weapon mode

    const slotConfig = state.getSlot(slotIndex);
    const ship = slotConfig && slotConfig.gid ? getShipForSlot(slotConfig.gid, slotIndex) : null;

    let spWeapons = [];
    if (ship) {
        const isRetrofit = slotConfig?.retrofit !== false && !!ship.retrofit;
        spWeapons = getGenericSPWeapons(getEffectiveShipType(ship, isRetrofit));
        // The ship's own 전용 장비 leads the list — it is a normal, selectable
        // weapon now. It goes through the SAME projection as the generics so it
        // carries rarity_name; the rarity chips filter on that field, and an
        // unmapped entry would vanish the moment any chip is active.
        const dedicated = ship.sp_weapon ? getDedicatedSPWeapon(ship.gid) : null;
        if (dedicated) spWeapons = [dedicated, ...spWeapons];
    }

    // Map SP weapons to equip-like objects for grid rendering
    currentEquipList = spWeapons.map(w => ({
        id: w.id,
        // Prefix, not suffix: the picker caption ellipsises at ~10 characters,
        // which ate a trailing "(전용)" whole.
        name: w.unique ? `[전용] ${w.name}` : w.name,
        rarity: w.rarity,
        rarity_name: SP_RARITY_REVERSE[w.rarity] || '',
        icon: w.icon,
        level_count: w.levels ? w.levels.length : 11,
        _isSPWeapon: true,
    }));

    _buildEquipSearchIndex();

    equipFilters = { rarity: null, query: '' };
    _fillChips(equipRarityChips, 'rarity', _rarityChips(currentEquipList, 'rarity_name'));

    if (equipSearchInput) equipSearchInput.value = '';

    // Update modal title (Modal.astro shell renders it as #<id>-title)
    const header = document.getElementById('equipPickerModal-title');
    if (header) header.textContent = '특수 장비 선택';

    _renderEquipGrid();
    openModal('equipPickerModal');

    if (equipSearchInput) {
        requestAnimationFrame(() => equipSearchInput.focus());
    }
}

/**
 * Open the target (boss/preset) picker. Lists the 3 generic armor presets plus
 * all META bosses; selecting one fires callbacks.onTargetSelected.
 */
export function openBossPicker() {
    const presets = Object.entries(ARMOR_PRESETS).map(([key, p]) => ({
        _kind: 'preset', presetKey: key, name: p.name, sub: p.shipClass,
    }));
    const bosses = getAllMetaBosses().map((b) => ({
        _kind: 'meta', bossId: b.id, name: b.name, sub: 'META',
        tier: Array.isArray(b.tiers) && b.tiers.length ? b.tiers[b.tiers.length - 1].tier : null,
    }));
    currentBossList = [...presets, ...bosses];

    bossSearchIndex = currentBossList.length > 0
        ? createSearchIndex(currentBossList, { keys: ['name'], threshold: 0.3 })
        : null;

    bossFilters = { category: null, query: '' };
    if (bossSearchInput) bossSearchInput.value = '';

    _fillChips(bossCategoryChips, 'category', [['preset', '일반 프리셋'], ['meta', 'META 보스']]
        .filter(([kind]) => currentBossList.some((x) => x._kind === kind)));
    _renderBossGrid();
    openModal('bossPickerModal');
    if (bossSearchInput) requestAnimationFrame(() => bossSearchInput.focus());
}

/** Reverse rarity map for SP weapons (shifted by 1 vs regular equip: 2=R, 3=SR, 4=SSR) */
const SP_RARITY_REVERSE = { 2: 'R', 3: 'SR', 4: 'SSR', 5: 'UR' };

// ===== Internal: DOM Cache =====

function _cacheDOM() {
    shipSearchInput = document.getElementById('ship-picker-search');
    shipTypeChips = document.getElementById('ship-type-filters');
    shipRarityChips = document.getElementById('ship-rarity-filters');
    shipNationChips = document.getElementById('ship-nation-filters');
    shipGrid = document.getElementById('ship-picker-grid');

    const moreBtn = document.getElementById('nation-filter-more');
    if (moreBtn && shipNationChips) {
        moreBtn.addEventListener('click', () => {
            const expanded = shipNationChips.classList.toggle('is-expanded');
            moreBtn.textContent = expanded ? '접기' : '더보기';
            moreBtn.setAttribute('aria-expanded', String(expanded));
        });
    }

    equipSearchInput = document.getElementById('equip-picker-search');
    equipRarityChips = document.getElementById('equip-rarity-filters');
    equipGrid = document.getElementById('equip-picker-grid');

    bossSearchInput = document.getElementById('boss-picker-search');
    bossCategoryChips = document.getElementById('boss-category-filters');
    bossGrid = document.getElementById('boss-picker-grid');
}

// ===== Internal: Modal Setup =====

function _setupModals() {
    // Modal.astro shell: setupModal's defaults cover the .modal-close button
    // and .modal-backdrop clicks; ESC/backdrop close default to enabled.
    setupModal('shipPickerModal', { restoreFocus: true });
    setupModal('equipPickerModal', { restoreFocus: true });
    setupModal('bossPickerModal', { restoreFocus: true });
}

// ===== Internal: Event Listeners =====

function _setupEventListeners() {
    _wireSearch(shipSearchInput, () => shipFilters, _renderShipGrid);
    _wireSearch(equipSearchInput, () => equipFilters, _renderEquipGrid);
    _wireSearch(bossSearchInput, () => bossFilters, _renderBossGrid);

    _wireChips(shipTypeChips, 'type', () => shipFilters, _renderShipGrid);
    _wireChips(shipRarityChips, 'rarity', () => shipFilters, _renderShipGrid);
    _wireChips(shipNationChips, 'nation', () => shipFilters, _renderShipGrid);
    _wireChips(equipRarityChips, 'rarity', () => equipFilters, _renderEquipGrid);
    _wireChips(bossCategoryChips, 'category', () => bossFilters, _renderBossGrid);

    // Boss grid click → onTargetSelected
    if (bossGrid) {
        bossGrid.addEventListener('click', (e) => {
            const item = e.target.closest('.picker-item');
            if (!item) return;
            const kind = item.dataset.kind;
            if (kind === 'meta') {
                const bossId = Number(item.dataset.bossId);
                const tier = item.dataset.tier ? Number(item.dataset.tier) : null;
                callbacks?.onTargetSelected?.({ kind: 'meta', bossId, tier });
            } else {
                callbacks?.onTargetSelected?.({ kind: 'preset', presetKey: item.dataset.presetKey });
            }
            closeModal('bossPickerModal');
        });
    }

    // Ship grid item click (event delegation)
    if (shipGrid) {
        shipGrid.addEventListener('click', (e) => {
            const item = e.target.closest('.picker-item');
            if (!item) return;

            const gid = Number(item.dataset.gid);
            if (isNaN(gid)) return;

            callbacks?.onShipSelected?.(activeSlotIndex, gid);
            closeModal('shipPickerModal');
        });
    }

    // Equip grid item click (event delegation)
    if (equipGrid) {
        equipGrid.addEventListener('click', (e) => {
            const item = e.target.closest('.picker-item');
            if (!item) return;

            // An empty id is the 해제 row; activeEquipIndex -1 is the 특수 장비 slot.
            const unequip = item.dataset.unequip === '1';
            const equipId = unequip ? null : Number(item.dataset.equipId);
            if (Number.isNaN(equipId)) return;
            const level = unequip ? 0 : Number(item.dataset.maxLevel) || 0;

            if (activeEquipIndex === -1) callbacks?.onSPWeaponSelected?.(activeSlotIndex, equipId, level);
            else callbacks?.onEquipSelected?.(activeSlotIndex, activeEquipIndex, equipId, level);
            closeModal('equipPickerModal');
        });
    }
}

// ===== Internal: Search + Filter Chips =====

function _wireSearch(input, filters, render) {
    input?.addEventListener('input', debounce(() => {
        filters().query = input.value.trim();
        render();
    }, 200));
}

/** Fill a filter row with one toggle chip per [value, label, class?]. */
function _fillChips(container, attr, chips) {
    container?.replaceChildren(...chips.map(([value, label, cls]) => {
        const btn = document.createElement('button');
        btn.className = cls ? `chip ${cls}` : 'chip';
        btn.type = 'button';
        btn.setAttribute('aria-pressed', 'false');
        btn.dataset[attr] = value;
        btn.textContent = label;
        return btn;
    }));
}

/** A chip sets `filters()[attr]` to its value; clicking the active one clears it. */
function _wireChips(container, attr, filters, render) {
    container?.addEventListener('click', (e) => {
        const chip = e.target.closest('.chip');
        if (!chip) return;
        const on = filters()[attr] !== chip.dataset[attr];
        filters()[attr] = on ? chip.dataset[attr] : null;
        for (const c of container.querySelectorAll('.chip')) {
            c.classList.toggle('active', on && c === chip);
            c.setAttribute('aria-pressed', String(on && c === chip));
        }
        render();
    });
}

/** Chips for the ids present under `key`, in id order; an id without a name gets none. */
function _idChips(list, key, nameOf) {
    const ids = [...new Set(list.map((x) => x[key]).filter((id) => id != null))].sort((a, b) => a - b);
    return ids.map((id) => [String(id), nameOf(id)]).filter(([, name]) => name);
}

/** Chips for the rarities present, rarest first. rarity.css colors the active one; the filters compare lowercase. */
function _rarityChips(list, key) {
    const present = new Set(list.map((x) => String(x[key] || '').toUpperCase()));
    return RARITY_ORDER.filter((r) => present.has(r)).map((r) => [r.toLowerCase(), r, `chip--rarity rarity-${r}`]);
}

// ===== Internal: Ship Grid Rendering =====

function _renderShipGrid() {
    if (!shipGrid) return;

    let ships = currentShipList;

    // Apply search query
    if (shipFilters.query) {
        if (shipSearchIndex) {
            const results = shipSearchIndex.search(shipFilters.query);
            ships = results.map(r => r.item);
        } else {
            ships = _filterByQuery(ships, shipFilters.query);
        }
    }

    // Apply type filter
    if (shipFilters.type != null) {
        const typeNum = Number(shipFilters.type);
        ships = ships.filter(s => s.type === typeNum);
    }

    // Apply rarity filter (stored as lowercase to match CSS data-rarity)
    if (shipFilters.rarity != null) {
        ships = ships.filter(s =>
            s.rarity && s.rarity.toLowerCase() === shipFilters.rarity
        );
    }

    // Apply nationality filter
    if (shipFilters.nation != null) {
        const natNum = Number(shipFilters.nation);
        ships = ships.filter(s => s.nationality === natNum);
    }

    // Build set of already-assigned ship gids for marking
    const assignedGids = new Set();
    for (let i = 0; i < SLOT_COUNT; i++) {
        const slot = state.getSlot(i);
        if (slot && slot.gid != null) assignedGids.add(slot.gid);
    }

    // Render
    if (ships.length === 0) {
        _renderEmptyState(shipGrid, '검색 결과가 없습니다.');
        return;
    }

    const frag = document.createDocumentFragment();

    for (const ship of ships) {
        const button = document.createElement('button');
        const rarityLower = (ship.rarity || '').toLowerCase();

        button.className = 'picker-item';
        button.type = 'button';
        if (assignedGids.has(ship.gid)) {
            button.classList.add('assigned');
        }

        button.dataset.gid = ship.gid;
        button.dataset.rarity = rarityLower;

        const portraitUrl = getShipPortraitUrl(ship.skin_id);

        const img = document.createElement('img');
        img.className = 'picker-item-icon';
        img.src = portraitUrl;
        img.alt = ship.name || '';
        img.loading = 'lazy';
        img.dataset.fallback = IMG_FALLBACKS.DEFAULT;

        const name = document.createElement('span');
        name.className = 'picker-item-name';
        name.textContent = ship.name || '';

        button.append(img, name);
        frag.appendChild(button);
    }

    shipGrid.innerHTML = '';
    shipGrid.appendChild(frag);
}

// ===== Internal: Equip Grid Rendering =====

function _renderEquipGrid() {
    if (!equipGrid) return;

    let equips = currentEquipList;

    // Apply search query
    if (equipFilters.query) {
        if (equipSearchIndex) {
            const results = equipSearchIndex.search(equipFilters.query);
            equips = results.map(r => r.item);
        } else {
            equips = _filterByQuery(equips, equipFilters.query);
        }
    }

    // Apply rarity filter (stored as lowercase to match CSS data-rarity)
    if (equipFilters.rarity != null) {
        equips = equips.filter(e =>
            e.rarity_name && e.rarity_name.toLowerCase() === equipFilters.rarity
        );
    }

    const hasEquipped = _slotHasEquip(activeSlotIndex, activeEquipIndex);

    // Render
    if (equips.length === 0 && !hasEquipped) {
        _renderEmptyState(equipGrid, '검색 결과가 없습니다.');
        return;
    }

    const frag = document.createDocumentFragment();

    // Unequip option: show when the slot already has equipment
    if (hasEquipped) {
        const unequipDiv = document.createElement('button');
        unequipDiv.className = 'picker-item picker-item-unequip';
        unequipDiv.type = 'button';
        unequipDiv.dataset.unequip = '1';
        const icon = document.createElement('span');
        icon.className = 'material-symbols-outlined picker-unequip-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = 'remove_circle_outline';
        const label = document.createElement('span');
        label.className = 'picker-item-name';
        label.textContent = '장착 해제';
        unequipDiv.append(icon, label);
        frag.appendChild(unequipDiv);
    }

    for (const equip of equips) {
        const div = document.createElement('button');
        const rarityLower = (equip.rarity_name || '').toLowerCase();

        div.className = 'picker-item';
        div.type = 'button';
        div.dataset.equipId = equip.id;
        div.dataset.rarity = rarityLower;

        // Equips cap by rarity (ENHANCE_CAP); SP weapons do NOT — they run to
        // levels.length - 1, i.e. +10 for all but 슈퍼 레인보우 망치 1호, which has
        // a single level. The SP rarity scale is shifted by one, so putting SP
        // weapons through ENHANCE_CAP capped R/SR generics at +3/+6.
        const maxLevel = equip._isSPWeapon
            ? Math.max(0, (equip.level_count || 1) - 1)
            : getMaxEnhanceLevel(equip);
        div.dataset.maxLevel = maxLevel;

        // SP weapons use different icon URL
        if (equip._isSPWeapon) {
            const iconUrl = getSPWeaponIconUrl(equip.icon);
            const spBgUrl = getRarityBgUrl(equip.rarity + 1);
            div.append(_createEquipIcon(spBgUrl, iconUrl, equip.name), _createPickerName(equip.name));
        } else {
            const iconUrl = getEquipIconUrl(equip.icon);
            const bgUrl = getRarityBgUrl(equip.rarity);
            div.append(_createEquipIcon(bgUrl, iconUrl, equip.name), _createPickerName(equip.name));
        }

        frag.appendChild(div);
    }

    equipGrid.innerHTML = '';
    equipGrid.appendChild(frag);
}

// ===== Internal: Boss/Target Grid Rendering =====

/** Render the boss/preset picker grid with active search + category filters. */
function _renderBossGrid() {
    if (!bossGrid) return;

    let list = currentBossList;
    if (bossFilters.query) {
        list = bossSearchIndex
            ? bossSearchIndex.search(bossFilters.query).map((r) => r.item)
            : _filterByQuery(list, bossFilters.query);
    }
    if (bossFilters.category) list = list.filter((x) => x._kind === bossFilters.category);

    if (list.length === 0) {
        _renderEmptyState(bossGrid, '검색 결과가 없습니다.');
        return;
    }

    const activeBossId = state.damageTarget?.kind === 'meta' ? state.damageTarget.bossId : null;
    const activePreset = state.damageTarget?.kind !== 'meta' ? state.damageTarget?.presetKey : null;

    const frag = document.createDocumentFragment();
    for (const item of list) {
        const btn = document.createElement('button');
        btn.className = 'picker-item boss-picker-item';
        btn.type = 'button';
        btn.dataset.kind = item._kind;
        if (item._kind === 'meta') {
            btn.dataset.bossId = String(item.bossId);
            if (item.tier != null) btn.dataset.tier = String(item.tier);
            if (item.bossId === activeBossId) btn.classList.add('assigned');
        } else {
            btn.dataset.presetKey = item.presetKey;
            if (item.presetKey === activePreset) btn.classList.add('assigned');
        }
        const name = document.createElement('span');
        name.className = 'picker-item-name';
        name.textContent = item.name;
        const sub = document.createElement('span');
        sub.className = 'boss-picker-sub';
        sub.textContent = item.sub;
        btn.append(name, sub);
        frag.appendChild(btn);
    }
    bossGrid.innerHTML = '';
    bossGrid.appendChild(frag);
}

// ===== Internal: Helpers =====

/**
 * Get ship type display name from type ID.
 */
function _getShipTypeName(typeId) {
    if (!state.shipTypeData) return '';
    const typeInfo = state.shipTypeData[String(typeId)];
    return typeInfo ? typeInfo.type_name : '';
}

/**
 * Get nationality display name from nationality ID.
 */
function _getNationalityName(natId) {
    if (!state.nationalityData) return '';
    const natInfo = state.nationalityData[String(natId)];
    return natInfo ? natInfo.name : '';
}

function _filterByQuery(items, query) {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return items;
    return items.filter(item =>
        String(item.name || '').toLowerCase().includes(normalized)
        // 별명 match on the no-Fuse path too, so a CDN outage costs ranking
        // rather than the nickname feature itself.
        || (item._alias || []).some(a => a.toLowerCase().includes(normalized))
    );
}

function _renderEmptyState(container, message) {
    // Picker containers are CSS grids — span all columns so the status stays centered.
    const status = renderStatus(container, message, 'empty', { compact: true });
    if (status) status.style.gridColumn = '1 / -1';
}

function _createPickerName(text) {
    const name = document.createElement('span');
    name.className = 'picker-item-name';
    name.textContent = text || '';
    return name;
}

function _createEquipIcon(bgUrl, iconUrl, altText) {
    const wrapper = document.createElement('div');
    wrapper.className = 'equip-icon-wrapper';

    const bg = document.createElement('img');
    bg.className = 'equip-icon-bg';
    bg.src = bgUrl;
    bg.alt = '';
    bg.loading = 'lazy';
    bg.dataset.fallback = IMG_FALLBACKS.DEFAULT;
    wrapper.appendChild(bg);

    if (iconUrl) {
        const fg = document.createElement('img');
        fg.className = 'equip-icon-fg';
        fg.src = iconUrl;
        fg.alt = altText || '';
        fg.loading = 'lazy';
        fg.dataset.fallback = IMG_FALLBACKS.DEFAULT;
        wrapper.appendChild(fg);
    }

    return wrapper;
}

/**
 * Check if a given slot already has equipment equipped.
 * For SP weapons (activeEquipIndex === -1), checks spWeapon.
 * For regular equips, checks equips[equipIndex].
 */
function _slotHasEquip(slotIndex, equipIndex) {
    const slotConfig = state.getSlot(slotIndex);
    if (!slotConfig) return false;

    if (equipIndex === -1) {
        // SP weapon mode
        return !!(slotConfig.spWeapon && slotConfig.spWeapon.id);
    }
    return !!(slotConfig.equips && slotConfig.equips[equipIndex] && slotConfig.equips[equipIndex].id);
}
