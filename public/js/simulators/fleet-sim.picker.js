import { createSearchIndex, ensureFuse, debounce, setupModal, openModal, closeModal, fetchJSONWithCache, IMG_FALLBACKS, RARITY_TIERS_DESC as RARITY_ORDER, renderStatus, toggleElement } from '../utils.js';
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

let state;
let callbacks;

let activeSlotIndex = -1;
let activeEquipIndex = -1;
/** The 대체 tab is on: the pick fills the alternative, not the one in use. */
let activeAlt = false;

let shipSearchIndex = null;
let equipSearchIndex = null;

let equipAliases = null;
let equipAliasPromise = null;

let currentShipList = [];
let currentEquipList = [];

let shipFilters = { type: null, rarity: null, nation: null, query: '' };
let equipFilters = { rarity: null, query: '' };
let bossFilters = { category: null, query: '' };
let bossSearchIndex = null;
let currentBossList = [];
let bossSearchInput = null;
let bossCategoryChips = null;
let bossGrid = null;

let shipSearchInput = null;
let shipTypeChips = null;
let shipRarityChips = null;
let shipNationChips = null;
let shipGrid = null;
let shipTarget = null;
let equipSearchInput = null;
let equipRarityChips = null;
let equipGrid = null;
let equipTarget = null;

export function setup(stateRef, cbs) {
    state = stateRef;
    callbacks = cbs;
    _cacheDOM();
    _setupModals();
    _setupEventListeners();
    // Start the lazy Fuse load now: createSearchIndex returns null until it lands, and a picker opened
    // earlier uses its substring filter until the next open.
    ensureFuse();
}

/** ship_type_mapping `position` per slot row (fleet-sim.saves.js ROW). 잠수 covers
 *  잠수함 / 잠수모함 / 범선-잠수 (템페스타), so the MOT sailboats come with it. */
const ROW_POSITION = {
    [ROW.MAIN]: '후열', [ROW.VANGUARD]: '전열', [ROW.SUB]: '잠수',
    [ROW.SUPPORT_CARRIER]: '후열', [ROW.SUPPORT_SUB]: '잠수',
};
/** 지원함대 항모 row: 경항모 / 항모 only. */
const SUPPORT_CARRIER_TYPES = new Set([6, 7]);

export function shipsForSlot(slotIndex) {
    const row = slotRow(slotIndex);
    const ships = getShipsByPosition(ROW_POSITION[row]);
    return row === ROW.SUPPORT_CARRIER ? ships.filter((s) => SUPPORT_CARRIER_TYPES.has(s.type)) : ships;
}

export function openShipPicker(slotIndex) {
    activeSlotIndex = slotIndex;

    currentShipList = shipsForSlot(slotIndex);
    _setTarget(shipTarget, false, !!state.getSlot(slotIndex));

    shipSearchIndex = currentShipList.length > 0
        ? createSearchIndex(currentShipList, { keys: ['name'], threshold: 0.3 })
        : null;

    shipFilters = { type: null, rarity: null, nation: null, query: '' };

    _fillChips(shipTypeChips, 'type', _idChips(currentShipList, 'type', _getShipTypeName));
    _fillChips(shipRarityChips, 'rarity', _rarityChips(currentShipList, 'rarity'));
    _fillChips(shipNationChips, 'nation', _idChips(currentShipList, 'nationality', _getNationalityName));

    if (shipSearchInput) shipSearchInput.value = '';

    _renderShipGrid();
    openModal('shipPickerModal');

    if (shipSearchInput) {
        requestAnimationFrame(() => shipSearchInput.focus());
    }
}

/**
 * Resolves even on failure: losing the hearing file must cost nicknames, never the picker's own search.
 * ponytail: reuses the 123 KB hearing file for its 3.6 KB of aliases; split out an alias-only artifact if a
 * cold visit ever measures badly.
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
 * 별명 fold in as an ARRAY: 30 of them are comma-joined ("황탄, 노탄"), and left joined the second nickname scores
 * badly. SP weapons are skipped: equip_hearing is keyed by equip id.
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

export function openEquipPicker(slotIndex, equipIndex) {
    activeSlotIndex = slotIndex;
    activeEquipIndex = equipIndex;

    const slotConfig = state.getSlot(slotIndex);
    const ship = slotConfig && slotConfig.gid ? getShipForSlot(slotConfig.gid, slotIndex) : null;

    let filteredEquips = [];
    if (ship) {
        const isRetrofit = slotConfig?.retrofit !== false && !!ship.retrofit;
        const allowedTypes = getSlotAllowedTypes(ship, equipIndex, isRetrofit);
        const effectiveType = getEffectiveShipType(ship, isRetrofit);

        if (allowedTypes.length > 0) {
            filteredEquips = getEquipsByAllowedTypes(allowedTypes, effectiveType);
        } else {
            filteredEquips = state.equipLiteData || [];
        }
    } else {
        filteredEquips = state.equipLiteData || [];
    }

    currentEquipList = filteredEquips;

    _buildEquipSearchIndex();
    if (!equipAliases) {
        _ensureEquipAliases().then(() => {
            _buildEquipSearchIndex();
            // A query typed before the 별명 landed was matched on names only.
            if (equipFilters.query) _renderEquipGrid();
        });
    }

    equipFilters = { rarity: null, query: '' };
    _setTarget(equipTarget, false, !!slotConfig?.equips?.[equipIndex]);

    // Both pickers share this modal: restore the title the SP picker overwrites.
    const header = document.getElementById('equipPickerModal-title');
    if (header) header.textContent = '장비 선택';

    _fillChips(equipRarityChips, 'rarity', _rarityChips(currentEquipList, 'rarity_name'));

    if (equipSearchInput) equipSearchInput.value = '';

    _renderEquipGrid();
    openModal('equipPickerModal');

    if (equipSearchInput) {
        requestAnimationFrame(() => equipSearchInput.focus());
    }
}

export function openSPWeaponPicker(slotIndex) {
    activeSlotIndex = slotIndex;
    activeEquipIndex = -1;

    const slotConfig = state.getSlot(slotIndex);
    const ship = slotConfig && slotConfig.gid ? getShipForSlot(slotConfig.gid, slotIndex) : null;

    let spWeapons = [];
    if (ship) {
        const isRetrofit = slotConfig?.retrofit !== false && !!ship.retrofit;
        spWeapons = getGenericSPWeapons(getEffectiveShipType(ship, isRetrofit));
        // The 전용 장비 goes through the SAME projection as the generics: the rarity chips filter on rarity_name,
        // and an entry without it vanishes once any chip is active.
        const dedicated = ship.sp_weapon ? getDedicatedSPWeapon(ship.gid) : null;
        if (dedicated) spWeapons = [dedicated, ...spWeapons];
    }

    currentEquipList = spWeapons.map(w => ({
        id: w.id,
        // Prefix, not suffix: the picker caption ellipsises at ~10 characters.
        name: w.unique ? `[전용] ${w.name}` : w.name,
        rarity: w.rarity,
        rarity_name: SP_RARITY_REVERSE[w.rarity] || '',
        icon: w.icon,
        level_count: w.levels ? w.levels.length : 11,
        _isSPWeapon: true,
    }));

    _buildEquipSearchIndex();

    equipFilters = { rarity: null, query: '' };
    _setTarget(equipTarget, false, false);
    _fillChips(equipRarityChips, 'rarity', _rarityChips(currentEquipList, 'rarity_name'));

    if (equipSearchInput) equipSearchInput.value = '';

    const header = document.getElementById('equipPickerModal-title');
    if (header) header.textContent = '특수 장비 선택';

    _renderEquipGrid();
    openModal('equipPickerModal');

    if (equipSearchInput) {
        requestAnimationFrame(() => equipSearchInput.focus());
    }
}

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

/** Shifted by 1 vs regular equips: 2=R, 3=SR, 4=SSR. */
const SP_RARITY_REVERSE = { 2: 'R', 3: 'SR', 4: 'SSR', 5: 'UR' };

function _cacheDOM() {
    shipSearchInput = document.getElementById('ship-picker-search');
    shipTypeChips = document.getElementById('ship-type-filters');
    shipRarityChips = document.getElementById('ship-rarity-filters');
    shipNationChips = document.getElementById('ship-nation-filters');
    shipGrid = document.getElementById('ship-picker-grid');
    shipTarget = document.getElementById('ship-picker-target');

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
    equipTarget = document.getElementById('equip-picker-target');

    bossSearchInput = document.getElementById('boss-picker-search');
    bossCategoryChips = document.getElementById('boss-category-filters');
    bossGrid = document.getElementById('boss-picker-grid');
}

/** Pass `shown` false while there is nothing in use yet: an alternative needs something to stand beside. */
function _setTarget(group, alt, shown = true) {
    activeAlt = alt;
    toggleElement(group, shown);
    for (const btn of group?.children || []) {
        const on = (btn.dataset.alt === '1') === alt;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', String(on));
    }
}

function _wireTarget(group, render) {
    group?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-alt]');
        if (!btn) return;
        _setTarget(group, btn.dataset.alt === '1');
        render();
    });
}

function _setupModals() {
    setupModal('shipPickerModal', { restoreFocus: true });
    setupModal('equipPickerModal', { restoreFocus: true });
    setupModal('bossPickerModal', { restoreFocus: true });
}

function _setupEventListeners() {
    _wireSearch(shipSearchInput, () => shipFilters, _renderShipGrid);
    _wireSearch(equipSearchInput, () => equipFilters, _renderEquipGrid);
    _wireSearch(bossSearchInput, () => bossFilters, _renderBossGrid);

    _wireTarget(shipTarget, _renderShipGrid);
    _wireTarget(equipTarget, _renderEquipGrid);

    _wireChips(shipTypeChips, 'type', () => shipFilters, _renderShipGrid);
    _wireChips(shipRarityChips, 'rarity', () => shipFilters, _renderShipGrid);
    _wireChips(shipNationChips, 'nation', () => shipFilters, _renderShipGrid);
    _wireChips(equipRarityChips, 'rarity', () => equipFilters, _renderEquipGrid);
    _wireChips(bossCategoryChips, 'category', () => bossFilters, _renderBossGrid);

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

    if (shipGrid) {
        shipGrid.addEventListener('click', (e) => {
            const item = e.target.closest('.picker-item');
            if (!item) return;

            const gid = item.dataset.unequip === '1' ? null : Number(item.dataset.gid);
            if (Number.isNaN(gid)) return;

            callbacks?.onShipSelected?.(activeSlotIndex, gid, activeAlt);
            closeModal('shipPickerModal');
        });
    }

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
            else callbacks?.onEquipSelected?.(activeSlotIndex, activeEquipIndex, equipId, level, activeAlt);
            closeModal('equipPickerModal');
        });
    }
}

function _wireSearch(input, filters, render) {
    input?.addEventListener('input', debounce(() => {
        filters().query = input.value.trim();
        render();
    }, 200));
}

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

function _idChips(list, key, nameOf) {
    const ids = [...new Set(list.map((x) => x[key]).filter((id) => id != null))].sort((a, b) => a - b);
    return ids.map((id) => [String(id), nameOf(id)]).filter(([, name]) => name);
}

function _rarityChips(list, key) {
    const present = new Set(list.map((x) => String(x[key] || '').toUpperCase()));
    return RARITY_ORDER.filter((r) => present.has(r)).map((r) => [r.toLowerCase(), r, `chip--rarity rarity-${r}`]);
}

function _renderShipGrid() {
    if (!shipGrid) return;

    let ships = currentShipList;

    if (shipFilters.query) {
        if (shipSearchIndex) {
            const results = shipSearchIndex.search(shipFilters.query);
            ships = results.map(r => r.item);
        } else {
            ships = _filterByQuery(ships, shipFilters.query);
        }
    }

    if (shipFilters.type != null) {
        const typeNum = Number(shipFilters.type);
        ships = ships.filter(s => s.type === typeNum);
    }

    if (shipFilters.rarity != null) {
        ships = ships.filter(s =>
            s.rarity && s.rarity.toLowerCase() === shipFilters.rarity
        );
    }

    if (shipFilters.nation != null) {
        const natNum = Number(shipFilters.nation);
        ships = ships.filter(s => s.nationality === natNum);
    }

    const assignedGids = new Set();
    for (let i = 0; i < SLOT_COUNT; i++) {
        const slot = state.getSlot(i);
        if (slot && slot.gid != null) assignedGids.add(slot.gid);
    }

    const hasAlt = activeAlt && !!state.getSlot(activeSlotIndex)?.alt;
    if (ships.length === 0 && !hasAlt) {
        _renderEmptyState(shipGrid, '검색 결과가 없습니다.');
        return;
    }

    const frag = document.createDocumentFragment();
    if (hasAlt) frag.appendChild(_createRemoveItem());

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

function _renderEquipGrid() {
    if (!equipGrid) return;

    let equips = currentEquipList;

    if (equipFilters.query) {
        if (equipSearchIndex) {
            const results = equipSearchIndex.search(equipFilters.query);
            equips = results.map(r => r.item);
        } else {
            equips = _filterByQuery(equips, equipFilters.query);
        }
    }

    if (equipFilters.rarity != null) {
        equips = equips.filter(e =>
            e.rarity_name && e.rarity_name.toLowerCase() === equipFilters.rarity
        );
    }

    const hasEquipped = _slotHasEquip(activeSlotIndex, activeEquipIndex);

    if (equips.length === 0 && !hasEquipped) {
        _renderEmptyState(equipGrid, '검색 결과가 없습니다.');
        return;
    }

    const frag = document.createDocumentFragment();

    if (hasEquipped) frag.appendChild(_createRemoveItem());

    for (const equip of equips) {
        const div = document.createElement('button');
        const rarityLower = (equip.rarity_name || '').toLowerCase();

        div.className = 'picker-item';
        div.type = 'button';
        div.dataset.equipId = equip.id;
        div.dataset.rarity = rarityLower;

        // SP weapons do NOT go through ENHANCE_CAP: their rarity scale is shifted by one, so it would cap
        // R/SR generics at +3/+6. They run to levels.length - 1.
        const maxLevel = equip._isSPWeapon
            ? Math.max(0, (equip.level_count || 1) - 1)
            : getMaxEnhanceLevel(equip);
        div.dataset.maxLevel = maxLevel;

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

function _filterByQuery(items, query) {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return items;
    return items.filter(item =>
        String(item.name || '').toLowerCase().includes(normalized)
        || (item._alias || []).some(a => a.toLowerCase().includes(normalized))
    );
}

function _renderEmptyState(container, message) {
    // Picker containers are CSS grids — span all columns so the status stays centered.
    const status = renderStatus(container, message, 'empty', { compact: true });
    if (status) status.style.gridColumn = '1 / -1';
}

function _createRemoveItem() {
    const item = document.createElement('button');
    item.className = 'picker-item picker-item-unequip';
    item.type = 'button';
    item.dataset.unequip = '1';
    const icon = document.createElement('span');
    icon.className = 'material-symbols-outlined picker-unequip-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = 'remove_circle_outline';
    item.append(icon, _createPickerName(activeAlt ? '대체 해제' : '장착 해제'));
    return item;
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

function _slotHasEquip(slotIndex, equipIndex) {
    const slotConfig = state.getSlot(slotIndex);
    if (!slotConfig) return false;

    if (equipIndex === -1) {
        return !!(slotConfig.spWeapon && slotConfig.spWeapon.id);
    }
    const worn = slotConfig.equips?.[equipIndex];
    return !!(activeAlt ? worn?.alt : worn)?.id;
}
