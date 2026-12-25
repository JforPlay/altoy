'use strict';

import { debounce, hideElement, showToast, setupScrollToTop, toggleElement, onThemeChange, renderStatus, loadPageData } from '../utils.js';
import { setup as setupData, loadShipData, ensureSkinData, PRIMARY_STATS, getSkinTypeList, classifyGimmick, recomputeSkinStats, recomputeCombatStats } from './shipgirl-stats.data.js';
import { setup as setupDashboard, ensureTreemapPlugin, renderShipDashboard, renderSkinDashboard, renderTopStatChart, destroyAllCharts } from './shipgirl-stats.dashboard.js';
import { setup as setupTable, renderShipTable, renderSkinTable } from './shipgirl-stats.table.js';
import { setup as setupCompare, updateCompareBar, openCompareModal } from './shipgirl-stats.compare.js';

const state = {
    shipInfoData: [], skinSubsetData: [], skinReleaseDates: {},
    nationalityData: {}, shipTypeData: {}, attrTypeData: {},
    shipStats: [], skinByShip: new Map(),
    shipStatsById: new Map(),
    filteredShipStats: null,
    activeTab: 'ship',
    skinDataReady: false,
    compareList: [],
    showRetrofit: true,
    retrofitOnly: false,
    researchTypeByName: new Map(),
    rarityFilter: new Set(),
    gimmickFilter: new Set(),
    skinTypeFilter: '',
    skinFilterPredicate: null,
    shipSort: null, skinSort: null,
    shipPage: 1, skinPage: 1, shipExpanded: false,
    shipThresholds: {}, skinThresholds: {},
};
let skinFeaturePromise = null;

async function init() {
    setupData(state);
    setupDashboard(state);
    setupTable(state);
    setupCompare(state);

    try {
        await loadShipData();
    } catch (err) {
        console.error('Failed to load stats data:', err);
        showToast('데이터를 불러오지 못했습니다.', 'error');
        hideElement(document.getElementById('loading'));
        showPageStatus('데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
        return;
    }

    hideElement(document.getElementById('loading'));

    populateShipFilterDropdowns();
    updateResearchChips();
    setupEventListeners();
    setupThresholdFilters();
    applyFilters();
    setupScrollToTop('scroll-to-top');
}

function showPageStatus(message) {
    const status = document.getElementById('statsPageStatus');
    if (!status) return;
    status.hidden = false;
    renderStatus(status, message, 'error');
}

async function loadSkinTabDependencies() {
    let treemapError = null;
    const [skinData, treemapReady] = await Promise.all([
        ensureSkinData(),
        ensureTreemapPlugin().catch((error) => {
            treemapError = error;
            return false;
        }),
    ]);
    return { skinData, treemapReady, treemapError };
}

function ensureSkinTabReady() {
    if (skinFeaturePromise) return skinFeaturePromise;

    const needsSkinData = !state.skinDataReady;
    const status = document.getElementById('skinTabStatus');
    const skinTab = document.getElementById('skinTab');

    if (needsSkinData) {
        toggleElement(status, true);
        toggleElement('skinTabContent', false);
        skinTab?.setAttribute('aria-busy', 'true');
    }

    skinFeaturePromise = (async () => {
        const result = needsSkinData
            ? await loadPageData(loadSkinTabDependencies, status, {
                loadingMessage: '스킨 통계를 불러오는 중...',
                errorMessage: '스킨 통계를 불러오지 못했습니다.',
                retryLabel: '다시 시도',
                contextLabel: 'Shipgirl stats skin tab',
            })
            : await loadSkinTabDependencies();

        if (!result) {
            skinTab?.setAttribute('aria-busy', 'false');
            return false;
        }

        populateSkinTypeDropdown();
        toggleElement(status, false);
        toggleElement('skinTabContent', true);
        updateSkinChrome();
        skinTab?.setAttribute('aria-busy', 'false');

        if (!result.treemapReady) {
            console.warn('Shipgirl stats treemap is unavailable:', result.treemapError);
            showToast('스킨 타입 차트를 불러오지 못했습니다.', 'error');
        }

        updateCompareBar();
        return true;
    })().finally(() => {
        skinFeaturePromise = null;
    });

    return skinFeaturePromise;
}

function updateSkinChrome() {
    const show = state.activeTab === 'skin' && state.skinDataReady;
    document.querySelectorAll('.skin-only-filter').forEach(el => {
        toggleElement(el, show);
    });
    toggleElement('skinSummaryContent', show);
}

function populateShipFilterDropdowns() {
    const shipTypeSelect = document.getElementById('shipTypeFilter');
    if (shipTypeSelect) {
        const typeEntries = Object.entries(state.shipTypeData)
            .map(([id, entry]) => ({ id, name: entry.type_name || String(id) }))
            .filter(e => e.name)
            .sort((a, b) => a.name.localeCompare(b.name, 'ko'));

        shipTypeSelect.replaceChildren(createOption('', '모든 함종'));
        for (const entry of typeEntries) {
            shipTypeSelect.appendChild(createOption(entry.id, entry.name));
        }
    }

    const nationalitySelect = document.getElementById('nationalityFilter');
    if (nationalitySelect) {
        const natEntries = Object.entries(state.nationalityData)
            .map(([id, entry]) => ({ id, name: entry.name || '' }))
            .filter(e => e.name)
            .sort((a, b) => a.name.localeCompare(b.name, 'ko'));

        nationalitySelect.replaceChildren(createOption('', '모든 진영'));
        for (const entry of natEntries) {
            nationalitySelect.appendChild(createOption(entry.id, entry.name));
        }
    }

}

function populateSkinTypeDropdown() {
    const skinTypeSelect = document.getElementById('skinTypeFilter');
    if (skinTypeSelect) {
        skinTypeSelect.replaceChildren(createOption('', '모든 스킨 타입'));
        for (const type of getSkinTypeList()) {
            skinTypeSelect.appendChild(createOption(type, type));
        }
        skinTypeSelect.value = state.skinTypeFilter;
    }
}

function createOption(value, label) {
    const option = document.createElement('option');
    option.value = String(value);
    option.textContent = label;
    return option;
}

function setupThresholdFilters() {
    const shipControls = document.getElementById('shipThresholdControls');
    if (shipControls) {
        const fragment = document.createDocumentFragment();
        for (const stat of PRIMARY_STATS) {
            const label = _getAttrLabel(stat);
            fragment.appendChild(createThresholdInput(label, 'stat', stat));
        }
        shipControls.appendChild(fragment);

        shipControls.addEventListener('input', debounce(() => {
            state.shipThresholds = {};
            shipControls.querySelectorAll('.threshold-input[data-stat]').forEach(input => {
                const val = parseFloat(input.value);
                if (!isNaN(val) && val > 0) {
                    state.shipThresholds[input.dataset.stat] = val;
                }
            });
            applyFilters();
        }, 300));
    }

    const shipToggle = document.getElementById('shipThresholdToggle');
    if (shipToggle) {
        shipToggle.addEventListener('click', () => {
            const section = shipToggle.closest('.threshold-section');
            if (!section) return;
            const isOpen = section.classList.toggle('open');
            shipToggle.setAttribute('aria-expanded', String(isOpen));
        });
    }

    const skinControls = document.getElementById('skinThresholdControls');
    if (skinControls) {
        const skinThresholdDefs = [
            { key: 'total',        label: '총 스킨' },
            { key: 'L2D',          label: 'L2D' },
            { key: 'L2D+',         label: 'L2D+' },
            { key: '듀얼',          label: '듀얼' },
            { key: 'daysSinceLast', label: '경과일' },
        ];

        const fragment = document.createDocumentFragment();
        for (const def of skinThresholdDefs) {
            fragment.appendChild(createThresholdInput(def.label, 'skinStat', def.key));
        }
        skinControls.appendChild(fragment);

        skinControls.addEventListener('input', debounce(() => {
            state.skinThresholds = {};
            skinControls.querySelectorAll('.threshold-input[data-skin-stat]').forEach(input => {
                const val = parseFloat(input.value);
                if (!isNaN(val) && val > 0) {
                    state.skinThresholds[input.dataset.skinStat] = val;
                }
            });
            applyFilters();
        }, 300));
    }

    const skinToggle = document.getElementById('skinThresholdToggle');
    if (skinToggle) {
        skinToggle.addEventListener('click', () => {
            const section = skinToggle.closest('.threshold-section');
            if (!section) return;
            const isOpen = section.classList.toggle('open');
            skinToggle.setAttribute('aria-expanded', String(isOpen));
        });
    }
}

function createThresholdInput(labelText, dataKey, dataValue) {
    const group = document.createElement('div');
    group.className = 'threshold-group';

    const inputId = `threshold-${dataKey}-${String(dataValue).replace(/[^a-z0-9_-]/gi, '-')}`;

    const label = document.createElement('label');
    label.className = 'threshold-label';
    label.htmlFor = inputId;
    label.textContent = labelText;

    const input = document.createElement('input');
    input.id = inputId;
    input.type = 'number';
    input.className = 'threshold-input';
    input.min = '0';
    input.placeholder = '최솟값';
    input.dataset[dataKey] = dataValue;

    group.appendChild(label);
    group.appendChild(input);
    return group;
}

function applyFilters() {
    const searchEl = document.getElementById('searchInput');
    const search = searchEl ? searchEl.value.toLowerCase().trim() : '';

    const shipTypeEl = document.getElementById('shipTypeFilter');
    const shipType = shipTypeEl ? shipTypeEl.value : '';

    const nationalityEl = document.getElementById('nationalityFilter');
    const nationality = nationalityEl ? nationalityEl.value : '';

    // On the ship tab, restore the full aggregate so the compare modal stays consistent.
    if (state.activeTab === 'skin') {
        state.skinFilterPredicate = buildSkinPredicate();
    } else {
        state.skinFilterPredicate = null;
    }
    recomputeSkinStats(state.skinFilterPredicate);

    let result = state.shipStats || [];

    if (search) {
        result = result.filter(entry => {
            const name = entry.ship && entry.ship.name ? entry.ship.name.toLowerCase() : '';
            return name.includes(search);
        });
    }

    if (state.rarityFilter.size > 0) {
        result = result.filter(entry =>
            state.rarityFilter.has(entry.rarity)
            || (entry.research && state.rarityFilter.has(entry.research))
        );
    }

    if (state.retrofitOnly) {
        result = result.filter(entry => entry.isRetrofit);
    }

    if (shipType) {
        result = result.filter(entry => String(entry.shipType) === shipType);
    }

    if (nationality) {
        result = result.filter(entry => entry.ship && String(entry.ship.nationality) === nationality);
    }

    if (state.activeTab === 'skin' && state.skinFilterPredicate) {
        result = result.filter(entry => entry.skin && entry.skin.total > 0);
    }

    if (state.activeTab === 'ship' && Object.keys(state.shipThresholds).length > 0) {
        result = result.filter(entry => {
            for (const [stat, minVal] of Object.entries(state.shipThresholds)) {
                const val = entry.combat ? (entry.combat[stat] || 0) : 0;
                if (val < minVal) return false;
            }
            return true;
        });
    }

    if (state.activeTab === 'skin' && Object.keys(state.skinThresholds).length > 0) {
        result = result.filter(entry => {
            for (const [key, minVal] of Object.entries(state.skinThresholds)) {
                const val = entry.skin ? (entry.skin[key] ?? 0) : 0;
                if (val < minVal) return false;
            }
            return true;
        });
    }

    state.filteredShipStats = result;
    renderActiveTab();
}

const debouncedApplyFilters = debounce(() => {
    state.shipPage = 1;
    state.skinPage = 1;
    applyFilters();
}, 300);

async function switchTab(tab) {
    if (tab !== 'ship' && tab !== 'skin') return;
    state.activeTab = tab;

    document.querySelectorAll('.tab-toggle-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tab === tab);
        btn.setAttribute('aria-pressed', String(btn.dataset.tab === tab));
    });

    const indicator = document.querySelector('.tab-toggle-indicator');
    if (indicator) {
        indicator.classList.toggle('right', tab === 'skin');
    }

    const shipTab = document.getElementById('shipTab');
    const skinTab = document.getElementById('skinTab');
    if (shipTab) shipTab.classList.toggle('active', tab === 'ship');
    if (skinTab) skinTab.classList.toggle('active', tab === 'skin');

    toggleElement('shipSummaryContent', tab === 'ship');
    updateSkinChrome();

    updateCompareBar();
    if (tab === 'skin') {
        const ready = await ensureSkinTabReady();
        if (!ready || state.activeTab !== 'skin') return;
    }

    applyFilters();
}

function renderActiveTab() {
    if (state.activeTab === 'ship') {
        renderShipDashboard();
        renderShipTable();
    } else if (state.skinDataReady) {
        renderSkinDashboard();
        renderSkinTable();
    }
}

function setupEventListeners() {
    document.querySelectorAll('.tab-toggle-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            void switchTab(btn.dataset.tab).catch((error) => {
                console.error('Failed to activate stats tab:', error);
                showToast('탭을 열지 못했습니다.', 'error');
            });
        });
    });

    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
        searchInput.addEventListener('input', debouncedApplyFilters);
    }

    setupChipGroup('rarityChips', 'rarity', state.rarityFilter, () => {
        state.shipPage = 1;
        state.skinPage = 1;
        applyFilters();
    });

    setupToggleButton('retrofitShow', () => state.showRetrofit, (on) => {
        state.showRetrofit = on;
        recomputeCombatStats();
        resetPagesAndFilter();
    });

    setupToggleButton('retrofitOnly', () => state.retrofitOnly, (on) => {
        state.retrofitOnly = on;
        resetPagesAndFilter();
    });

    setupChipGroup('gimmickChips', 'gimmick', state.gimmickFilter, () => {
        state.skinPage = 1;
        applyFilters();
    });

    const skinTypeFilter = document.getElementById('skinTypeFilter');
    if (skinTypeFilter) {
        skinTypeFilter.addEventListener('change', () => {
            state.skinTypeFilter = skinTypeFilter.value;
            state.skinPage = 1;
            applyFilters();
        });
    }

    const shipTypeFilter = document.getElementById('shipTypeFilter');
    if (shipTypeFilter) {
        shipTypeFilter.addEventListener('change', () => {
            state.shipPage = 1;
            state.skinPage = 1;
            applyFilters();
        });
    }

    const nationalityFilter = document.getElementById('nationalityFilter');
    if (nationalityFilter) {
        nationalityFilter.addEventListener('change', () => {
            state.shipPage = 1;
            state.skinPage = 1;
            applyFilters();
        });
    }

    const shipExpandCols = document.getElementById('shipExpandCols');
    if (shipExpandCols) {
        shipExpandCols.addEventListener('click', () => {
            state.shipExpanded = !state.shipExpanded;
            shipExpandCols.classList.toggle('active', state.shipExpanded);
            shipExpandCols.setAttribute('aria-pressed', String(state.shipExpanded));
            renderShipTable();
        });
    }

    const topStatSelector = document.getElementById('topStatSelector');
    if (topStatSelector) {
        topStatSelector.addEventListener('change', () => renderTopStatChart());
    }

    _setupCompareCheckboxes('shipTableBody');
    _setupCompareCheckboxes('skinTableBody');

    const compareBtn = document.getElementById('compareBtn');
    if (compareBtn) {
        compareBtn.addEventListener('click', () => openCompareModal());
    }

    const compareClearBtn = document.getElementById('compareClearBtn');
    if (compareClearBtn) {
        compareClearBtn.addEventListener('click', () => {
            state.compareList = [];
            updateCompareBar();
            document.querySelectorAll('.compare-check').forEach(cb => {
                cb.checked = false;
            });
        });
    }

    onThemeChange(() => {
        destroyAllCharts();
        renderActiveTab();
    });
}

function _setupCompareCheckboxes(tbodyId) {
    const tbody = document.getElementById(tbodyId);
    if (!tbody) return;

    tbody.addEventListener('change', e => {
        const cb = e.target.closest('.compare-check');
        if (!cb) return;

        const shipId = cb.dataset.ship;
        if (!shipId) return;

        if (cb.checked) {
            if (state.compareList.length >= 3) {
                cb.checked = false;
                showToast('최대 3개까지 비교할 수 있습니다.', 'info');
                return;
            }
            if (!state.compareList.includes(shipId)) {
                state.compareList.push(shipId);
            }
        } else {
            state.compareList = state.compareList.filter(id => id !== shipId);
        }

        updateCompareBar();
    });
}

function setupChipGroup(containerId, attr, selectedSet, onChange) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const chips = [...container.querySelectorAll('.chip')];
    const allChip = chips.find(c => !c.dataset[attr]);
    const catChips = chips.filter(c => c.dataset[attr]);
    // A `data-sub` chip refines a category (PR ⊂ SSR, DR ⊂ UR), so it must not count toward the collapse to
    // 전체.
    const primaryChips = catChips.filter(c => !c.dataset.sub);

    function render() {
        const allMode = selectedSet.size === 0;
        if (allChip) {
            allChip.classList.toggle('active', allMode);
            allChip.setAttribute('aria-pressed', String(allMode));
        }
        for (const chip of catChips) {
            const on = selectedSet.has(chip.dataset[attr]);
            chip.classList.toggle('active', on);
            chip.setAttribute('aria-pressed', String(on));
        }
    }

    container.addEventListener('click', (e) => {
        const chip = e.target.closest('.chip');
        if (!chip || !container.contains(chip)) return;

        const value = chip.dataset[attr];
        if (!value) {
            selectedSet.clear();
        } else {
            if (selectedSet.has(value)) selectedSet.delete(value);
            else selectedSet.add(value);
            if (primaryChips.length && primaryChips.every(c => selectedSet.has(c.dataset[attr]))) {
                selectedSet.clear();
            }
        }
        render();
        onChange();
    });

    render();
}

function setupToggleButton(id, read, write) {
    const btn = document.getElementById(id);
    if (!btn) return;

    const render = () => {
        const on = read();
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', String(on));
    };

    btn.addEventListener('click', () => {
        write(!read());
        render();
    });
    render();
}

function resetPagesAndFilter() {
    state.shipPage = 1;
    state.skinPage = 1;
    applyFilters();
}

function updateResearchChips() {
    const show = state.researchTypeByName.size > 0;
    document.querySelectorAll('#rarityChips .chip[data-sub="research"]').forEach(chip => {
        toggleElement(chip, show);
    });
}

function buildSkinPredicate() {
    const gimmicks = state.gimmickFilter;
    const skinType = state.skinTypeFilter;
    if (gimmicks.size === 0 && !skinType) return null;

    return (skin) => {
        if (skinType && skin['스킨 타입 - 한글'] !== skinType) return false;
        if (gimmicks.size > 0) {
            const labels = classifyGimmick(skin);
            let hit = false;
            for (const label of labels) {
                if (gimmicks.has(label)) { hit = true; break; }
            }
            if (!hit) return false;
        }
        return true;
    };
}

function _getAttrLabel(stat) {
    if (!state.attrTypeData) return stat;
    const lower = stat.toLowerCase();
    const entry = Object.values(state.attrTypeData).find(
        a => a.name === lower || a.name2 === lower
    );
    return entry ? entry.condition : stat;
}

init();
