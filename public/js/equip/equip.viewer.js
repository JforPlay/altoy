import {
    createSearchIndex, ensureFuse, debounce, getUrlParam, setUrlParams,
    resolveUrl, showToast, closeModal, lockBodyScroll, unlockBodyScroll, loadPageData,
    showElement, hideElement, renderStatus, escapeHtml
} from '../utils.js';
import {
    setup as setupData,
    loadLiteData, isInUpgradeTree,
    getEquipIconUrl, getRarityBgUrl, getSPWeaponIconUrl, getUniqueTypes, getUniqueNationalities, getUniqueLabels,
    getFullEquipData, loadSPWeaponData, normalizeSPWeapons,
    ensureCompareData,
    loadHearingData, getHearingEntry
} from './equip.data.js';
import {
    setup as setupDetail,
    showDetailView, showSPWeaponDetail, setDetailPanelTitle,
    downloadEquipIcon
} from './equip.detail.js';
import {
    setup as setupCompare,
    setupCompareModal,
    renderCompareModal,
    loadCompareFromUrl
} from './equip.compare.js';
import {
    setup as setupHearingView,
    renderHearingGrid
} from './equip.hearing-view.js';

const state = {
    equipData: [],
    fullEquipData: null,
    fullEquipDataPromise: null,
    statisticsData: null,
    equipCodeData: null,
    weaponData: null,
    hearing: {},
    // Deliberately not persisted: a fresh window opens on the 청문회 default unless ?view= says otherwise.
    viewMode: 'hearing',
    filteredData: [],
    currentEquip: null,
    currentLevel: 0,

    activeLabels: new Set(),
    activeRarities: new Set(),

    compareMode: false,
    compareGroupFilter: null,
    compareSelection: [],
    compareItems: [],
    compareColumns: [],

    searchIndex: null,

    sortStat: '',
    sortDirection: 'desc',

    elements: {},
};

const equipGrid = document.getElementById('equipGrid');
const searchInput = document.getElementById('searchInput');
const typeFilter = document.getElementById('typeFilter');
const nationalityFilter = document.getElementById('nationalityFilter');
const rarityChips = document.getElementById('rarityChips');
const labelChips = document.getElementById('labelChips');
const labelFilterToggle = document.getElementById('labelFilterToggle');
const labelFilterCount = document.getElementById('labelFilterCount');
const sortStat = document.getElementById('sortStat');
const sortDirection = document.getElementById('sortDirection');
const loading = document.getElementById('loading');
const totalCount = document.getElementById('totalCount');
const filteredCount = document.getElementById('filteredCount');
const viewToggle = document.getElementById('viewToggle');
const hearingNote = document.getElementById('hearingNote');

const creditsInfo = document.getElementById('creditsInfo');
const creditsTrigger = document.getElementById('creditsTrigger');
const creditsBubble = document.getElementById('creditsBubble');

const mainView = document.getElementById('mainView');
const detailPanel = document.getElementById('detailPanel');
const detailPanelContent = document.getElementById('detailPanelContent');
const detailBackdrop = document.getElementById('detailBackdrop');
const detailPanelClose = document.getElementById('detailPanelClose');
const detailDownloadBtn = document.getElementById('detailDownloadBtn');

const compareToggleBtn = document.getElementById('compareToggleBtn');
const compareModeBar = document.getElementById('compareModeBar');
const compareModeText = document.getElementById('compareModeText');
const compareModeGo = document.getElementById('compareModeGo');
const compareModeCancel = document.getElementById('compareModeCancel');

let detailToken = 0;
let detailOpener = null;

state.elements = { equipGrid };

setupData(state);
setupDetail(state);
setupCompare(state);
setupHearingView(state, { sortEquips: sortEquipsInGroup });

async function init() {
    if ('scrollRestoration' in history) {
        history.scrollRestoration = 'manual';
    }

    const loaded = await loadPageData(
        () => Promise.all([loadLiteData(), loadSPWeaponData(), loadHearingData()]),
        loading,
        { contextLabel: 'Equip viewer' },
    );
    if (!loaded) return;

    const spWeapons = normalizeSPWeapons();
    if (spWeapons.length > 0) {
        state.equipData.push(...spWeapons);
        state.filteredData = [...state.equipData];
    }

    for (const e of state.equipData) {
        const h = getHearingEntry(e.id);
        e._alias = h?.alias || '';
        e._reviews = (h?.reviews || []).join(' ');
    }

    // Not awaited: Fuse comes from a CDN, and searchEquipment matches substrings until it is here.
    ensureFuse().then(() => {
        state.searchIndex = createSearchIndex(state.equipData, {
            keys: [
                { name: 'name', weight: 3 },
                { name: '_alias', weight: 2 },
                { name: 'type_name', weight: 1 },
                { name: 'type_name2', weight: 1 },
                { name: 'nation_name', weight: 1 },
                { name: 'nation_code', weight: 1 },
                { name: '_reviews', weight: 0.5 },
            ],
            threshold: 0.3,
        });
    });

    populateFilters();
    setupEventListeners();
    setupCompareModal();
    handleRoute();
    window.addEventListener('popstate', handleRoute);
}

function populateFilters() {
    const types = getUniqueTypes();
    typeFilter.innerHTML = '<option value="">모든 장비</option>' +
        types.map(t => `<option value="${t.id}">${escapeHtml(t.name2 || t.name)}</option>`).join('');

    const nations = getUniqueNationalities();
    nationalityFilter.innerHTML = '<option value="">모든 진영</option>' +
        nations.map(n => `<option value="${n.id}">${escapeHtml(n.name)}</option>`).join('');

    const labels = getUniqueLabels();
    labelChips.innerHTML = labels.map(l =>
        `<button class="chip" data-label="${escapeHtml(l)}">${escapeHtml(l)}</button>`
    ).join('');

    updateFilterStats();
}

function setupEventListeners() {
    const debouncedFilter = debounce(filterEquipment, 200);

    searchInput.addEventListener('input', debouncedFilter);
    typeFilter.addEventListener('change', filterEquipment);
    nationalityFilter.addEventListener('change', filterEquipment);
    equipGrid.addEventListener('click', handleEquipGridClick);

    rarityChips.addEventListener('click', (e) => {
        const chip = e.target.closest('.chip[data-rarity]');
        if (!chip) return;
        const rarity = chip.dataset.rarity;
        if (state.activeRarities.has(rarity)) {
            state.activeRarities.delete(rarity);
            chip.classList.remove('active');
        } else {
            state.activeRarities.add(rarity);
            chip.classList.add('active');
        }
        filterEquipment();
    });

    labelChips.addEventListener('click', (e) => {
        const chip = e.target.closest('.chip');
        if (!chip) return;
        const label = chip.dataset.label;
        if (state.activeLabels.has(label)) {
            state.activeLabels.delete(label);
            chip.classList.remove('active');
        } else {
            state.activeLabels.add(label);
            chip.classList.add('active');
        }
        updateLabelFilterCount();
        filterEquipment();
    });

    if (labelFilterToggle) {
        labelFilterToggle.addEventListener('click', () => {
            const wrap = labelFilterToggle.closest('.label-filter');
            if (!wrap) return;
            const open = wrap.classList.toggle('open');
            labelFilterToggle.setAttribute('aria-expanded', String(open));
        });
    }

    sortStat.addEventListener('change', () => {
        state.sortStat = sortStat.value;
        renderCurrentView();
    });
    sortDirection.addEventListener('click', () => {
        state.sortDirection = state.sortDirection === 'desc' ? 'asc' : 'desc';
        sortDirection.textContent = state.sortDirection === 'desc' ? '내림차순' : '오름차순';
        if (state.sortStat) renderCurrentView();
    });

    detailPanelClose.addEventListener('click', closeDetailPanel);
    detailBackdrop.addEventListener('click', closeDetailPanel);

    detailDownloadBtn.addEventListener('click', () => {
        downloadEquipIcon(state.currentEquip);
    });

    if (compareToggleBtn) compareToggleBtn.addEventListener('click', toggleCompareMode);
    if (compareModeGo) compareModeGo.addEventListener('click', openCompareFromSelection);
    compareModeCancel.addEventListener('click', exitCompareMode);

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            if (creditsBubble && creditsBubble.classList.contains('open')) {
                creditsBubble.classList.remove('open');
                creditsTrigger.setAttribute('aria-expanded', 'false');
            } else if (state.compareMode) {
                exitCompareMode();
            } else if (detailPanel.classList.contains('open')) {
                closeDetailPanel();
            }
        }
    });

    if (viewToggle) {
        viewToggle.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-view]');
            if (!btn) return;
            const mode = btn.dataset.view;
            if (mode !== state.viewMode) setViewMode(mode);
        });
    }

    if (creditsTrigger && creditsBubble && creditsInfo) {
        creditsTrigger.addEventListener('click', (e) => {
            e.stopPropagation();
            const open = creditsBubble.classList.toggle('open');
            creditsTrigger.setAttribute('aria-expanded', String(open));
        });
        document.addEventListener('click', (e) => {
            if (creditsBubble.classList.contains('open') && !creditsInfo.contains(e.target)) {
                creditsBubble.classList.remove('open');
                creditsTrigger.setAttribute('aria-expanded', 'false');
            }
        });
    }
}

function handleEquipGridClick(e) {
    const card = e.target.closest('.equip-card, .hearing-card');
    if (!card || !equipGrid.contains(card)) return;

    if (card.dataset.spWeapon === '1') {
        if (state.compareMode) {
            showToast('특수 장비는 비교할 수 없습니다.', 'info');
        } else {
            openSPWeaponDetail(card.dataset.spId);
        }
        return;
    }

    onCardClick(card.dataset.equipId);
}

function filterEquipment() {
    const searchTerm = searchInput.value.trim();
    const selectedType = typeFilter.value;
    const selectedNation = nationalityFilter.value;

    let results = state.equipData;

    if (searchTerm) {
        results = searchEquipment(searchTerm);
    }

    state.filteredData = results.filter(equip => {
        const matchType = !selectedType || String(equip.type) === selectedType;
        const matchNation = !selectedNation || String(equip.nationality) === selectedNation;
        const matchRarity = state.activeRarities.size === 0 || state.activeRarities.has(String(equip.rarity));
        const matchLabels = state.activeLabels.size === 0 ||
            (equip.label && [...state.activeLabels].every(l => equip.label.includes(l)));
        return matchType && matchNation && matchRarity && matchLabels;
    });

    renderCurrentView();
    updateFilterStats();
}

function searchEquipment(searchTerm) {
    if (state.searchIndex) {
        return state.searchIndex.search(searchTerm).map(r => r.item);
    }

    const needle = searchTerm.toLowerCase();
    return state.equipData.filter(equip => [
        equip.name,
        equip.type_name,
        equip.type_name2,
        equip.nation_name,
        equip.nation_code,
        equip._alias,
        equip._reviews,
    ].some(value => String(value || '').toLowerCase().includes(needle)));
}

function renderCurrentView() {
    updateHearingNote();
    if (state.viewMode === 'hearing') renderHearingGrid();
    else renderEquipGrid();
}

function updateHearingNote() {
    if (!hearingNote) return;
    if (state.viewMode === 'hearing') showElement(hearingNote);
    else hideElement(hearingNote);
}

function updateViewToggleUI() {
    if (!viewToggle) return;
    for (const btn of viewToggle.querySelectorAll('[data-view]')) {
        const active = btn.dataset.view === state.viewMode;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
}

function setViewMode(mode) {
    if (mode !== 'grid' && mode !== 'hearing') return;
    if (mode !== 'grid' && state.compareMode) exitCompareMode();
    state.viewMode = mode;
    setUrlParams({ view: mode === 'grid' ? 'grid' : null }, { replace: true });
    updateViewToggleUI();
    renderCurrentView();
    updateFilterStats();
}

function sortEquipsInGroup(equips) {
    if (!state.sortStat) return equips;

    const isReload = state.sortStat === '_reload';
    const mult = state.sortDirection === 'desc' ? -1 : 1;

    if (isReload) {
        const withReload = [];
        const withoutReload = [];
        for (const e of equips) {
            if (e.reload_time != null) withReload.push(e);
            else withoutReload.push(e);
        }
        withReload.sort((a, b) => mult * (a.reload_time - b.reload_time));
        return [...withReload, ...withoutReload];
    }

    const statKey = state.sortStat;
    const getStatValue = (e) => {
        const attr = (e.max_attrs || []).find(a => a.key === statKey);
        return attr ? Number(attr.value) : null;
    };

    const withStat = [];
    const withoutStat = [];
    for (const e of equips) {
        if (getStatValue(e) != null) withStat.push(e);
        else withoutStat.push(e);
    }
    withStat.sort((a, b) => mult * (getStatValue(a) - getStatValue(b)));
    return [...withStat, ...withoutStat];
}

function renderEquipGrid() {
    equipGrid.classList.remove('mode-hearing');
    if (state.filteredData.length === 0) {
        renderStatus(equipGrid, '장비를 찾을 수 없습니다.', 'empty');
        return;
    }

    const groups = new Map();
    for (const equip of state.filteredData) {
        const typeName = equip.type_name2 || equip.type_name || `타입 ${equip.type}`;
        if (!groups.has(typeName)) {
            groups.set(typeName, []);
        }
        groups.get(typeName).push(equip);
    }

    const fragment = document.createDocumentFragment();

    for (const [typeName, equips] of groups) {
        const section = document.createElement('div');
        section.className = 'equip-type-section';
        section.innerHTML = `
            <div class="type-section-header section-title">
                <h2>${escapeHtml(typeName)}</h2>
                <span class="type-section-count">(${equips.length})</span>
            </div>
        `;
        fragment.appendChild(section);

        const sorted = sortEquipsInGroup(equips);

        const grid = document.createElement('div');
        grid.className = 'type-section-grid';

        for (const equip of sorted) {
            const card = document.createElement('div');
            card.className = `equip-card rarity-${equip.rarity}`;
            card.dataset.equipId = equip.id;
            if (equip._isSPWeapon) {
                card.dataset.spWeapon = '1';
                card.dataset.spId = equip._spId;
            }
            if (equip.compare_group != null) {
                card.dataset.compareGroup = equip.compare_group;
            }

            const hasHearing = !!getHearingEntry(equip.id);
            const iconUrl = equip._isSPWeapon ? getSPWeaponIconUrl(equip.icon) : getEquipIconUrl(equip.icon);
            const bgUrl = getRarityBgUrl(equip.rarity);

            let statsHtml = (equip.max_attrs || []).map(attr =>
                `<span class="equip-stat-item">
                    <span class="equip-stat-name">${escapeHtml(attr.name)}</span>
                    <span class="equip-stat-value">${escapeHtml(String(attr.value))}</span>
                </span>`
            ).join('');
            if (equip.reload_time != null) {
                statsHtml += `<span class="equip-stat-item equip-stat-reload">
                    <span class="equip-stat-name">사속</span>
                    <span class="equip-stat-value">${equip.reload_time}s</span>
                </span>`;
            }

            card.innerHTML = `
                <div class="equip-icon-wrapper">
                    <img class="equip-icon-bg-img" src="${escapeHtml(bgUrl)}" alt="" loading="lazy">
                    ${iconUrl ? `<img class="equip-icon-img" src="${escapeHtml(iconUrl)}" alt="${escapeHtml(equip.name)}" loading="lazy">` : ''}
                </div>
                <div class="equip-card-info">
                    <button type="button" class="equip-card-name card-open">${escapeHtml(equip.name)}</button>
                    <div class="equip-card-meta">
                        <span class="equip-rarity-badge rarity-${equip.rarity}">${escapeHtml(equip.rarity_name)}</span>
                        ${equip.nation_code ? `<span class="equip-nation-code">${escapeHtml(equip.nation_code)}</span>` : ''}
                        ${equip.level_count > 1 ? `<span class="badge badge--neutral">+${equip.level_count - 1}</span>` : ''}
                    </div>
                    ${statsHtml ? `<div class="equip-card-stats">${statsHtml}</div>` : ''}
                </div>
                ${hasHearing ? '<span class="equip-hearing-dot material-symbols-outlined" title="한줄평 있음">chat_bubble</span>' : ''}
            `;

            grid.appendChild(card);
        }

        fragment.appendChild(grid);
    }

    equipGrid.innerHTML = '';
    equipGrid.appendChild(fragment);

    if (state.compareMode) {
        applyCompareModeOverlay();
    }
}

function updateLabelFilterCount() {
    if (!labelFilterCount) return;
    const n = state.activeLabels.size;
    labelFilterCount.textContent = n;
    labelFilterCount.hidden = n === 0;
}

function updateFilterStats() {
    if (totalCount) totalCount.textContent = state.equipData.length;
    if (!filteredCount) return;
    if (state.viewMode === 'hearing') {
        filteredCount.textContent = state.filteredData
            .filter(e => !e._isSPWeapon && getHearingEntry(e.id)).length;
    } else {
        filteredCount.textContent = state.filteredData.length;
    }
}

function onCardClick(equipId) {
    if (state.compareMode) {
        toggleCompareSelection(equipId);
    } else {
        openDetailPanel(equipId);
    }
}

/**
 * Opens the panel before the data is there: the first card needs six files. Returns false when the visitor
 * closed the panel or picked another card meanwhile, or when the load failed.
 */
async function openPanelWith(load) {
    const token = ++detailToken;
    setDetailPanelTitle('장비 상세');
    renderStatus(detailPanelContent, '장비 정보를 불러오는 중...', 'loading');
    showDetailPanel();
    let ok = false;
    try {
        ok = Boolean(await load());
    } catch (error) {
        console.error('Equip detail failed', error);
    }
    if (token !== detailToken) return false;
    if (!ok) renderStatus(detailPanelContent, '장비 정보를 불러오지 못했습니다.', 'error');
    return ok;
}

async function openDetailPanel(equipId) {
    hideElement(detailDownloadBtn);
    if (!await openPanelWith(() => showDetailView(parseInt(equipId)))) return;

    setUrlParams({ equip: equipId, compare: null }, { replace: true });

    const researchLink = document.getElementById('detailResearchLink');
    if (researchLink) {
        if (isInUpgradeTree(parseInt(equipId))) {
            researchLink.href = resolveUrl(`equip/equip-upgrade?equip=${equipId}`);
            researchLink.style.display = '';
        } else {
            researchLink.style.display = 'none';
        }
    }

    showElement(detailDownloadBtn);
}

function openSPWeaponDetail(spId) {
    hideElement(detailDownloadBtn);
    return openPanelWith(() => showSPWeaponDetail(spId));
}

/** The scroll lock is counted, so a second card click on an open panel must not lock again. */
function showDetailPanel() {
    if (detailPanel.classList.contains('open')) return;
    lockBodyScroll();
    detailOpener = document.activeElement;
    detailPanel.classList.add('open');
    detailBackdrop.classList.add('visible');
    detailPanel.inert = false;
    mainView.inert = true;
    detailPanelClose.focus();
}

function closeDetailPanel() {
    detailToken += 1;
    if (detailPanel.classList.contains('open')) {
        unlockBodyScroll();
        mainView.inert = false;
        detailPanel.inert = true;
        detailOpener?.focus();
        detailOpener = null;
    }
    detailPanel.classList.remove('open');
    detailBackdrop.classList.remove('visible');
    setUrlParams({ equip: null }, { replace: true });
}

function toggleCompareMode() {
    if (state.compareMode) exitCompareMode();
    else enterCompareMode();
}

function enterCompareMode() {
    state.compareMode = true;
    state.compareGroupFilter = null;
    state.compareSelection = [];

    closeDetailPanel();

    if (state.viewMode !== 'grid') setViewMode('grid');
    else applyCompareModeOverlay();

    if (compareToggleBtn) {
        compareToggleBtn.classList.add('is-active');
        compareToggleBtn.setAttribute('aria-pressed', 'true');
    }
    updateCompareBar();
    compareModeBar.style.display = 'flex';
}

function exitCompareMode() {
    state.compareMode = false;
    state.compareGroupFilter = null;
    state.compareSelection = [];
    if (compareToggleBtn) {
        compareToggleBtn.classList.remove('is-active');
        compareToggleBtn.setAttribute('aria-pressed', 'false');
    }
    compareModeBar.style.display = 'none';
    removeCompareModeOverlay();
}

function toggleCompareSelection(equipId) {
    const id = parseInt(equipId);
    const equip = state.equipData.find(e => e.id === id);
    if (!equip) return;

    if (equip.compare_group == null) {
        showToast('이 장비는 비교할 수 없습니다.', 'info');
        return;
    }

    const idx = state.compareSelection.indexOf(id);
    if (idx !== -1) {
        state.compareSelection.splice(idx, 1);
        if (state.compareSelection.length === 0) state.compareGroupFilter = null;
    } else {
        if (state.compareGroupFilter == null) {
            state.compareGroupFilter = equip.compare_group;
        } else if (equip.compare_group !== state.compareGroupFilter) {
            showToast('같은 종류의 장비만 함께 비교할 수 있습니다.', 'error');
            return;
        }
        state.compareSelection.push(id);
    }

    applyCompareModeOverlay();
    updateCompareBar();
}

function updateCompareBar() {
    const n = state.compareSelection.length;
    if (compareModeText) {
        compareModeText.textContent = n === 0
            ? '비교할 장비를 선택하세요 (같은 분류끼리)'
            : `${n}개 선택됨`;
    }
    if (compareModeGo) {
        compareModeGo.disabled = n < 2;
        compareModeGo.textContent = n >= 2 ? `비교하기 (${n})` : '비교하기';
    }
}

function applyCompareModeOverlay() {
    const selected = new Set(state.compareSelection.map(String));
    const cards = equipGrid.querySelectorAll('.equip-card');
    for (const card of cards) {
        const cardGroup = card.dataset.compareGroup;
        const isSelected = selected.has(String(card.dataset.equipId));
        const ineligible = state.compareGroupFilter != null
            && cardGroup !== String(state.compareGroupFilter);
        card.classList.toggle('compare-selected', isSelected);
        card.classList.toggle('compare-ineligible', ineligible && !isSelected);
    }
}

function removeCompareModeOverlay() {
    const cards = equipGrid.querySelectorAll('.equip-card');
    for (const card of cards) {
        card.classList.remove('compare-ineligible', 'compare-selected');
    }
}

async function openCompareFromSelection() {
    if (state.compareSelection.length < 2) return;
    await ensureCompareData();
    const ids = [...state.compareSelection];
    const equips = await Promise.all(ids.map(id => getFullEquipData(id)));
    const items = equips.filter(Boolean).map(equip => ({ equip }));
    if (items.length < 2) {
        showToast('장비 데이터를 불러오지 못했습니다.', 'error');
        return;
    }

    exitCompareMode();
    setUrlParams({ compare: items.map(it => it.equip.id).join(','), equip: null }, { replace: true });
    renderCompareModal(items);
}

function handleRoute() {
    const viewParam = getUrlParam('view');
    if (viewParam === 'hearing' || viewParam === 'grid') state.viewMode = viewParam;
    updateViewToggleUI();

    const equipParam = getUrlParam('equip');
    const compareParam = getUrlParam('compare');

    if (compareParam) {
        loadCompareFromUrl(compareParam);
    } else if (equipParam) {
        openDetailPanel(parseInt(equipParam));
    } else {
        closeDetailPanel();
        closeModal('compareModal');
    }

    renderCurrentView();
    updateFilterStats();
}

init();
