import { createImg, getUrlParam, IMG_FALLBACKS, showToast, resolveUrl, getStorageItem, setStorageItem, setupModal, debounce, escapeHtml, loadPageData, renderStatus, renderInBatches, shipgirlInfoUrl } from '../utils.js';
import {
    setup as setupData,
    loadData, loadFullData, loadMappings
} from './shipgirl-info.data.js';
import {
    setup as setupDetail,
    showDetailView
} from './shipgirl-info.detail.js';
import {
    setup as setupMaps,
    setupMapsModalListeners, setupMapBrowserListeners
} from './shipgirl-info.maps.js';
import { setup as setupSkillSearch } from './shipgirl-info.skill-search.js';
import { setup as setupTimer, restoreTimerFromHistory, hideTimer } from './shipgirl-info.timer.js';

const state = {
    shipgirlData: [],
    fullShipData: null,
    fullShipDataPromise: null,
    filteredData: [],
    currentShip: null,
    currentLevel: 100,
    currentLimitBreak: '',
    currentFavorability: 'love',
    currentEnhancement: 'complete',
    currentRetrofit: true,
    currentRetrofitRear: false,
    nationalityData: {},
    attrTypeData: {},
    shipTypeData: {},
    skillIconData: {},
    skillToIconId: {},
    skillDataTemplate: {},
    skillTags: {},
    viewMode: 'grid',

    currentConstructionType: 'all',

    currentRetrofitFilter: 'all',
    retrofitGidSet: null,

    flagFilters: new Set(),

    elements: {},

    showMainView: null,
    navigateToDetail: null
};

const mainView = document.getElementById('mainView');
const detailView = document.getElementById('detailView');
const shipgirls = document.getElementById('shipgirls');
const searchInput = document.getElementById('searchInput');
const rarityFilter = document.getElementById('rarityFilter');
const backButton = document.getElementById('backButton');
const loading = document.getElementById('loading');

state.elements = { mainView, detailView, shipgirls, searchInput, rarityFilter, backButton, loading };

let resyncStickyRail = null;
let renderedData = null;
let mainScrollY = 0;

setupData(state);
setupDetail(state);
setupMaps(state);
setupSkillSearch(state);
setupTimer(state);

async function init() {
    if ('scrollRestoration' in history) {
        history.scrollRestoration = 'manual';
    }

    const loaded = await loadPageData(
        async () => { await Promise.all([loadData(), loadMappings()]); return true; },
        shipgirls,
        { contextLabel: 'Shipgirl info' },
    );
    if (!loaded) return;

    populateFilterOptions();
    setViewMode(getStorageItem('shipgirl-view-mode', 'grid'));

    handleRoute();
    setupEventListeners();
    setupStickyFilterRail();
    window.addEventListener('popstate', handleRoute);
}

function setViewMode(mode) {
    const list = mode === 'list';
    state.viewMode = list ? 'list' : 'grid';
    shipgirls.classList.toggle('list-view', list);
    for (const [id, on] of [['gridViewBtn', !list], ['listViewBtn', list]]) {
        const btn = document.getElementById(id);
        btn?.classList.toggle('is-active', on);
        btn?.setAttribute('aria-selected', String(on));
    }
}

function setupStickyFilterRail() {
    const rail = document.getElementById('filterRail');
    if (!rail) return;
    const navbar = document.querySelector('.navbar');

    const applyTop = () => {
        const h = navbar ? navbar.offsetHeight : 0;
        rail.style.setProperty('--rail-top', `${h}px`);
        return h;
    };
    let navH = applyTop();

    let ticking = false;
    const sync = () => {
        ticking = false;
        if (!rail.offsetParent) return;
        rail.classList.toggle('stuck', rail.getBoundingClientRect().top <= navH + 1);
    };
    resyncStickyRail = sync;

    window.addEventListener('scroll', () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(sync);
    }, { passive: true });
    window.addEventListener('resize', () => { navH = applyTop(); sync(); }, { passive: true });
    sync();
}

function setupEventListeners() {
    searchInput.addEventListener('input', debounce(filterShipgirls, 120));
    rarityFilter.addEventListener('change', filterShipgirls);
    document.getElementById('shipTypeFilter').addEventListener('change', filterShipgirls);
    document.getElementById('nationalityFilter').addEventListener('change', filterShipgirls);

    const constructionFilter = document.getElementById('constructionFilter');
    if (constructionFilter) {
        constructionFilter.addEventListener('change', (e) => {
            state.currentConstructionType = e.target.value;
            filterShipgirls();
        });
    }

    const retrofitFilter = document.getElementById('retrofitFilter');
    if (retrofitFilter) {
        retrofitFilter.addEventListener('click', async () => {
            const next = retrofitFilter.getAttribute('aria-pressed') !== 'true';
            retrofitFilter.setAttribute('aria-pressed', String(next));
            state.currentRetrofitFilter = next ? 'yes' : 'all';
            if (next && !state.retrofitGidSet) {
                retrofitFilter.disabled = true;
                retrofitFilter.setAttribute('aria-busy', 'true');
                try {
                    await loadFullData();
                } catch (error) {
                    state.currentRetrofitFilter = 'all';
                    retrofitFilter.setAttribute('aria-pressed', 'false');
                    showToast('개조 정보를 불러오지 못했습니다. 다시 시도해 주세요.', 'error');
                } finally {
                    retrofitFilter.disabled = false;
                    retrofitFilter.removeAttribute('aria-busy');
                }
            }
            filterShipgirls();
        });
    }

    document.querySelectorAll('#filterRail [data-flag]').forEach(btn => {
        btn.addEventListener('click', () => {
            const next = btn.getAttribute('aria-pressed') !== 'true';
            btn.setAttribute('aria-pressed', String(next));
            if (next) state.flagFilters.add(btn.dataset.flag);
            else state.flagFilters.delete(btn.dataset.flag);
            filterShipgirls();
        });
    });

    shipgirls.addEventListener('click', (e) => {
        const card = e.target.closest('.shipgirl-card');
        if (!card || !shipgirls.contains(card)) return;
        if (e.target.closest('a') && (e.ctrlKey || e.metaKey || e.shiftKey)) return; // a new tab: the link's own job
        e.preventDefault();
        const shipName = card.dataset.shipName;
        if (shipName) navigateToDetail(shipName, card.dataset.gid);
    });

    const goToList = () => {
        history.pushState(null, '', resolveUrl('shipgirl/shipgirl-info/'));
        handleRoute();
    };
    // A detail opened in a new tab has nothing to go back to.
    backButton.addEventListener('click', () => { if (history.length > 1) history.back(); else goToList(); });
    document.getElementById('homeButton')?.addEventListener('click', goToList);

    setupModal('skillSearchModal', {
        closeButtonSelector: '#closeSkillSearchModal',
        closeOnEscape: true,
        closeOnBackdrop: true,
        restoreFocus: true
    });

    const prevShipBtn = document.getElementById('prevShipBtn');
    const nextShipBtn = document.getElementById('nextShipBtn');
    if (prevShipBtn) prevShipBtn.addEventListener('click', () => navigatePrevNext(-1));
    if (nextShipBtn) nextShipBtn.addEventListener('click', () => navigatePrevNext(1));

    document.addEventListener('keydown', (e) => {
        if (detailView.style.display === 'none') return;
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return; // Alt+← is the browser's Back
        if (document.querySelector('.shipgirl-modal.active, .c-modal.active')) return;
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
        if (e.key === 'ArrowLeft') { e.preventDefault(); navigatePrevNext(-1); }
        if (e.key === 'ArrowRight') { e.preventDefault(); navigatePrevNext(1); }
    });

    let touchStartX = 0;
    let touchStartY = 0;
    let swiping = false;
    detailView.addEventListener('touchstart', (e) => {
        swiping = e.touches.length === 1 && !ownsSidewaysDrag(e.target);
        touchStartX = e.changedTouches[0].clientX;
        touchStartY = e.changedTouches[0].clientY;
    }, { passive: true });
    detailView.addEventListener('touchend', (e) => {
        if (!swiping) return;
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;
        if (Math.abs(dx) > 80 && Math.abs(dx) > Math.abs(dy) * 1.5) {
            dx > 0 ? navigatePrevNext(-1) : navigatePrevNext(1);
        }
    }, { passive: true });

    for (const [id, mode] of [['gridViewBtn', 'grid'], ['listViewBtn', 'list']]) {
        document.getElementById(id)?.addEventListener('click', () => {
            setViewMode(mode);
            setStorageItem('shipgirl-view-mode', mode);
            renderShipgirls();
        });
    }
}

/** A drag on the level slider, or inside something that scrolls sideways, is not a page swipe. */
function ownsSidewaysDrag(target) {
    for (let el = target; el && el !== detailView; el = el.parentElement) {
        if (el.matches('input, select')) return true;
        if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
    }
    return false;
}

function populateFilterOptions() {
    const shipTypeFilter = document.getElementById('shipTypeFilter');
    const uniqueShipTypes = [...new Set(state.shipgirlData.map(ship => String(ship.type)))].sort((a, b) => parseInt(a) - parseInt(b));

    shipTypeFilter.innerHTML = '<option value="">모든 함종</option>' +
        uniqueShipTypes.map(type => {
            const shipType = state.shipTypeData[type];
            return `<option value="${type}">${shipType ? shipType.type_name : `함종 ${type}`}</option>`;
        }).join('');

    const nationalityFilter = document.getElementById('nationalityFilter');
    const uniqueNationalities = [...new Set(state.shipgirlData.map(ship => String(ship.nationality)))].sort((a, b) => parseInt(a) - parseInt(b));

    nationalityFilter.innerHTML = '<option value="">모든 진영</option>' +
        uniqueNationalities.map(nationality => {
            const nationalityInfo = state.nationalityData[nationality];
            return `<option value="${nationality}">${nationalityInfo ? nationalityInfo.name : `진영 ${nationality}`}</option>`;
        }).join('');
}

function filterShipgirls() {
    const searchTerm = searchInput.value.trim().toLowerCase();
    const selectedRarity = rarityFilter.value;
    const selectedShipType = document.getElementById('shipTypeFilter').value;
    const selectedNationality = document.getElementById('nationalityFilter').value;

    state.filteredData = state.shipgirlData.filter(ship => {
        const matchesSearch = !searchTerm || (ship.name && ship.name.toLowerCase().includes(searchTerm));
        const matchesRarity = !selectedRarity || ship.rarity === selectedRarity;
        const matchesShipType = !selectedShipType || String(ship.type) === selectedShipType;
        const matchesNationality = !selectedNationality || String(ship.nationality) === selectedNationality;

        const matchesConstruction = state.currentConstructionType === 'all' || ship[state.currentConstructionType] === true;

        let matchesRetrofit = true;
        if (state.currentRetrofitFilter !== 'all' && state.retrofitGidSet) {
            const has = state.retrofitGidSet.has(ship.gid);
            matchesRetrofit = state.currentRetrofitFilter === 'yes' ? has : !has;
        }

        const matchesFlags = [...state.flagFilters].every(flag => ship[flag] === true);

        return matchesSearch && matchesRarity && matchesShipType && matchesNationality && matchesConstruction && matchesRetrofit && matchesFlags;
    });

    renderShipgirls();
    updateFilterStats();
}

function renderShipgirls() {
    renderedData = state.filteredData;
    if (state.filteredData.length === 0) {
        renderStatus(shipgirls, '함순이를 찾을 수 없습니다.', 'empty');
        return;
    }

    renderInBatches(shipgirls, state.filteredData, ship => shipgirls.insertAdjacentHTML('beforeend', createShipgirlCard(ship)));
}

function cardLink(ship) {
    return `<a class="card-open" href="${escapeHtml(shipgirlInfoUrl(ship.name, ship.gid))}">${escapeHtml(ship.name || '이름 없음')}</a>`;
}

function createShipgirlCard(ship) {
    if (state.viewMode === 'list') {
        return createListCard(ship);
    } else {
        return createGridCard(ship);
    }
}

function createGridCard(ship) {
    const nationalityInfo = state.nationalityData[String(ship.nationality)] || {
        name: ship.nationality,
        code: ship.nationality,
        image: ''
    };
    const shipTypeInfo = state.shipTypeData[String(ship.type)] || {
        type_name: `함종 ${ship.type}`,
        icon: ''
    };
    const hasValidIcon = shipTypeInfo.icon && shipTypeInfo.icon !== 'undefined';
    const rarityClass = String(ship.rarity || '').toLowerCase();

    let badges = '';
    if (ship.limited) badges += '<span class="badge gbadge limited">★ 한정</span>';
    if (ship.light) badges += '<span class="badge gbadge">소형</span>';
    if (ship.heavy) badges += '<span class="badge gbadge">중형</span>';
    if (ship.special) badges += '<span class="badge gbadge">특형</span>';

    // No 건조 timer in grid mode on purpose: it is on the detail page, and a card is capped at 3 text rows.
    const typeName = escapeHtml(shipTypeInfo.type_name);
    const natName = escapeHtml(nationalityInfo.name);
    const typeCell = hasValidIcon
        ? `<img src="${shipTypeInfo.icon}" alt="${typeName}">${typeName}`
        : typeName;
    let rows = `<div class="drow">${typeCell}<span class="sep">·</span>${natName}</div>`;
    const compactMaps = getCompactMapDisplay(ship.maps);
    if (compactMaps) {
        rows += `<div class="drow"><i class="fas fa-map-marker-alt"></i>드랍 ${escapeHtml(compactMaps)}</div>`;
    }

    return `
        <div class="shipgirl-card ${rarityClass}" data-ship-name="${escapeHtml(ship.name)}" data-gid="${Number(ship.gid)}">
            ${createImg(ship.shipyard || '', ship.name || '알 수 없음', { className: 'art', fallback: IMG_FALLBACKS.CARD })}
            <div class="scrim"></div>
            ${badges ? `<div class="badges">${badges}</div>` : ''}
            <span class="rchip">${escapeHtml(ship.rarity || '')}</span>
            <div class="meta">
                <div class="gname">${cardLink(ship)}</div>
                <div class="detail">${rows}</div>
            </div>
        </div>
    `;
}

function createListCard(ship) {
    const nationalityInfo = state.nationalityData[String(ship.nationality)] || {
        name: ship.nationality,
        code: ship.nationality,
        image: ''
    };
    const shipTypeInfo = state.shipTypeData[String(ship.type)] || {
        type_name: `함종 ${ship.type}`,
        icon: ''
    };
    const hasValidIcon = shipTypeInfo.icon && shipTypeInfo.icon !== 'undefined';
    const rarityClass = String(ship.rarity || '').toLowerCase();
    const typeName = escapeHtml(shipTypeInfo.type_name);
    const natName = escapeHtml(nationalityInfo.name);
    const typeCell = hasValidIcon
        ? `<img src="${shipTypeInfo.icon}" alt="${typeName}">${typeName}`
        : typeName;

    let badges = '';
    if (ship.limited) badges += '<span class="badge lbadge limited">★ 한정</span>';
    if (ship.light) badges += '<span class="badge lbadge">소형</span>';
    if (ship.heavy) badges += '<span class="badge lbadge">중형</span>';
    if (ship.special) badges += '<span class="badge lbadge">특형</span>';

    let info = '';
    if (ship.timer) {
        info += `<span class="linfo"><i class="fas fa-hammer"></i>건조 ${escapeHtml(formatTimer(ship.timer))}</span>`;
    }
    const compactMaps = getCompactMapDisplay(ship.maps);
    if (compactMaps) {
        info += `<span class="linfo"><i class="fas fa-map-marker-alt"></i>드랍 ${escapeHtml(compactMaps)}</span>`;
    }

    return `
        <div class="shipgirl-card ${rarityClass}" data-ship-name="${escapeHtml(ship.name)}" data-gid="${Number(ship.gid)}">
            <div class="lthumb">${createImg(ship.shipyard || '', ship.name || '알 수 없음', { fallback: IMG_FALLBACKS.CARD })}</div>
            <div class="lname-block">
                <div class="lname">${cardLink(ship)}</div>
                <div class="lmeta">${typeCell}<span class="sep">·</span>${natName}</div>
            </div>
            <div class="lspacer"></div>
            <div class="lright">
                ${info}
                ${badges}
                <span class="lrchip">${escapeHtml(ship.rarity || '')}</span>
            </div>
        </div>
    `;
}

function getCompactMapDisplay(maps) {
    if (!maps || maps.length === 0) return '';

    const mapAreas = [];
    maps.forEach((areaData, areaIndex) => {
        if (areaData && areaData.length > 0) {
            const areaNumber = areaIndex + 1;
            mapAreas.push(`${areaNumber}지`);
        }
    });

    if (mapAreas.length === 0) return '';

    const displayAreas = mapAreas.slice(0, 3);
    const remaining = mapAreas.length - 3;

    let display = displayAreas.join(', ');
    if (remaining > 0) {
        display += ` 외 ${remaining}개`;
    }

    return display;
}

function formatTimer(timer) {
    if (!timer || timer === '건조시간 없음') return timer;
    const parts = timer.split(':');
    const hours = parseInt(parts[0]);
    const minutes = parseInt(parts[1]);
    const seconds = parts[2] ? parseInt(parts[2]) : 0;

    if (hours === 0 && seconds === 0) {
        return `${minutes}분`;
    } else if (hours === 0) {
        return `${minutes}분 ${seconds}초`;
    } else if (seconds === 0) {
        return `${hours}시간 ${minutes}분`;
    }
    return `${hours}시간 ${minutes}분 ${seconds}초`;
}

function updateFilterStats() {
    const totalCount = state.shipgirlData.length;
    const filteredCount = state.filteredData.length;

    document.querySelectorAll('[data-stat="total"]').forEach(el => { el.textContent = totalCount; });
    document.querySelectorAll('[data-stat="filtered"]').forEach(el => { el.textContent = filteredCount; });
}

function navigateToDetail(shipName, gid) {
    history.pushState({ shipName, gid }, '', shipgirlInfoUrl(shipName, gid));
    handleRoute();
}

function handleRoute() {
    const shipName = getUrlParam('ship');
    const gid = getUrlParam('gid');

    if (shipName || gid) {
        if (mainView.style.display !== 'none') mainScrollY = window.scrollY;
        hideTimer();
        showDetailView(shipName, gid);
        window.scrollTo(0, 0);
    } else {
        showMainView();
        restoreTimerFromHistory();
    }
}

function showMainView() {
    mainView.style.display = 'block';
    detailView.style.display = 'none';

    if (document.getElementById('shipTypeFilter').options.length === 1) {
        populateFilterOptions();
    }

    if (renderedData !== state.filteredData) renderShipgirls();
    updateFilterStats();

    window.scrollTo(0, mainScrollY);

    resyncStickyRail?.();
}

function navigatePrevNext(direction) {
    const currentName = state.currentShip?.name;
    if (!currentName) return;

    const index = state.filteredData.findIndex(s => s.name === currentName);
    if (index === -1) return;

    const newIndex = index + direction;
    if (newIndex < 0 || newIndex >= state.filteredData.length) return;

    const target = state.filteredData[newIndex];
    navigateToDetail(target.name, target.gid);
}

function updateNavButtons() {
    const prevBtn = document.getElementById('prevShipBtn');
    const nextBtn = document.getElementById('nextShipBtn');
    const counter = document.getElementById('detailNavCounter');
    if (!prevBtn || !nextBtn) return;

    const index = state.filteredData.findIndex(s => s.name === state.currentShip?.name);

    if (index === -1) {
        prevBtn.disabled = true;
        nextBtn.disabled = true;
        if (counter) counter.textContent = '';
        return;
    }

    prevBtn.disabled = index === 0;
    nextBtn.disabled = index === state.filteredData.length - 1;
    if (counter) counter.textContent = `${index + 1} / ${state.filteredData.length}`;
}

state.showMainView = showMainView;
state.navigateToDetail = navigateToDetail;
state.updateNavButtons = updateNavButtons;

init().then(() => {
    setupMapsModalListeners();
    setupMapBrowserListeners();
});
