import { showToast, openModal, closeModal, setupModal, IMG_FALLBACKS, RARITY_ORDER, renderStatus, createImg, debounce, escapeHtml, shipgirlInfoUrl } from '../utils.js';

'use strict';

let state;

export function setup(stateRef) {
    state = stateRef;
}

let mapBrowserData = null;
let mapBrowserFilters = createDefaultMapBrowserFilters();

function createDefaultMapBrowserFilters() {
    return {
        area: 'all',
        map: 'all',
        type: 'all',
        rarity: 'all',
        shipType: 'all',
        nationality: 'all',
        search: ''
    };
}

function resetMapBrowserFilters() {
    mapBrowserFilters = createDefaultMapBrowserFilters();
    syncMapBrowserControls();
}

function syncMapBrowserControls() {
    const areaFilter = document.getElementById('mapBrowserAreaFilter');
    const mapFilter = document.getElementById('mapBrowserMapFilter');
    const typeFilter = document.getElementById('mapBrowserTypeFilter');
    const rarityFilter = document.getElementById('mapBrowserRarityFilter');
    const shipTypeFilter = document.getElementById('mapBrowserShipTypeFilter');
    const nationalityFilter = document.getElementById('mapBrowserNationalityFilter');
    const searchInput = document.getElementById('mapBrowserSearchInput');

    if (areaFilter) areaFilter.value = mapBrowserFilters.area;
    updateMapFilter();
    if (mapFilter) mapFilter.value = mapBrowserFilters.map;
    if (typeFilter) typeFilter.value = mapBrowserFilters.type;
    if (rarityFilter) rarityFilter.value = mapBrowserFilters.rarity;
    if (shipTypeFilter) shipTypeFilter.value = mapBrowserFilters.shipType;
    if (nationalityFilter) nationalityFilter.value = mapBrowserFilters.nationality;
    if (searchInput) searchInput.value = mapBrowserFilters.search;
}

export function showMapsModal(shipName) {
    const ship = state.shipgirlData.find(s => s.name === shipName);
    if (!ship?.maps?.length) {
        showToast('드랍 지역 정보가 없습니다.', 'warning');
        return;
    }

    const modalTitle = document.getElementById('mapsModalTitle');

    modalTitle.textContent = `${ship.name} - 드랍 지역`;

    renderMaps(ship.maps);

    openModal('mapsModal');
}

function renderMaps(mapsData, searchTerm = '') {
    const mapsContent = document.getElementById('mapsContent');

    const mapsByArea = [];
    mapsData.forEach((areaData, areaIndex) => {
        if (areaData && areaData.length > 0) {
            const areaNumber = areaIndex + 1;
            const areaName = `${areaNumber}지`;

            if (searchTerm) {
                const searchLower = searchTerm.toLowerCase();
                const areaMatches = areaName.includes(searchLower) ||
                                   String(areaNumber).includes(searchLower) ||
                                   areaData.some(map => `${areaNumber}-${map.map}`.includes(searchLower));

                if (!areaMatches) return;
            }

            mapsByArea.push({
                area: areaNumber,
                areaName: areaName,
                maps: areaData
            });
        }
    });

    if (mapsByArea.length === 0) {
        renderStatus(mapsContent, searchTerm ? '검색 결과가 없습니다.' : '드랍 가능한 지역이 없습니다.', 'empty');
        return;
    }

    mapsContent.innerHTML = mapsByArea.map(({ area, areaName, maps }) => `
        <div class="map-area-group">
            <div class="map-area-header">
                <span class="map-area-number">${areaName}</span>
            </div>
            <div class="map-list card-grid">
                ${maps.map(mapData => `
                    <div class="map-item ${getMapTypeClass(mapData.type)}">
                        <span class="map-name">${area}-${mapData.map}</span>
                        <span class="badge map-type-badge">${getMapTypeName(mapData.type)}</span>
                    </div>
                `).join('')}
            </div>
        </div>
    `).join('');
}

export function getMapTypeClass(type) {
    switch(type) {
        case 0: return 'map-type-normal';
        case 1: return 'map-type-boss';
        default: return 'map-type-unknown';
    }
}

export function getMapTypeName(type) {
    switch(type) {
        case 0: return '일반';
        case 1: return '보스';
        default: return '알 수 없음';
    }
}

export function setupMapsModalListeners() {
    const searchInput = document.getElementById('mapsSearchInput');
    const clearSearchBtn = document.getElementById('clearMapsSearch');

    setupModal('mapsModal', {
        closeButtonSelector: '#closeMapsModal',
        closeOnBackdrop: true,
        closeOnEscape: true,
        restoreFocus: true,
        onClose: () => {
            if (searchInput) searchInput.value = '';
            if (clearSearchBtn) clearSearchBtn.style.display = 'none';
        }
    });

    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            const searchTerm = e.target.value;
            clearSearchBtn.style.display = searchTerm ? 'block' : 'none';

            const modalTitle = document.getElementById('mapsModalTitle').textContent;
            const shipName = modalTitle.replace(' - 드랍 지역', '');
            const ship = state.shipgirlData.find(s => s.name === shipName);

            if (ship && ship.maps) {
                renderMaps(ship.maps, searchTerm);
            }
        });
    }

    if (clearSearchBtn) {
        clearSearchBtn.addEventListener('click', () => {
            searchInput.value = '';
            clearSearchBtn.style.display = 'none';

            const modalTitle = document.getElementById('mapsModalTitle').textContent;
            const shipName = modalTitle.replace(' - 드랍 지역', '');
            const ship = state.shipgirlData.find(s => s.name === shipName);

            if (ship && ship.maps) {
                renderMaps(ship.maps);
            }
        });
    }
}

function openMapBrowserModal() {
    if (!mapBrowserData) {
        mapBrowserData = buildMapBrowserData();
    }

    populateMapBrowserFilters();
    syncMapBrowserControls();

    renderMapBrowserContent();

    openModal('mapBrowserModal');
}

function buildMapBrowserData() {
    const mapData = {};

    state.shipgirlData.forEach(ship => {
        if (!ship.maps) return;

        ship.maps.forEach((areaData, areaIndex) => {
            if (!areaData || areaData.length === 0) return;

            const areaNumber = areaIndex + 1;
            const areaKey = `area_${areaNumber}`;

            if (!mapData[areaKey]) {
                mapData[areaKey] = {
                    area: areaNumber,
                    areaName: `${areaNumber}지`,
                    maps: {}
                };
            }

            areaData.forEach(mapInfo => {
                const mapKey = `map_${mapInfo.map}`;
                const mapId = `${areaNumber}-${mapInfo.map}`;

                if (!mapData[areaKey].maps[mapKey]) {
                    mapData[areaKey].maps[mapKey] = {
                        mapNumber: mapInfo.map,
                        mapId: mapId,
                        mapName: mapId,
                        // 일반/보스 is per ship, not per map: one stage can drop some ships on normal clears and
                        // others only on the boss.
                        ships: []
                    };
                }

                mapData[areaKey].maps[mapKey].ships.push({
                    ...ship,
                    dropType: mapInfo.type
                });
            });
        });
    });

    return mapData;
}

function populateMapBrowserFilters() {
    if (!mapBrowserData) return;

    const areaFilter = document.getElementById('mapBrowserAreaFilter');
    const shipTypeFilter = document.getElementById('mapBrowserShipTypeFilter');
    const nationalityFilter = document.getElementById('mapBrowserNationalityFilter');

    const areas = Object.values(mapBrowserData).sort((a, b) => a.area - b.area);
    areaFilter.innerHTML = '<option value="all">모든 지역</option>' +
        areas.map(area => `<option value="${area.area}">${area.areaName}</option>`).join('');

    const uniqueShipTypes = [...new Set(state.shipgirlData.map(ship => String(ship.type)))].sort((a, b) => parseInt(a) - parseInt(b));
    shipTypeFilter.innerHTML = '<option value="all">모든 함종</option>' +
        uniqueShipTypes.map(type => {
            const shipType = state.shipTypeData[type];
            return `<option value="${type}">${shipType ? shipType.type_name : `함종 ${type}`}</option>`;
        }).join('');

    const uniqueNationalities = [...new Set(state.shipgirlData.map(ship => String(ship.nationality)))].sort((a, b) => parseInt(a) - parseInt(b));
    nationalityFilter.innerHTML = '<option value="all">모든 진영</option>' +
        uniqueNationalities.map(nationality => {
            const nationalityInfo = state.nationalityData[nationality];
            return `<option value="${nationality}">${nationalityInfo ? nationalityInfo.name : `진영 ${nationality}`}</option>`;
        }).join('');
}

function updateMapFilter() {
    if (!mapBrowserData) return;

    const areaFilter = document.getElementById('mapBrowserAreaFilter');
    const mapFilter = document.getElementById('mapBrowserMapFilter');
    const selectedArea = areaFilter.value;

    if (selectedArea === 'all') {
        mapFilter.innerHTML = '<option value="all">모든 맵</option>';
        mapFilter.disabled = true;
    } else {
        const areaKey = `area_${selectedArea}`;
        const areaMaps = mapBrowserData[areaKey]?.maps || {};
        const maps = Object.values(areaMaps).sort((a, b) => a.mapNumber - b.mapNumber);

        mapFilter.innerHTML = '<option value="all">모든 맵</option>' +
            maps.map(map => `<option value="${map.mapNumber}">${selectedArea}-${map.mapNumber}</option>`).join('');
        mapFilter.disabled = false;
    }

    mapBrowserFilters.map = 'all';
}

function applyMapBrowserFilters() {
    renderMapBrowserContent();
}

function renderMapBrowserContent() {
    if (!mapBrowserData) return;

    const content = document.getElementById('mapBrowserContent');
    const { area, map, type, rarity, shipType, nationality, search } = mapBrowserFilters;

    const filteredData = [];

    Object.values(mapBrowserData).forEach(areaData => {
        if (area !== 'all' && String(areaData.area) !== area) return;

        Object.values(areaData.maps).forEach(mapData => {
            if (map !== 'all' && String(mapData.mapNumber) !== map) return;

            const filteredShips = mapData.ships.filter(ship => {
                if (type !== 'all' && String(ship.dropType) !== type) return false;
                if (rarity !== 'all' && ship.rarity !== rarity) return false;
                if (shipType !== 'all' && String(ship.type) !== shipType) return false;
                if (nationality !== 'all' && String(ship.nationality) !== nationality) return false;
                if (search && !ship.name.toLowerCase().includes(search.toLowerCase())) return false;
                return true;
            });

            if (filteredShips.length > 0) {
                const dropTypes = [...new Set(filteredShips.map(ship => ship.dropType))].sort((a, b) => a - b);
                filteredData.push({
                    area: areaData.area,
                    areaName: areaData.areaName,
                    mapNumber: mapData.mapNumber,
                    mapId: mapData.mapId,
                    mapName: mapData.mapName,
                    dropTypes,
                    ships: filteredShips
                });
            }
        });
    });

    if (filteredData.length === 0) {
        renderStatus(content, '해당 조건에 맞는 함순이가 없습니다.', 'empty');
        return;
    }

    filteredData.sort((a, b) => {
        if (a.area !== b.area) return a.area - b.area;
        return a.mapNumber - b.mapNumber;
    });

    filteredData.forEach(data => {
        data.ships.sort((a, b) => (RARITY_ORDER[a.rarity] ?? 5) - (RARITY_ORDER[b.rarity] ?? 5));
    });

    content.innerHTML = filteredData.map(data => `
        <div class="map-browser-section">
            <div class="map-browser-header">
                <span class="map-browser-map-name">${data.mapName}</span>
                ${data.dropTypes.map(t => `<span class="badge map-type-badge ${getMapTypeClass(t)}">${getMapTypeName(t)}</span>`).join('')}
                <span class="map-browser-count">${data.ships.length}명</span>
            </div>
            <div class="map-browser-ships card-grid">
                ${data.ships.map(ship => createMapBrowserShipCard(ship)).join('')}
            </div>
        </div>
    `).join('');
}

function onShipCardClick(e) {
    const card = e.target.closest('.map-browser-ship-card');
    if (!card || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    closeMapBrowserModal();
    state.navigateToDetail(card.dataset.shipName, card.dataset.gid);
}

function createMapBrowserShipCard(ship) {
    const nationalityInfo = state.nationalityData[String(ship.nationality)] || {
        name: ship.nationality,
        code: ship.nationality
    };
    return `
        <div class="map-browser-ship-card" data-ship-name="${escapeHtml(ship.name)}" data-gid="${Number(ship.gid)}">
            ${createImg(ship.shipyard || '', '', { className: 'map-browser-ship-image', fallback: IMG_FALLBACKS.DEFAULT })}
            <div class="map-browser-ship-info">
                <div class="map-browser-ship-name"><a class="card-open" href="${escapeHtml(shipgirlInfoUrl(ship.name, ship.gid))}">${escapeHtml(ship.name)}</a></div>
                <div class="map-browser-ship-meta">
                    <span class="nationality-code" title="${escapeHtml(nationalityInfo.name)}">${escapeHtml(nationalityInfo.code || nationalityInfo.name)}</span>
                    <span class="rarity-badge rarity-${ship.rarity}">${ship.rarity}</span>
                </div>
            </div>
        </div>
    `;
}

function closeMapBrowserModal() {
    closeModal('mapBrowserModal', {
        onClose: resetMapBrowserFilters
    });
}

export function setupMapBrowserListeners() {
    const openBtn = document.getElementById('mapBrowserBtn');

    if (openBtn) {
        openBtn.addEventListener('click', openMapBrowserModal);
    }

    document.getElementById('mapBrowserContent').addEventListener('click', onShipCardClick);

    setupModal('mapBrowserModal', {
        closeButtonSelector: '#closeMapBrowserModal',
        closeOnBackdrop: true,
        closeOnEscape: true,
        restoreFocus: true,
        onClose: resetMapBrowserFilters
    });

    const areaFilter = document.getElementById('mapBrowserAreaFilter');
    const mapFilter = document.getElementById('mapBrowserMapFilter');
    const typeFilter = document.getElementById('mapBrowserTypeFilter');
    const rarityFilter = document.getElementById('mapBrowserRarityFilter');
    const shipTypeFilter = document.getElementById('mapBrowserShipTypeFilter');
    const nationalityFilter = document.getElementById('mapBrowserNationalityFilter');
    const searchInput = document.getElementById('mapBrowserSearchInput');

    if (areaFilter) {
        areaFilter.addEventListener('change', (e) => {
            mapBrowserFilters.area = e.target.value;
            updateMapFilter();
            applyMapBrowserFilters();
        });
    }

    if (mapFilter) {
        mapFilter.addEventListener('change', (e) => {
            mapBrowserFilters.map = e.target.value;
            applyMapBrowserFilters();
        });
    }

    if (typeFilter) {
        typeFilter.addEventListener('change', (e) => {
            mapBrowserFilters.type = e.target.value;
            applyMapBrowserFilters();
        });
    }

    if (rarityFilter) {
        rarityFilter.addEventListener('change', (e) => {
            mapBrowserFilters.rarity = e.target.value;
            applyMapBrowserFilters();
        });
    }

    if (shipTypeFilter) {
        shipTypeFilter.addEventListener('change', (e) => {
            mapBrowserFilters.shipType = e.target.value;
            applyMapBrowserFilters();
        });
    }

    if (nationalityFilter) {
        nationalityFilter.addEventListener('change', (e) => {
            mapBrowserFilters.nationality = e.target.value;
            applyMapBrowserFilters();
        });
    }

    if (searchInput) {
        searchInput.addEventListener('input', debounce(() => {
            mapBrowserFilters.search = searchInput.value.trim();
            applyMapBrowserFilters();
        }, 120));
    }
}
