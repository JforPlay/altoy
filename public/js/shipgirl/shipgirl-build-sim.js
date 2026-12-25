import { fetchJSON, fetchJSONWithCache, resolveUrl, getStorageItem, setStorageItem, createImgElement, createMaterialIcon, debounce, showToast, openModal, closeModal, DATA_FOR_TOY_BASE, RARITY_ORDER, RARITY_TIERS_DESC, sanitizeClassToken, onThemeChange, renderStatus } from '../utils.js';
import { buildPoolProbabilities, applyDespairUrPickup, rarityShares, cumulativeChance, formatPercent } from './build-sim.probability.js';
(function () {
    'use strict';

    const state = {
        currentPool: 'pickup',
        poolData: {},
        originalPoolData: {},
        pickupData: null,
        shipDatabase: null,
        customShips: {},
        selectedShip: null,
        despairSelections: {},
        modalState: {
            basePool: null,
            selectedShips: [],
            currentRarityTab: 'UR'
        },
        buildStats: {
            total: 0,
            UR: 0,
            SSR: 0,
            SR: 0,
            R: 0,
            N: 0,
            cubes: 0,
            money: 0
        },
        filters: {
            rarity: 'all',
            search: ''
        }
    };

    const DESPAIR_PICKUP_RATES = {
        UR: 2.0,
        SSR: 2.0,
        SR: 2.5
    };

    const DEFAULT_SHIP_ICON = resolveUrl('assets/img/default-ship.webp');

    const BUILD_COSTS = {
        '1': { cubes: 1, money: 600 },           // Light
        '2': { cubes: 2, money: 1500 },          // Medium
        '3': { cubes: 2, money: 1500 },          // Heavy
        'pickup': { cubes: 2, money: 1500 },
        'despair-1': { cubes: 1, money: 600 },
        'despair-2': { cubes: 2, money: 1500 },
        'despair-3': { cubes: 2, money: 1500 }
    };

    const POOL_PROBABILITIES_BASE = {
        '1': { // Light
            UR: 0,
            SSR: 7,
            SR: 12,
            R: 26
        },
        '2': { // Medium
            UR: 1.2,
            SSR: 7,
            SR: 12,
            R: 51
        },
        '3': { // Heavy
            UR: 1.2,
            SSR: 7,
            SR: 12,
            R: 51
        },
        'pickup': {
            UR: 1.2,
            SSR: 7,
            SR: 12,
            R: 51
        },
        'despair-1': {
            UR: 0,
            SSR: 7,
            SR: 12,
            R: 26
        },
        'despair-2': {
            UR: 1.2,
            SSR: 7,
            SR: 12,
            R: 51
        },
        'despair-3': {
            UR: 1.2,
            SSR: 7,
            SR: 12,
            R: 51
        }
    };

    const POOL_PROBABILITIES = buildPoolProbabilities(POOL_PROBABILITIES_BASE);

    function getPoolProbability(poolId) {
        if (POOL_PROBABILITIES[poolId]) {
            return POOL_PROBABILITIES[poolId];
        }

        if (poolId?.startsWith('pickup-')) {
            const pickupConfig = state.pickupData?.[poolId];
            if (pickupConfig) {
                const basePoolId = pickupConfig.basePool;
                return POOL_PROBABILITIES[basePoolId];
            }
        }

        return POOL_PROBABILITIES['3'];
    }

    function getBuildCost(poolId) {
        if (BUILD_COSTS[poolId]) {
            return BUILD_COSTS[poolId];
        }

        if (poolId?.startsWith('pickup-')) {
            const pickupConfig = state.pickupData?.[poolId];
            if (pickupConfig) {
                const basePoolId = pickupConfig.basePool;
                return BUILD_COSTS[basePoolId];
            }
        }

        return BUILD_COSTS['3'];
    }

    function showPageStatus(message) {
        const status = document.getElementById('build-sim-status');
        if (!status) return;
        status.textContent = message;
        status.hidden = false;
    }

    function renderGridStatus(container, message, type = 'empty') {
        const status = renderStatus(container, message, type, { compact: true });
        if (status) status.style.gridColumn = '1 / -1';
        return status;
    }

    let shipSelectEl = null;
    let probabilityGraphEl = null;

    async function init() {
        try {
            await loadData();
        } catch (error) {
            console.error('Failed to initialize build simulator:', error);
            showPageStatus('건조 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
            return;
        }

        renderPoolButtons();

        shipSelectEl = document.getElementById('ship-select');
        probabilityGraphEl = document.getElementById('probability-graph');

        setupEventListeners();

        selectPool(Object.keys(state.pickupData)[0] || '1');
        loadSavedStats();
    }

    async function loadData() {
        const data = await fetchJSON('data/shipgirl/ship_build_sim_data.json');
        state.poolData = JSON.parse(JSON.stringify(data));
        state.originalPoolData = JSON.parse(JSON.stringify(data));

        const limitedBuildData = await fetchJSON('data/shipgirl/limited_build_shipgirls.json');
        state.pickupData = parsePickupDataFromLimitedBuilds(limitedBuildData);

        state.customShips = { '1': [], '2': [], '3': [], 'despair-1': [], 'despair-2': [], 'despair-3': [] };
        Object.keys(state.pickupData).forEach(poolId => {
            state.customShips[poolId] = [];
        });

        state.poolData['despair-1'] = {};
        state.poolData['despair-2'] = {};
        state.poolData['despair-3'] = {};
        state.originalPoolData['despair-1'] = {};
        state.originalPoolData['despair-2'] = {};
        state.originalPoolData['despair-3'] = {};

        buildAllPickupPools();
    }

    function parsePickupDataFromLimitedBuilds(limitedBuildData) {
        const pickupData = {};

        if (!limitedBuildData.banners) return pickupData;

        limitedBuildData.banners.forEach(banner => {
            const buildId = banner.build_id;
            const bannerType = banner.banner_type;
            const shipgirls = banner.shipgirls;

            const basePool = String(bannerType);

            const ships = {};
            Object.entries(shipgirls).forEach(([shipId, shipData]) => {
                let pickupRate;
                if (shipData.rarity === 'UR') {
                    pickupRate = 1.2;
                } else if (shipData.rarity === 'SSR') {
                    pickupRate = 2.0;
                } else if (shipData.rarity === 'SR') {
                    pickupRate = 2.5;
                } else {
                    pickupRate = 2.0;
                }

                ships[shipData.name] = {
                    name: shipData.name,
                    rarity: shipData.rarity,
                    icon: shipData.icon,
                    pickupRate: pickupRate,
                    shipId: shipId
                };
            });

            if (Object.keys(ships).length > 0) {
                pickupData[`pickup-${buildId}`] = {
                    basePool: basePool,
                    poolId: buildId,
                    buildName: banner.build_name,
                    ships: ships
                };
            }
        });

        return pickupData;
    }

    function buildAllPickupPools() {
        if (!state.pickupData) return;

        Object.entries(state.pickupData).forEach(([pickupPoolId, poolConfig]) => {
            buildPickupPool(pickupPoolId, poolConfig.basePool, poolConfig.ships);
        });
    }

    function buildPickupPool(pickupPoolId, basePoolId, pickupShips) {
        if (!state.originalPoolData[basePoolId]) return;

        state.poolData[pickupPoolId] = JSON.parse(JSON.stringify(state.originalPoolData[basePoolId]));

        const pickupByRarity = {};
        Object.values(pickupShips).forEach(ship => {
            if (!pickupByRarity[ship.rarity]) {
                pickupByRarity[ship.rarity] = [];
            }
            pickupByRarity[ship.rarity].push(ship);
        });

        Object.keys(pickupByRarity).forEach(rarity => {
            const rarityPickupShips = pickupByRarity[rarity];

            if (rarity === 'UR') {
                const existingURs = Object.keys(state.poolData[pickupPoolId]).filter(id => {
                    const ship = state.poolData[pickupPoolId][id];
                    return ship.rarity === 'UR';
                });

                existingURs.forEach(id => {
                    delete state.poolData[pickupPoolId][id];
                });

                rarityPickupShips.forEach(ship => {
                    const shipId = ship.shipId || ship.name;
                    
                    state.poolData[pickupPoolId][shipId] = {
                        name: ship.name,
                        rarity: ship.rarity,
                        icon: ship.icon || DEFAULT_SHIP_ICON,
                        isPickup: true,
                        pickupRate: ship.pickupRate
                    };
                });
            } else {
                rarityPickupShips.forEach(ship => {
                    const foundShip = findShipInPoolByName(basePoolId, ship.name);
                    
                    if (foundShip) {
                        state.poolData[pickupPoolId][foundShip.id].isPickup = true;
                        state.poolData[pickupPoolId][foundShip.id].pickupRate = ship.pickupRate;
                        if (ship.icon) {
                            state.poolData[pickupPoolId][foundShip.id].icon = ship.icon;
                        }
                    } else {
                        const shipId = ship.shipId || ship.name;
                        state.poolData[pickupPoolId][shipId] = {
                            name: ship.name,
                            rarity: ship.rarity,
                            icon: ship.icon || DEFAULT_SHIP_ICON,
                            isPickup: true,
                            pickupRate: ship.pickupRate
                        };
                    }
                });
            }
        });
        snapshotPool(pickupPoolId);
    }

    function snapshotPool(poolId) {
        state.originalPoolData[poolId] = JSON.parse(JSON.stringify(state.poolData[poolId]));
        state.customShips[poolId] = [];
    }

    function findShipInPoolByName(poolId, shipName) {
        if (!state.originalPoolData[poolId]) return null;
        
        for (const [id, ship] of Object.entries(state.originalPoolData[poolId])) {
            if (ship.name === shipName) {
                return { id, ...ship };
            }
        }
        return null;
    }

    function renderPoolButtons() {
        const poolSelector = document.querySelector('.pool-selector');
        poolSelector.replaceChildren();

        const primaryGroup = document.createElement('div');
        primaryGroup.className = 'pool-group card-grid';

        const despairGroup = document.createElement('div');
        despairGroup.className = 'pool-group card-grid';

        if (state.pickupData) {
            Object.entries(state.pickupData).forEach(([pickupPoolId, poolConfig]) => {
                const poolIdNumber = poolConfig.poolId;
                const btn = createPoolButton(pickupPoolId, '⭐', `한정 건조 #${poolIdNumber}`, false);
                primaryGroup.appendChild(btn);
            });
        }

        const staticPools = [
            { pool: '1', icon: '💧', name: '소형함 건조' },
            { pool: '2', icon: '⚓', name: '중형함 건조' },
            { pool: '3', icon: '🔱', name: '특형함 건조' }
        ];

        staticPools.forEach(({ pool, icon, name }) => {
            const btn = createPoolButton(pool, icon, name, false);
            primaryGroup.appendChild(btn);
        });

        const despairPools = [
            { pool: 'despair-1', basePool: '1', icon: '⚡', name: '절망 건조 - 소형함' },
            { pool: 'despair-2', basePool: '2', icon: '⚡', name: '절망 건조 - 중형함' },
            { pool: 'despair-3', basePool: '3', icon: '⚡', name: '절망 건조 - 특형함' }
        ];

        despairPools.forEach(({ pool, basePool, icon, name }) => {
            const btn = createPoolButton(pool, icon, name, false, basePool);
            despairGroup.appendChild(btn);
        });

        poolSelector.appendChild(primaryGroup);
        poolSelector.appendChild(despairGroup);
    }

    function createPoolButton(pool, icon, name, isPickup = false, basePool = null) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-secondary pool-btn';
        btn.dataset.pool = pool;
        btn.setAttribute('aria-pressed', 'false');
        
        if (isPickup) btn.dataset.isPickup = 'true';
        if (basePool) btn.dataset.basePool = basePool;

        const iconEl = document.createElement('span');
        iconEl.className = 'pool-icon';
        iconEl.textContent = icon;

        const nameEl = document.createElement('span');
        nameEl.className = 'pool-name';
        nameEl.textContent = name;

        btn.append(iconEl, nameEl);

        return btn;
    }

    function openDespairModal(basePool, despairPoolId) {
        state.modalState.basePool = basePool;
        state.modalState.selectedShips = [...(state.despairSelections[despairPoolId] || [])];
        state.modalState.currentRarityTab = 'UR';

        openModal('despair-modal');

        document.querySelectorAll('.rarity-tab').forEach(tab => {
            const isActive = tab.dataset.rarity === 'UR';
            tab.classList.toggle('active', isActive);
            tab.setAttribute('aria-pressed', String(isActive));
        });

        renderModalShipGrid();
        updateModalSelectionStatus();
    }

    function closeDespairModal() {
        closeModal('despair-modal');
        state.modalState = {
            basePool: null,
            selectedShips: [],
            currentRarityTab: 'UR'
        };
    }

    function renderModalShipGrid() {
        const grid = document.getElementById('modal-ship-grid');
        const basePool = state.modalState.basePool;
        const currentRarity = state.modalState.currentRarityTab;

        if (!basePool || !state.originalPoolData[basePool]) {
            renderGridStatus(grid, '로딩 중...', 'loading');
            return;
        }

        const ships = Object.entries(state.originalPoolData[basePool])
            .filter(([id, ship]) => ship.rarity === currentRarity)
            .map(([id, ship]) => ({ id, ...ship }));

        if (ships.length === 0) {
            renderGridStatus(grid, `${currentRarity} 함순이가 없습니다.`);
            return;
        }

        const fragment = document.createDocumentFragment();
        ships.forEach(ship => {
            const isSelected = state.modalState.selectedShips.some(s => s.id === ship.id);

            const card = document.createElement('div');
            card.className = `modal-ship-card ${sanitizeClassToken(ship.rarity).toLowerCase()}`;
            if (isSelected) card.classList.add('selected');
            card.tabIndex = 0;
            card.setAttribute('role', 'button');
            card.setAttribute('aria-pressed', String(isSelected));

            const img = createImgElement(ship.icon || DEFAULT_SHIP_ICON, ship.name, {
                className: 'modal-ship-icon',
                fallback: DEFAULT_SHIP_ICON,
            });

            const name = document.createElement('div');
            name.className = 'modal-ship-name';
            name.textContent = ship.name;

            const rarity = document.createElement('div');
            rarity.className = `modal-ship-rarity ${sanitizeClassToken(ship.rarity).toLowerCase()}`;
            rarity.textContent = ship.rarity;

            card.append(img, name, rarity);

            if (isSelected) {
                const selected = document.createElement('div');
                selected.className = 'selected-check';
                selected.appendChild(createMaterialIcon('check_circle'));
                card.appendChild(selected);
            }

            card.addEventListener('click', () => toggleShipSelection(ship));
            card.addEventListener('keydown', event => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    toggleShipSelection(ship);
                }
            });
            fragment.appendChild(card);
        });
        grid.replaceChildren(fragment);
    }

    function toggleShipSelection(ship) {
        const selectedShips = state.modalState.selectedShips;
        const index = selectedShips.findIndex(s => s.id === ship.id);

        if (index !== -1) {
            selectedShips.splice(index, 1);
        } else {
            const urCount = selectedShips.filter(s => s.rarity === 'UR').length;
            const totalCount = selectedShips.length;

            if (totalCount >= 2) {
                showToast('최대 2척까지만 선택할 수 있습니다.', 'info');
                return;
            }

            if (ship.rarity === 'UR' && urCount >= 1) {
                showToast('UR은 최대 1척까지만 선택할 수 있습니다.', 'info');
                return;
            }

            selectedShips.push(ship);
        }

        renderModalShipGrid();
        updateModalSelectionStatus();
    }

    function updateModalSelectionStatus() {
        const selectedShips = state.modalState.selectedShips;
        const urCount = selectedShips.filter(s => s.rarity === 'UR').length;
        const totalCount = selectedShips.length;

        document.getElementById('selected-count').textContent = totalCount;
        document.getElementById('selected-ur-count').textContent = urCount;

        const confirmBtn = document.getElementById('modal-confirm');
        confirmBtn.disabled = totalCount !== 2;
    }

    function confirmDespairSelection() {
        const selectedShips = state.modalState.selectedShips;
        if (selectedShips.length !== 2) return;

        const despairPoolId = `despair-${state.modalState.basePool}`;

        state.despairSelections[despairPoolId] = [...selectedShips];

        buildDespairPool(despairPoolId, state.modalState.basePool, selectedShips);

        closeDespairModal();
        state.currentPool = despairPoolId;

        document.querySelectorAll('.pool-btn').forEach(btn => {
            btn.classList.toggle('is-active', btn.dataset.pool === despairPoolId);
            btn.setAttribute('aria-pressed', String(btn.dataset.pool === despairPoolId));
        });

        updateProbabilityChart();
        updateShipSelect();
        updateShipProbability();
        renderShipGrid();
        renderAddedShips();
    }

    function buildDespairPool(despairPoolId, basePoolId, selectedShips) {
        if (!state.originalPoolData[basePoolId]) return;

        state.poolData[despairPoolId] = JSON.parse(JSON.stringify(state.originalPoolData[basePoolId]));

        const hasUR = selectedShips.some(s => s.rarity === 'UR');

        selectedShips.forEach(ship => {
            const pickupRate = DESPAIR_PICKUP_RATES[ship.rarity];

            if (state.poolData[despairPoolId][ship.id]) {
                state.poolData[despairPoolId][ship.id].isPickup = true;
                state.poolData[despairPoolId][ship.id].pickupRate = pickupRate;
            }
        });

        if (hasUR) {
            const selectedURId = selectedShips.find(s => s.rarity === 'UR').id;
            Object.keys(state.poolData[despairPoolId]).forEach(id => {
                const ship = state.poolData[despairPoolId][id];
                if (ship.rarity === 'UR' && id !== selectedURId) {
                    delete state.poolData[despairPoolId][id];
                }
            });
        }
        snapshotPool(despairPoolId);
    }

    function setupEventListeners() {
        document.querySelectorAll('.pool-btn').forEach(btn => {
            btn.addEventListener('click', () => selectPool(btn.dataset.pool));
        });

        document.getElementById('build-one').addEventListener('click', () => performBuild(1));
        document.getElementById('build-ten').addEventListener('click', () => performBuild(10));
        document.getElementById('reset-stats').addEventListener('click', resetStats);

        shipSelectEl.addEventListener('change', updateShipProbability);

        document.querySelectorAll('.rarity-filter').forEach(btn => {
            btn.addEventListener('click', () => {
                state.filters.rarity = btn.dataset.rarity;
                document.querySelectorAll('.rarity-filter').forEach(b => {
                    b.classList.remove('active');
                    b.setAttribute('aria-pressed', 'false');
                });
                btn.classList.add('active');
                btn.setAttribute('aria-pressed', 'true');
                renderShipGrid();
            });
        });

        document.getElementById('ship-search').addEventListener('input', debounce((e) => {
            state.filters.search = e.target.value.toLowerCase();
            renderShipGrid();
        }, 150));

        const searchInput = document.getElementById('ship-search-input');
        const dropdown = document.getElementById('ship-dropdown');
        const addBtn = document.getElementById('add-ship-btn');
        const resetBtn = document.getElementById('reset-pool-btn');

        searchInput.addEventListener('focus', () => {
            if (!state.shipDatabase) {
                loadShipDatabase();
            }
        });

        searchInput.addEventListener('input', (e) => {
            filterShipDropdown(e.target.value);
        });

        searchInput.addEventListener('blur', () => {
            setTimeout(() => dropdown.style.display = 'none', 200);
        });

        addBtn.addEventListener('click', addCustomShip);
        resetBtn.addEventListener('click', resetPool);

        const poolCollapseBtn = document.getElementById('pool-collapse-btn');
        const poolContent = document.getElementById('pool-content');
        const poolSectionHeader = document.getElementById('pool-section-header');

        poolSectionHeader.addEventListener('click', () => {
            const isCollapsed = poolContent.classList.toggle('collapsed');
            poolCollapseBtn.classList.toggle('collapsed', isCollapsed);
            poolCollapseBtn.setAttribute('aria-expanded', String(!isCollapsed));
            poolCollapseBtn.setAttribute('aria-label', isCollapsed ? '건조 목록 펼치기' : '건조 목록 접기');
        });

        document.addEventListener('click', (e) => {
            if (!searchInput.contains(e.target) && !dropdown.contains(e.target)) {
                dropdown.style.display = 'none';
            }
        });

        let resizeTimeout;
        window.addEventListener('resize', () => {
            clearTimeout(resizeTimeout);
            resizeTimeout = setTimeout(() => {
                if (shipSelectEl.value) {
                    updateShipProbability();
                }
            }, 250);
        });

        onThemeChange(() => {
            if (probabilityGraphEl && probabilityGraphEl.dataset.shipName) {
                renderGraph(probabilityGraphEl, null);
            }
        });

        const modal = document.getElementById('despair-modal');
        const modalClose = document.getElementById('modal-close');
        const modalCancel = document.getElementById('modal-cancel');
        const modalConfirm = document.getElementById('modal-confirm');

        modalClose.addEventListener('click', closeDespairModal);
        modalCancel.addEventListener('click', closeDespairModal);
        modalConfirm.addEventListener('click', confirmDespairSelection);

        document.querySelectorAll('.rarity-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                state.modalState.currentRarityTab = tab.dataset.rarity;
                document.querySelectorAll('.rarity-tab').forEach(t => {
                    t.classList.remove('active');
                    t.setAttribute('aria-pressed', 'false');
                });
                tab.classList.add('active');
                tab.setAttribute('aria-pressed', 'true');
                renderModalShipGrid();
            });
        });

        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                closeDespairModal();
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && modal.style.display !== 'none') {
                closeDespairModal();
            }
        });
    }

    function selectPool(poolId) {
        if (poolId.startsWith('despair-')) {
            if (!state.despairSelections[poolId] || poolId === state.currentPool) {
                const basePool = poolId.split('-')[1];
                openDespairModal(basePool, poolId);
                return;
            }
        }

        state.currentPool = poolId;

        document.querySelectorAll('.pool-btn').forEach(btn => {
            btn.classList.toggle('is-active', btn.dataset.pool === poolId);
            btn.setAttribute('aria-pressed', String(btn.dataset.pool === poolId));
        });

        updateProbabilityChart();
        updateShipSelect();
        updateShipProbability();
        renderShipGrid();
        renderAddedShips();
    }

    function getEffectiveProbabilities(poolId) {
        const baseProbs = getPoolProbability(poolId);

        if (poolId.startsWith('despair-') && state.despairSelections[poolId]) {
            const hasUR = state.despairSelections[poolId].some(s => s.rarity === 'UR');
            return applyDespairUrPickup(baseProbs, DESPAIR_PICKUP_RATES, hasUR);
        }

        return baseProbs;
    }

    function updateProbabilityChart() {
        const probs = getEffectiveProbabilities(state.currentPool);
        const stackedBar = document.getElementById('stacked-probability-bar');
        const legend = document.getElementById('probability-legend');

        stackedBar.replaceChildren();
        legend.replaceChildren();

        RARITY_TIERS_DESC.forEach(rarity => {
            const percentage = probs[rarity];

            if (percentage > 0) {
                const display = `${formatPercent(percentage)}%`;

                const segment = document.createElement('div');
                segment.className = `stacked-segment ${rarity.toLowerCase()}`;
                segment.style.width = `${percentage}%`;
                const segmentLabel = document.createElement('span');
                segmentLabel.className = 'segment-label';
                segmentLabel.textContent = rarity;

                const segmentValue = document.createElement('span');
                segmentValue.className = 'segment-value';
                segmentValue.textContent = display;

                segment.append(segmentLabel, segmentValue);
                stackedBar.appendChild(segment);

                const legendItem = document.createElement('div');
                legendItem.className = 'legend-item-compact';
                const color = document.createElement('div');
                color.className = `legend-color ${rarity.toLowerCase()}`;

                const text = document.createElement('span');
                text.className = 'legend-text';
                text.textContent = rarity;

                const percent = document.createElement('span');
                percent.className = 'legend-percent';
                percent.textContent = display;

                legendItem.append(color, text, percent);
                legend.appendChild(legendItem);
            }
        });
    }

    function updateShipSelect() {
        const select = shipSelectEl;
        const ships = state.poolData[state.currentPool] || {};

        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = '함순이를 선택하세요';
        select.replaceChildren(placeholder);

        const groupedShips = {};
        Object.entries(ships).forEach(([id, ship]) => {
            if (!groupedShips[ship.rarity]) {
                groupedShips[ship.rarity] = [];
            }
            groupedShips[ship.rarity].push({ id, ...ship });
        });

        RARITY_TIERS_DESC.forEach(rarity => {
            if (groupedShips[rarity]) {
                const optgroup = document.createElement('optgroup');
                optgroup.label = rarity;

                groupedShips[rarity]
                    .sort((a, b) => {
                        const aIsPickup = a.isPickup || a.isCustom;
                        const bIsPickup = b.isPickup || b.isCustom;

                        if (aIsPickup && !bIsPickup) return -1;
                        if (!aIsPickup && bIsPickup) return 1;

                        return a.name.localeCompare(b.name);
                    })
                    .forEach(ship => {
                        const option = document.createElement('option');
                        option.value = ship.id;
                        const pickupLabel = (ship.isPickup || ship.isCustom) ? ' ⭐' : '';
                        option.textContent = `${ship.name}${pickupLabel} (${ship.rarity})`;
                        optgroup.appendChild(option);
                    });

                select.appendChild(optgroup);
            }
        });
    }

    function updateShipProbability() {
        const select = shipSelectEl;
        const shipId = select.value;

        if (!shipId) {
            document.getElementById('single-prob').textContent = '-';
            document.getElementById('ten-prob').textContent = '-';
            document.getElementById('hundred-prob').textContent = '-';
            document.getElementById('graph-container').style.display = 'none';
            return;
        }

        const ship = state.poolData[state.currentPool]?.[shipId];
        if (!ship) {
            select.value = '';
            updateShipProbability();
            return;
        }
        const sameRarity = Object.values(state.poolData[state.currentPool]).filter(s => s.rarity === ship.rarity);
        const shares = rarityShares(sameRarity, getEffectiveProbabilities(state.currentPool)[ship.rarity]);
        const singleProb = shares[sameRarity.indexOf(ship)];

        const tenProb = cumulativeChance(singleProb, 10);
        const hundredProb = cumulativeChance(singleProb, 100);

        document.getElementById('single-prob').textContent = `${singleProb.toFixed(4)}%`;
        document.getElementById('ten-prob').textContent = `${tenProb.toFixed(2)}%`;
        document.getElementById('hundred-prob').textContent = `${hundredProb.toFixed(2)}%`;

        document.getElementById('graph-container').style.display = 'block';
        drawProbabilityGraph(singleProb / 100, ship.name);
    }

    function drawProbabilityGraph(probability, shipName) {
        const canvas = probabilityGraphEl;
        const ctx = canvas.getContext('2d');

        const rect = canvas.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        canvas.width = rect.width * dpr;
        canvas.height = rect.height * dpr;
        ctx.scale(dpr, dpr);

        const width = rect.width;
        const height = rect.height;

        const padding = { top: 40, right: 40, bottom: 60, left: 60 };

        const maxBuilds = 400;
        const dataPoints = [];
        for (let n = 0; n <= maxBuilds; n++) {
            const cumulativeProb = (1 - Math.pow(1 - probability, n)) * 100;
            dataPoints.push({ x: n, y: cumulativeProb });
        }

        canvas.dataset.probability = probability;
        canvas.dataset.shipName = shipName;
        canvas.dataset.dataPoints = JSON.stringify(dataPoints);
        canvas.dataset.maxBuilds = maxBuilds;
        canvas.dataset.padding = JSON.stringify(padding);
        canvas.dataset.width = width;
        canvas.dataset.height = height;

        renderGraph(canvas, null);

        setupGraphInteraction(canvas);
    }

    function renderGraph(canvas, highlightPoint) {
        if (!canvas?.dataset?.dataPoints) return;

        const ctx = canvas.getContext('2d');

        const dataPoints = JSON.parse(canvas.dataset.dataPoints);
        const maxBuilds = parseInt(canvas.dataset.maxBuilds);
        const padding = JSON.parse(canvas.dataset.padding);
        const shipName = canvas.dataset.shipName;

        const rect = canvas.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        canvas.width = rect.width * dpr;
        canvas.height = rect.height * dpr;
        ctx.scale(dpr, dpr);

        const currentWidth = rect.width;
        const currentHeight = rect.height;

        const chartWidth = currentWidth - padding.left - padding.right;
        const chartHeight = currentHeight - padding.top - padding.bottom;

        ctx.clearRect(0, 0, currentWidth, currentHeight);

        const isDark = document.body.classList.contains('dark-mode');
        const css = getComputedStyle(document.body);
        const readVar = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
        const textColor = readVar('--text-primary', '#2a2a2a');
        const gridColor = readVar('--border-color', '#d4d4d4');
        const gridColorLight = isDark
            ? readVar('--highlight-soft', 'rgba(255, 255, 255, 0.1)')
            : readVar('--overlay-light', 'rgba(0, 0, 0, 0.1)');
        const lineColor = readVar('--accent-blue', '#0071eb');
        const highlightColor = readVar('--rarity-ur', '#e91e8c');

        ctx.strokeStyle = gridColorLight;
        ctx.lineWidth = 0.5;
        for (let i = 1; i < 10; i++) {
            if (i % 2 === 0) continue;
            const y = padding.top + chartHeight - (i * chartHeight / 10);
            ctx.beginPath();
            ctx.moveTo(padding.left, y);
            ctx.lineTo(padding.left + chartWidth, y);
            ctx.stroke();
        }

        for (let i = 1; i < 16; i++) {
            if (i % 2 === 0) continue;
            const x = padding.left + (i * chartWidth / 16);
            ctx.beginPath();
            ctx.moveTo(x, padding.top);
            ctx.lineTo(x, padding.top + chartHeight);
            ctx.stroke();
        }

        ctx.strokeStyle = gridColor;
        ctx.lineWidth = 1;
        ctx.font = '12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        ctx.fillStyle = textColor;

        for (let i = 0; i <= 5; i++) {
            const y = padding.top + chartHeight - (i * chartHeight / 5);

            ctx.beginPath();
            ctx.moveTo(padding.left, y);
            ctx.lineTo(padding.left + chartWidth, y);
            ctx.stroke();

            const label = `${i * 20}%`;
            ctx.fillText(label, padding.left - 40, y + 4);
        }

        for (let i = 0; i <= 8; i++) {
            const x = padding.left + (i * chartWidth / 8);

            ctx.beginPath();
            ctx.moveTo(x, padding.top);
            ctx.lineTo(x, padding.top + chartHeight);
            ctx.stroke();

            const label = `${i * 50}`;
            const textWidth = ctx.measureText(label).width;
            ctx.fillText(label, x - textWidth / 2, padding.top + chartHeight + 20);
        }

        ctx.strokeStyle = textColor;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(padding.left, padding.top);
        ctx.lineTo(padding.left, padding.top + chartHeight);
        ctx.lineTo(padding.left + chartWidth, padding.top + chartHeight);
        ctx.stroke();

        ctx.fillStyle = textColor;
        ctx.font = 'bold 14px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

        const xLabel = '건조 횟수';
        const xLabelWidth = ctx.measureText(xLabel).width;
        ctx.fillText(xLabel, padding.left + chartWidth / 2 - xLabelWidth / 2, currentHeight - 20);

        ctx.save();
        ctx.translate(20, padding.top + chartHeight / 2);
        ctx.rotate(-Math.PI / 2);
        const yLabel = '획득 확률 (%)';
        const yLabelWidth = ctx.measureText(yLabel).width;
        ctx.fillText(yLabel, -yLabelWidth / 2, 0);
        ctx.restore();

        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 3;
        ctx.beginPath();

        dataPoints.forEach((point, index) => {
            const x = padding.left + (point.x / maxBuilds) * chartWidth;
            const y = padding.top + chartHeight - (point.y / 100) * chartHeight;

            if (index === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        });

        ctx.stroke();

        ctx.lineTo(padding.left + chartWidth, padding.top + chartHeight);
        ctx.lineTo(padding.left, padding.top + chartHeight);
        ctx.closePath();

        const gradient = ctx.createLinearGradient(0, padding.top, 0, padding.top + chartHeight);
        gradient.addColorStop(0, readVar('--primary-alpha-30', 'rgba(0, 113, 235, 0.3)'));
        gradient.addColorStop(1, readVar('--primary-alpha-10', 'rgba(0, 113, 235, 0.1)'));
        ctx.fillStyle = gradient;
        ctx.fill();

        const notableProbs = [50, 75, 90];
        ctx.fillStyle = lineColor;
        ctx.font = '11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

        notableProbs.forEach(targetProb => {
            const point = dataPoints.find(p => p.y >= targetProb);
            if (point) {
                const x = padding.left + (point.x / maxBuilds) * chartWidth;
                const y = padding.top + chartHeight - (point.y / 100) * chartHeight;

                ctx.beginPath();
                ctx.arc(x, y, 5, 0, Math.PI * 2);
                ctx.fill();

                ctx.fillStyle = textColor;
                ctx.fillText(`${targetProb}% (${point.x}회)`, x + 10, y - 5);
                ctx.fillStyle = lineColor;
            }
        });

        ctx.fillStyle = textColor;
        ctx.font = 'bold 16px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        const title = `${shipName} 획득 확률`;
        const titleWidth = ctx.measureText(title).width;
        ctx.fillText(title, padding.left + chartWidth / 2 - titleWidth / 2, 25);

        if (highlightPoint) {
            const x = padding.left + (highlightPoint.x / maxBuilds) * chartWidth;
            const y = padding.top + chartHeight - (highlightPoint.y / 100) * chartHeight;

            ctx.strokeStyle = highlightColor;
            ctx.lineWidth = 1;
            ctx.setLineDash([5, 5]);

            ctx.beginPath();
            ctx.moveTo(padding.left, y);
            ctx.lineTo(padding.left + chartWidth, y);
            ctx.stroke();

            ctx.beginPath();
            ctx.moveTo(x, padding.top);
            ctx.lineTo(x, padding.top + chartHeight);
            ctx.stroke();

            ctx.setLineDash([]);

            ctx.fillStyle = highlightColor;
            ctx.beginPath();
            ctx.arc(x, y, 6, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(x, y, 6, 0, Math.PI * 2);
            ctx.stroke();
        }
    }

    function setupGraphInteraction(canvas) {
        if (!canvas?.parentNode) return;

        const newCanvas = canvas.cloneNode(true);
        canvas.parentNode.replaceChild(newCanvas, canvas);
        canvas = newCanvas;
        probabilityGraphEl = newCanvas;

        let tooltip = document.getElementById('graph-tooltip');
        if (!tooltip) {
            tooltip = document.createElement('div');
            tooltip.id = 'graph-tooltip';
            tooltip.className = 'graph-tooltip';
            document.body.appendChild(tooltip);
        }

        const showTooltip = (e) => {
            const rect = canvas.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;

            const dataPoints = JSON.parse(canvas.dataset.dataPoints);
            const maxBuilds = parseInt(canvas.dataset.maxBuilds);
            const padding = JSON.parse(canvas.dataset.padding);
            const width = parseFloat(canvas.dataset.width);
            const height = parseFloat(canvas.dataset.height);
            const shipName = canvas.dataset.shipName;

            const chartWidth = width - padding.left - padding.right;
            const chartHeight = height - padding.top - padding.bottom;

            if (x < padding.left || x > padding.left + chartWidth ||
                y < padding.top || y > padding.top + chartHeight) {
                tooltip.style.display = 'none';
                renderGraph(canvas, null);
                return;
            }

            const buildNumber = Math.round(((x - padding.left) / chartWidth) * maxBuilds);
            const dataPoint = dataPoints[buildNumber];

            if (dataPoint) {
                tooltip.style.display = 'block';
                tooltip.replaceChildren(
                    createTooltipLine('tooltip-ship', shipName),
                    createTooltipLine('tooltip-builds', '건조 횟수: ', `${dataPoint.x}회`),
                    createTooltipLine('tooltip-prob', '획득 확률: ', `${dataPoint.y.toFixed(2)}%`)
                );

                const tooltipRect = tooltip.getBoundingClientRect();
                let tooltipX = e.clientX + 15;
                let tooltipY = e.clientY - tooltipRect.height / 2;

                if (tooltipX + tooltipRect.width > window.innerWidth) {
                    tooltipX = e.clientX - tooltipRect.width - 15;
                }
                if (tooltipY < 0) {
                    tooltipY = 5;
                }
                if (tooltipY + tooltipRect.height > window.innerHeight) {
                    tooltipY = window.innerHeight - tooltipRect.height - 5;
                }

                tooltip.style.left = `${tooltipX}px`;
                tooltip.style.top = `${tooltipY}px`;

                renderGraph(canvas, dataPoint);
            }
        };

        const hideTooltip = () => {
            tooltip.style.display = 'none';
            renderGraph(canvas, null);
        };

        canvas.addEventListener('mousemove', showTooltip);
        canvas.addEventListener('mouseleave', hideTooltip);

        canvas.addEventListener('touchstart', (e) => {
            e.preventDefault();
            showTooltip(e.touches[0]);
        });
        canvas.addEventListener('touchmove', (e) => {
            e.preventDefault();
            showTooltip(e.touches[0]);
        });
        canvas.addEventListener('touchend', (e) => {
            e.preventDefault();
            hideTooltip();
        });

        canvas.style.cursor = 'crosshair';

        renderGraph(canvas, null);
    }

    function createTooltipLine(className, label, value = '') {
        const line = document.createElement('div');
        line.className = className;

        if (!value) {
            line.textContent = label;
            return line;
        }

        line.appendChild(document.createTextNode(label));
        const strong = document.createElement('strong');
        strong.textContent = value;
        line.appendChild(strong);
        return line;
    }

    async function loadShipDatabase() {
        if (state.shipDatabase) return;

        const searchInput = document.getElementById('ship-search-input');
        searchInput.placeholder = '데이터 로딩 중...';
        searchInput.disabled = true;

        try {
            const catalog = await fetchJSONWithCache('data/ship_info_lite.json');

            state.shipDatabase = catalog
                .filter(ship => ship.name && ship.rarity)
                .map(ship => ({
                    sid: `${ship.gid}1`, // default skin id
                    name: ship.name,
                    rarity: ship.rarity,
                    icon: ship.shipyard || `${DATA_FOR_TOY_BASE}/skin_icon/${ship.gid}1.webp`
                }));

            console.log(`Loaded ${state.shipDatabase.length} ships from database`);
            searchInput.placeholder = '함순이 이름 검색...';
            searchInput.disabled = false;
        } catch (error) {
            console.error('Failed to load ship database:', error);
            searchInput.placeholder = '로딩 실패';
            searchInput.disabled = false;
        }
    }

    function filterShipDropdown(query) {
        const dropdown = document.getElementById('ship-dropdown');

        if (!state.shipDatabase || !query.trim()) {
            dropdown.style.display = 'none';
            return;
        }

        const normalizedQuery = query.toLowerCase().trim();
        const filtered = state.shipDatabase
            .filter(ship => ship.name.toLowerCase().includes(normalizedQuery))
            .slice(0, 50);

        if (filtered.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'ship-option ship-option-empty';
            empty.setAttribute('role', 'status');
            empty.textContent = '검색 결과 없음';
            dropdown.replaceChildren(empty);
            dropdown.style.display = 'block';
            return;
        }

        const fragment = document.createDocumentFragment();
        for (const ship of filtered) {
            const option = document.createElement('button');
            option.type = 'button';
            option.className = 'ship-option';
            option.dataset.sid = ship.sid;

            const img = createImgElement(ship.icon || DEFAULT_SHIP_ICON, ship.name, {
                className: 'ship-option-icon',
                fallback: DEFAULT_SHIP_ICON,
            });

            const info = document.createElement('div');
            info.className = 'ship-option-info';

            const name = document.createElement('div');
            name.className = 'ship-option-name';
            name.textContent = ship.name;

            const id = document.createElement('div');
            id.className = 'ship-option-id';
            id.textContent = `ID: ${ship.sid}`;

            info.append(name, id);

            const rarity = document.createElement('span');
            rarity.className = `ship-option-rarity ${sanitizeClassToken(ship.rarity).toLowerCase()}`;
            rarity.textContent = ship.rarity;

            option.append(img, info, rarity);
            option.addEventListener('click', () => selectShipFromDropdown(ship));
            fragment.appendChild(option);
        }

        dropdown.replaceChildren(fragment);
        dropdown.style.display = 'block';
    }

    function selectShipFromDropdown(ship) {
        if (!ship) return;

        state.selectedShip = ship;
        const searchInput = document.getElementById('ship-search-input');
        searchInput.value = ship.name;
        document.getElementById('ship-dropdown').style.display = 'none';
        document.getElementById('add-ship-btn').disabled = false;
    }

    function addCustomShip() {
        if (!state.selectedShip) return;

        const pickupRate = parseFloat(document.getElementById('pickup-rate').value);
        if (isNaN(pickupRate) || pickupRate <= 0 || pickupRate > 100) {
            showToast('픽업 확률을 0 초과 100 이하의 값으로 입력해주세요.', 'error');
            return;
        }

        const ship = state.selectedShip;
        const poolId = state.currentPool;
        if (!state.customShips[poolId]) {
            state.customShips[poolId] = [];
        }

        const existsInOriginal = state.originalPoolData[poolId]?.[ship.sid];
        const existsInCustom = state.customShips[poolId].find(s => s.ship.sid === ship.sid);

        if (existsInOriginal || existsInCustom) {
            showToast('이 함순이는 이미 현재 풀에 존재합니다.', 'info');
            return;
        }

        state.customShips[poolId].push({
            ship: ship,
            pickupRate: pickupRate
        });

        recalculatePoolProbabilities();

        renderAddedShips();
        updateProbabilityChart();
        updateShipSelect();
        updateShipProbability();
        renderShipGrid();

        document.getElementById('ship-search-input').value = '';
        document.getElementById('add-ship-btn').disabled = true;
        state.selectedShip = null;
    }

    function recalculatePoolProbabilities() {
        const poolId = state.currentPool;

        state.poolData[poolId] = JSON.parse(JSON.stringify(state.originalPoolData[poolId] || {}));

        const customShips = state.customShips[poolId] || [];
        if (customShips.length === 0) return;

        const customByRarity = {};
        customShips.forEach(({ ship, pickupRate }) => {
            if (!customByRarity[ship.rarity]) {
                customByRarity[ship.rarity] = [];
            }
            customByRarity[ship.rarity].push({ ship, pickupRate });
        });

        Object.keys(customByRarity).forEach(rarity => {
            const rarityCustomShips = customByRarity[rarity];
            const totalPickupRate = rarityCustomShips.reduce((sum, s) => sum + s.pickupRate, 0);

            const baseRarityProb = getPoolProbability(poolId)[rarity];

            if (totalPickupRate >= baseRarityProb) {
                showToast(`${rarity} 등급의 픽업 확률 합계(${totalPickupRate}%)가 해당 등급 전체 확률(${baseRarityProb}%)을 초과합니다. 다른 함순이의 확률이 0이 됩니다.`, 'error', 5000);
            }

            rarityCustomShips.forEach(({ ship, pickupRate }) => {
                state.poolData[poolId][ship.sid] = {
                    name: ship.name,
                    rarity: ship.rarity,
                    icon: ship.icon,
                    isCustom: true,
                    pickupRate: pickupRate
                };
            });
        });
    }

    function renderAddedShips() {
        const container = document.getElementById('added-ships-list');
        const customShips = state.customShips[state.currentPool] || [];

        if (customShips.length === 0) {
            container.replaceChildren();
            return;
        }

        const fragment = document.createDocumentFragment();
        customShips.forEach((item, index) => {
            const tag = document.createElement('div');
            tag.className = 'added-ship-tag pickup';

            const img = createImgElement(item.ship.icon || DEFAULT_SHIP_ICON, item.ship.name, {
                className: 'added-ship-tag-icon',
                fallback: DEFAULT_SHIP_ICON,
            });

            const info = document.createElement('div');
            info.className = 'added-ship-tag-info';

            const name = document.createElement('div');
            name.className = 'added-ship-tag-name';
            name.textContent = item.ship.name;

            const rate = document.createElement('div');
            rate.className = 'added-ship-tag-rate';
            rate.textContent = `픽업: ${item.pickupRate}%`;

            info.append(name, rate);

            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'added-ship-tag-remove';
            remove.dataset.index = String(index);
            remove.setAttribute('aria-label', `${item.ship.name} 제거`);

            remove.appendChild(createMaterialIcon('close'));
            remove.addEventListener('click', () => removeCustomShip(index));

            tag.append(img, info, remove);
            fragment.appendChild(tag);
        });

        container.replaceChildren(fragment);
    }

    function removeCustomShip(index) {
        if (!state.customShips[state.currentPool]) return;
        state.customShips[state.currentPool].splice(index, 1);
        recalculatePoolProbabilities();
        renderAddedShips();
        updateProbabilityChart();
        updateShipSelect();
        updateShipProbability();
        renderShipGrid();
    }

    function resetPool() {
        if (!confirm('현재 풀을 초기 상태로 되돌리시겠습니까? 추가한 모든 픽업 함순이가 제거됩니다.')) {
            return;
        }

        state.customShips[state.currentPool] = [];
        state.poolData[state.currentPool] = JSON.parse(JSON.stringify(state.originalPoolData[state.currentPool] || {}));

        renderAddedShips();
        updateShipSelect();
        updateShipProbability();
        renderShipGrid();
        updateProbabilityChart();
    }

    let cardTimers = [];

    function performBuild(count) {
        const resultsContainer = document.getElementById('build-results');

        const placeholder = resultsContainer.querySelector('.placeholder');
        if (placeholder) {
            placeholder.remove();
        }

        resultsContainer.replaceChildren();

        const cost = getBuildCost(state.currentPool);
        const totalCubes = cost.cubes * count;
        const totalMoney = cost.money * count;

        // Stats count at once; only the cards are staggered, so a second click can drop them.
        cardTimers.forEach(clearTimeout);
        state.buildStats.cubes += totalCubes;
        state.buildStats.money += totalMoney;
        cardTimers = Array.from({ length: count }, (_, index) => {
            const ship = rollShip();
            state.buildStats.total++;
            state.buildStats[ship.rarity]++;
            return setTimeout(() => renderShipCard(ship, resultsContainer), index * 100);
        });
        renderBuildStats();
        saveStats();
    }

    function rollShip() {
        const probs = getEffectiveProbabilities(state.currentPool);
        const ships = state.poolData[state.currentPool];

        const rand = Math.random() * 100;
        let cumulative = 0;
        let selectedRarity = 'N';

        for (const rarity of RARITY_TIERS_DESC) {
            cumulative += probs[rarity];
            if (rand <= cumulative) {
                selectedRarity = rarity;
                break;
            }
        }

        const rarityShips = Object.entries(ships).filter(([id, ship]) => ship.rarity === selectedRarity);
        if (rarityShips.length === 0) {
            const fallback = Object.entries(ships)[0];
            return fallback ? { id: fallback[0], ...fallback[1] } : {
                id: 'unknown',
                name: '알 수 없음',
                rarity: 'N',
                icon: DEFAULT_SHIP_ICON
            };
        }

        const shares = rarityShares(rarityShips.map(([, ship]) => ship), probs[selectedRarity]);
        let roll = Math.random() * probs[selectedRarity];
        const hit = shares.findIndex(share => (roll -= share) <= 0);
        const [id, ship] = rarityShips.at(hit); // -1 (float drift) is the last ship
        return { id, ...ship };
    }

    function renderShipCard(ship, container) {
        const card = document.createElement('div');
        const isPickupOrCustom = ship.isPickup || ship.isCustom;
        card.className = `ship-card ${sanitizeClassToken(ship.rarity).toLowerCase()} ${isPickupOrCustom ? 'custom-ship' : ''}`;

        if ((ship.isPickup || ship.isCustom) && ship.pickupRate) {
            const pickupBadge = document.createElement('div');
            pickupBadge.className = 'pickup-badge badge badge--warning';
            pickupBadge.textContent = `픽업 ${ship.pickupRate}%`;
            card.appendChild(pickupBadge);
        }

        const img = createImgElement(ship.icon || DEFAULT_SHIP_ICON, ship.name, {
            className: 'ship-card-icon',
            fallback: DEFAULT_SHIP_ICON,
        });

        const name = document.createElement('div');
        name.className = 'ship-card-name';
        name.textContent = ship.name;

        const rarity = document.createElement('div');
        rarity.className = `ship-card-rarity ${sanitizeClassToken(ship.rarity).toLowerCase()}`;
        rarity.textContent = ship.rarity;

        card.append(img, name, rarity);

        container.appendChild(card);
    }

    function renderBuildStats() {
        document.getElementById('stat-total').textContent = state.buildStats.total;
        document.getElementById('stat-ur').textContent = state.buildStats.UR;
        document.getElementById('stat-ssr').textContent = state.buildStats.SSR;
        document.getElementById('stat-sr').textContent = state.buildStats.SR;
        document.getElementById('stat-r').textContent = state.buildStats.R;
        document.getElementById('stat-n').textContent = state.buildStats.N;
        document.getElementById('stat-cubes').textContent = state.buildStats.cubes.toLocaleString();
        document.getElementById('stat-money').textContent = state.buildStats.money.toLocaleString();
    }

    function resetStats() {
        if (!confirm('건조 통계를 초기화하시겠습니까?')) {
            return;
        }

        state.buildStats = {
            total: 0,
            UR: 0,
            SSR: 0,
            SR: 0,
            R: 0,
            N: 0,
            cubes: 0,
            money: 0
        };

        renderBuildStats();
        cardTimers.forEach(clearTimeout);

        const resultsContainer = document.getElementById('build-results');
        const placeholder = document.createElement('div');
        placeholder.className = 'placeholder';
        placeholder.textContent = '건조 버튼을 눌러 시작하세요';
        resultsContainer.replaceChildren(placeholder);

        saveStats();
    }

    function renderShipGrid() {
        const grid = document.getElementById('ship-grid');
        const ships = state.poolData[state.currentPool] || {};

        grid.replaceChildren();

        let filteredShips = Object.entries(ships);

        if (state.filters.rarity !== 'all') {
            filteredShips = filteredShips.filter(([id, ship]) => ship.rarity === state.filters.rarity);
        }

        if (state.filters.search) {
            filteredShips = filteredShips.filter(([id, ship]) =>
                ship.name.toLowerCase().includes(state.filters.search)
            );
        }

        filteredShips.sort((a, b) => {
            const rarityDiff = RARITY_ORDER[a[1].rarity] - RARITY_ORDER[b[1].rarity];
            if (rarityDiff !== 0) return rarityDiff;
            return a[1].name.localeCompare(b[1].name);
        });

        if (filteredShips.length === 0) {
            renderGridStatus(grid, '조건에 맞는 함순이가 없습니다.');
        } else {
            filteredShips.forEach(([id, ship]) => {
                renderShipCard({ id, ...ship }, grid);
            });
        }

        document.getElementById('ship-count').textContent = filteredShips.length;
    }

    function saveStats() {
        try {
            setStorageItem('buildSimulatorStats', JSON.stringify(state.buildStats));
        } catch (error) {
            console.error('Failed to save stats:', error);
        }
    }

    function loadSavedStats() {
        try {
            const saved = getStorageItem('buildSimulatorStats', null);
            if (saved) {
                const savedStats = JSON.parse(saved);

                state.buildStats = {
                    total: 0,
                    UR: 0,
                    SSR: 0,
                    SR: 0,
                    R: 0,
                    N: 0,
                    cubes: 0,
                    money: 0,
                    ...savedStats
                };

                renderBuildStats();
            }
        } catch (error) {
            console.error('Failed to load stats:', error);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
