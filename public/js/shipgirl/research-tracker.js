import { fetchJSONWithCache, createImg, IMG_FALLBACKS, createSearchIndex, ensureFuse, debounce, syncedStorage, RARITY_ORDER as rarityOrder, renderStatus } from '../utils.js';
import { ShipgirlTrackerUtils } from './shipgirl-tracker-utils.js';
import { parseInvestment, applyMaskChange } from './tracker-investment.js';
import { shopRoutes, otherRoutes, mapStages, stageLabel, archiveDropEntries } from './ship-acquisition.js';

const { parseProgress } = ShipgirlTrackerUtils;

document.addEventListener('DOMContentLoaded', () => {
    const SAVE_KEY = 'shipgirlTrackerProgress';
    const PINNED_KEY = 'researchTrackerPinned';

    ensureFuse();

    const FACTION_ABBR = {
        '로열 네이비': 'HMS',
        '사쿠라 엠파이어': 'IJN',
        '메탈 블러드': 'KMS',
        '이글 유니온': 'USS',
        '이스트 글림': 'ROC',
        '사르데냐': 'RN',
        '아이리스 리브레': 'FFNF',
        '비시아 성좌': 'MNF',
        '노스 유니온': 'SN',
    };

    const SOURCE_GROUPS = [
        {
            key: 'map',
            label: '해역 드랍',
            icon: 'sailing',
            test: ship => mapDropGids.has(ship.gid),
        },
        {
            key: 'archive',
            label: '작전문서 드랍',
            icon: 'menu_book',
            test: ship => archiveDropGids.has(ship.gid),
        },
        {
            key: 'build',
            label: '상시 건조',
            icon: 'construction',
            test: ship => buildPoolGids.has(ship.gid),
        },
        {
            key: 'shop',
            label: '상점 교환',
            icon: 'shopping_cart',
            test: ship => shopRoutes(ship).length > 0,
        },
        {
            key: 'other',
            label: '기타 획득',
            icon: 'storefront',
            test: ship => otherRoutes(ship).length > 0,
        },
    ];

    let shipData = null;
    let nationalityData = null;
    let shipTypeData = null;
    let fleetTechGoalData = null;
    let mapDropGids = new Set();
    let archiveDropGids = new Set();
    const buildPoolGids = new Set();
    const mapDropLabel = new Map();
    const archiveDropLabel = new Map();
    const shopDropLabel = new Map();

    const MAX_MAP_STAGES_IN_LABEL = 3;
    let progress = {};
    let pinned = new Set();
    let activeFaction = null;
    const activeRarities = new Set(['ur', 'ssr', 'sr', 'r', 'n']);
    const activeStatuses = new Set(['missing', 'owned']);

    const tabsContainer = document.getElementById('faction-tabs');
    const sidebarBody = document.getElementById('sidebar-content');
    const rightPane = document.getElementById('right-pane');

    // SAVE_KEY is shared with shipgirl-tracker.js; both pages must share the
    // same parse contract (parseProgress) so cross-tab writes round-trip cleanly.
    const progressStore = syncedStorage(SAVE_KEY, {
        parse: parseProgress,
        onRemoteChange: (next) => {
            progress = next;
            if (activeFaction) {
                applyProgress();
                updateSidebarOnChange();
                refreshGroupHeaders();
                applyFilters();
            }
        },
    });

    const investmentStore = syncedStorage('shipgirlInvestment', { parse: parseInvestment, version: 1 });

    const pinnedStore = syncedStorage(PINNED_KEY, {
        parse: (v) => new Set(Array.isArray(v) ? v : []),
        onRemoteChange: (next) => {
            pinned = next;
            if (activeFaction) renderFactionContent(activeFaction);
        },
    });

    function showLoadError() {
        renderStatus(sidebarBody, '데이터를 불러오는 데 실패했습니다.', 'error');
        renderStatus(rightPane, '데이터를 불러오는 데 실패했습니다.', 'error');
    }

    async function loadData() {
        try {
            let shipInfoLite, archiveDropIndex;
            [shipData, nationalityData, shipTypeData, fleetTechGoalData, shipInfoLite, archiveDropIndex] = await Promise.all([
                fetchJSONWithCache('data/ship_group_data.json'),
                fetchJSONWithCache('data/mapping/nationality_mapping.json'),
                fetchJSONWithCache('data/mapping/ship_type_mapping.json'),
                fetchJSONWithCache('data/shipgirl/fleet_tech_goal.json'),
                fetchJSONWithCache('data/ship_info_lite.json'),
                fetchJSONWithCache('data/shipgirl/archive_drop_index.json').catch(() => null),
            ]);

            for (const ship of shipInfoLite || []) {
                // Must run before the maps early-continue below: construction-only ships have empty maps.
                if (ship.gid != null && (ship.light || ship.heavy || ship.special)) {
                    buildPoolGids.add(String(ship.gid));
                }
                if (ship.gid == null) continue;
                const gidStr = String(ship.gid);
                if (Array.isArray(ship.acquire) && shipData[gidStr]) shipData[gidStr].acquire = ship.acquire;
                const stages = mapStages(ship.maps);
                if (stages.length > 0) {
                    mapDropGids.add(gidStr);
                    mapDropLabel.set(gidStr, stageLabel(stages, MAX_MAP_STAGES_IN_LABEL));
                }
            }

            const archiveEntries = archiveDropEntries(archiveDropIndex);
            if (archiveEntries) {
                for (const [gid, label] of Object.entries(archiveEntries)) {
                    archiveDropGids.add(gid);
                    archiveDropLabel.set(gid, label);
                }
            } else {
                console.error('archive_drop_index.json unavailable or unsupported; 아카이브 그룹을 건너뜁니다.');
            }

            for (const [gid, ship] of Object.entries(shipData)) {
                const label = shopRoutes(ship).join(', ');
                if (label) shopDropLabel.set(gid, label);
            }

            progress = progressStore.load();
            pinned = pinnedStore.load();
            init();
        } catch (error) {
            console.error('Failed to load data:', error);
            showLoadError();
        }
    }

    function isPermanentShip(ship) {
        return SOURCE_GROUPS.some(sg => sg.test(ship));
    }

    function hasTechPoints(ship) {
        return ((ship.pt_get || 0) + (ship.pt_level || 0) + (ship.pt_upgrage || 0)) > 0;
    }

    function getShipTechPoints(shipId) {
        const state = progress[shipId] || 0;
        const ship = shipData[shipId];
        if (!ship) return { earned: 0, total: 0 };
        const ptGet = ship.pt_get || 0;
        const ptLevel = ship.pt_level || 0;
        const ptUpgrade = ship.pt_upgrage || 0;
        const earned = ((state & 1) ? ptGet : 0) + ((state & 2) ? ptLevel : 0) + ((state & 4) ? ptUpgrade : 0);
        return { earned, total: ptGet + ptLevel + ptUpgrade };
    }

    function getShipIconByName(name) {
        for (const ship of Object.values(shipData)) {
            if (ship.name === name) return ship.icon || null;
        }
        return null;
    }

    function getRequiredFactions() {
        const factions = new Map();
        for (const [name, goal] of Object.entries(fleetTechGoalData)) {
            for (let i = 1; i <= 3; i++) {
                const factionName = goal[`unlock_${i}`];
                if (factionName) {
                    if (!factions.has(factionName)) factions.set(factionName, new Set());
                    factions.get(factionName).add(name);
                }
            }
        }
        return factions;
    }

    let nationalityNameToId = null;
    function getNationalityIdByName(name) {
        if (!nationalityNameToId) {
            nationalityNameToId = {};
            for (const [id, data] of Object.entries(nationalityData)) {
                nationalityNameToId[data.name] = parseInt(id, 10);
            }
        }
        return nationalityNameToId[name] ?? null;
    }

    function getPermanentShipsForNationality(natId) {
        const ships = [];
        for (const [gid, ship] of Object.entries(shipData)) {
            if (ship.nationality !== natId) continue;
            if (!hasTechPoints(ship)) continue;
            const withGid = { ...ship, gid };
            if (isPermanentShip(withGid)) ships.push(withGid);
        }
        return ships;
    }

    function getFactionTotalPoints(natId) {
        let earned = 0;
        let total = 0;
        for (const [gid, ship] of Object.entries(shipData)) {
            if (ship.nationality !== natId) continue;
            const pts = getShipTechPoints(gid);
            earned += pts.earned;
            total += pts.total;
        }
        return { earned, total };
    }

    /** "total" counts ALL ships (event/limited too), so owned can never exceed it. */
    function buildPositionCounts(natId) {
        const counts = {
            '전열': { owned: 0, total: 0 },
            '후열': { owned: 0, total: 0 },
            '잠수': { owned: 0, total: 0 },
        };
        for (const [gid, ship] of Object.entries(shipData)) {
            if (ship.nationality !== natId) continue;
            const typeInfo = shipTypeData[ship.type];
            const position = typeInfo?.position;
            if (!position || !(position in counts)) continue;
            counts[position].total += 1;
            if (progress[gid] & 1) counts[position].owned += 1;
        }
        return counts;
    }

    function buildNationSearchIndex(natId) {
        const entries = [];
        for (const [gid, ship] of Object.entries(shipData)) {
            if (ship.nationality !== natId) continue;
            if (!hasTechPoints(ship)) continue;
            const typeInfo = shipTypeData[ship.type];
            entries.push({
                gid,
                name: ship.name,
                rarity: ship.rarity,
                typeName: typeInfo?.type_name || '',
                position: typeInfo?.position || '',
                icon: ship.icon,
                isPermanent: isPermanentShip({ ...ship, gid }),
            });
        }

        const indexOptions = { keys: ['name', 'typeName'], threshold: 0.3 };
        let fuseIndex = createSearchIndex(entries, indexOptions);
        if (!fuseIndex) {
            ensureFuse().then(() => {
                fuseIndex = createSearchIndex(entries, indexOptions);
            });
        }

        return {
            search(query) {
                if (fuseIndex) return fuseIndex.search(query);
                const needle = String(query || '').toLowerCase();
                if (!needle) return [];
                return entries
                    .filter(e =>
                        (e.name && e.name.toLowerCase().includes(needle)) ||
                        (e.typeName && e.typeName.toLowerCase().includes(needle))
                    )
                    .map(item => ({ item }));
            },
        };
    }

    function renderQuickAdd(natId) {
        const wrap = document.createElement('div');
        wrap.className = 'rt-quickadd';
        wrap.innerHTML = `
            <div class="rt-section-title">보유 함순이 빠른 추가</div>
            <input type="search" class="rt-quickadd-input" placeholder="함순이 이름 검색…" autocomplete="off">
            <div class="rt-quickadd-results"></div>
            <p class="rt-quickadd-hint">이벤트·한정 함순이도 검색됩니다.<br>추가하면 오른쪽에 표시됩니다.</p>
        `;

        const input = wrap.querySelector('.rt-quickadd-input');
        const results = wrap.querySelector('.rt-quickadd-results');
        const index = buildNationSearchIndex(natId);

        const renderMatches = (query) => {
            results.innerHTML = '';
            if (!query || query.length < 1) return;
            const matches = index.search(query).slice(0, 8);
            if (matches.length === 0) {
                renderStatus(results, '일치하는 함순이가 없습니다.', 'empty', { compact: true });
                return;
            }
            for (const { item } of matches) {
                const row = document.createElement('div');
                row.className = 'rt-quickadd-match';
                const isPinned = pinned.has(item.gid);
                row.innerHTML = `
                    ${createImg(item.icon, item.name, { className: 'rt-quickadd-icon', fallback: IMG_FALLBACKS.CARD })}
                    <div class="rt-quickadd-info">
                        <span class="rt-quickadd-name">${item.name}</span>
                        <span class="rt-quickadd-meta">${item.position || ''} · ${item.rarity}</span>
                    </div>
                    ${isPinned
                        ? '<span class="rt-quickadd-pinned">목록에 있음</span>'
                        : `<button class="btn btn-primary btn-sm rt-quickadd-add" data-gid="${item.gid}">+ 추가</button>`}
                `;
                results.appendChild(row);
            }
        };

        input.addEventListener('input', debounce((e) => renderMatches(e.target.value.trim()), 150));
        results.addEventListener('click', (e) => {
            const btn = e.target.closest('.rt-quickadd-add');
            if (!btn) return;
            const gid = btn.dataset.gid;
            pinned.add(gid);
            savePinned();
            progress[gid] = (progress[gid] || 0) | 1;
            saveProgress();
            input.value = '';
            results.innerHTML = '';
            if (activeFaction) renderFactionContent(activeFaction);
        });

        return wrap;
    }

    function init() {
        const factions = getRequiredFactions();
        renderTabs(factions);
        const firstFaction = factions.keys().next().value;
        if (firstFaction) switchTab(firstFaction);
    }

    function renderTabs(factions) {
        tabsContainer.innerHTML = '';
        for (const [factionName] of factions) {
            const natId = getNationalityIdByName(factionName);
            const natInfo = natId !== null ? nationalityData[natId] : null;
            const abbr = FACTION_ABBR[factionName] || factionName;
            const tab = document.createElement('button');
            tab.className = 'rt-tab';
            tab.type = 'button';
            tab.dataset.faction = factionName;
            tab.title = factionName;
            tab.innerHTML = natInfo
                ? `<img src="${natInfo.image}" alt="" class="rt-tab-icon"><span class="rt-tab-abbr">${abbr}</span>`
                : `<span class="rt-tab-abbr">${abbr}</span>`;
            tab.addEventListener('click', () => switchTab(factionName));
            tabsContainer.appendChild(tab);
        }
    }

    function switchTab(factionName) {
        activeFaction = factionName;
        tabsContainer.querySelectorAll('.rt-tab').forEach(t => {
            const isActive = t.dataset.faction === factionName;
            t.classList.toggle('active', isActive);
            t.setAttribute('aria-pressed', String(isActive));
        });
        renderFactionContent(factionName);
    }

    function renderFactionContent(factionName) {
        sidebarBody.innerHTML = '';
        rightPane.innerHTML = '';
        const natId = getNationalityIdByName(factionName);
        if (natId === null) {
            renderStatus(rightPane, '진영 정보를 찾을 수 없습니다.', 'error');
            return;
        }

        const sidebarFragment = document.createDocumentFragment();
        sidebarFragment.appendChild(renderFactionSummary(factionName, natId));
        sidebarFragment.appendChild(renderResearchShips(factionName));
        sidebarFragment.appendChild(renderQuickAdd(natId));
        sidebarBody.appendChild(sidebarFragment);

        const rightFragment = document.createDocumentFragment();
        rightFragment.appendChild(renderFilterBar());
        rightFragment.appendChild(renderSourceGroups(natId));
        rightPane.appendChild(rightFragment);

        applyProgress();
        applyFilters();
    }

    function renderFilterBar() {
        const bar = document.createElement('div');
        bar.className = 'rt-filters';

        const rarities = ['ur', 'ssr', 'sr', 'r', 'n'];
        const rarityBtns = rarities.map(r => {
            const active = activeRarities.has(r) ? ' active' : '';
            const pressed = activeRarities.has(r) ? 'true' : 'false';
            return `<button type="button" class="rt-rarity-btn${active}" data-rarity="${r}" aria-pressed="${pressed}">${r.toUpperCase()}</button>`;
        }).join('');

        const statuses = [
            { key: 'missing', label: '미획득' },
            { key: 'owned', label: '획득' },
        ];
        const statusBtns = statuses.map(s => {
            const active = activeStatuses.has(s.key) ? ' active' : '';
            const pressed = activeStatuses.has(s.key) ? 'true' : 'false';
            return `<button type="button" class="rt-status-btn${active}" data-status="${s.key}" aria-pressed="${pressed}">${s.label}</button>`;
        }).join('');

        bar.innerHTML = `
            <div class="rt-filter-group">${rarityBtns}</div>
            <div class="rt-filter-sep"></div>
            <div class="rt-filter-group">${statusBtns}</div>
            <span class="rt-filter-hint">체크해제로 필터</span>
        `;

        bar.addEventListener('click', (e) => {
            const rarityBtn = e.target.closest('.rt-rarity-btn');
            const statusBtn = e.target.closest('.rt-status-btn');
            if (rarityBtn) {
                const rarity = rarityBtn.dataset.rarity;
                rarityBtn.classList.toggle('active');
                if (activeRarities.has(rarity)) activeRarities.delete(rarity);
                else activeRarities.add(rarity);
                rarityBtn.setAttribute('aria-pressed', String(activeRarities.has(rarity)));
                applyFilters();
            }
            if (statusBtn) {
                const status = statusBtn.dataset.status;
                statusBtn.classList.toggle('active');
                if (activeStatuses.has(status)) activeStatuses.delete(status);
                else activeStatuses.add(status);
                statusBtn.setAttribute('aria-pressed', String(activeStatuses.has(status)));
                applyFilters();
            }
        });

        return bar;
    }

    function renderFactionSummary(factionName, natId) {
        const { earned, total } = getFactionTotalPoints(natId);
        const natInfo = nationalityData[natId];

        const researchShips = [];
        for (const [name, goal] of Object.entries(fleetTechGoalData)) {
            for (let i = 1; i <= 3; i++) {
                if (goal[`unlock_${i}`] === factionName && goal[`unlock_${i}_req_type`] === '점수') {
                    researchShips.push({
                        name,
                        required: parseInt(goal[`unlock_${i}_req_type_value`], 10),
                        rarity: goal.rarity_type
                    });
                }
            }
        }
        researchShips.sort((a, b) => a.required - b.required);

        const nextGoal = researchShips.find(r => r.required > earned);
        const maxGoal = researchShips.length > 0 ? researchShips[researchShips.length - 1].required : total;
        const barMax = nextGoal ? nextGoal.required : maxGoal;
        const percentage = barMax > 0 ? Math.min(100, (earned / barMax) * 100) : 0;

        const section = document.createElement('div');
        section.className = 'rt-summary';
        section.innerHTML = `
            <div class="rt-summary-header">
                ${natInfo ? `<img src="${natInfo.image}" alt="${factionName}" class="rt-summary-icon">` : ''}
                <div class="rt-summary-info">
                    <h2>${factionName}</h2>
                    <span class="rt-summary-points">${earned} / ${barMax} pts${nextGoal ? ` (다음: ${nextGoal.name})` : ' (최대)'}</span>
                </div>
            </div>
            <div class="rt-progress-bar">
                <div class="rt-progress-fill" style="width: ${percentage}%"></div>
                ${researchShips.map(r => {
                    const pos = barMax > 0 ? Math.min(100, (r.required / barMax) * 100) : 0;
                    const unlocked = earned >= r.required;
                    return `<div class="rt-progress-marker ${unlocked ? 'unlocked' : ''}" style="left: ${pos}%" title="${r.name} (${r.required}pts)"></div>`;
                }).join('')}
            </div>
        `;

        return section;
    }

    function renderResearchShips(factionName) {
        const section = document.createElement('div');
        section.className = 'rt-research-panel';

        const ships = [];
        for (const [name, goal] of Object.entries(fleetTechGoalData)) {
            let matchesFaction = false;
            for (let i = 1; i <= 3; i++) {
                if (goal[`unlock_${i}`] === factionName) {
                    matchesFaction = true;
                    break;
                }
            }
            if (!matchesFaction) continue;

            const requirements = [];
            for (let i = 1; i <= 3; i++) {
                if (goal[`unlock_${i}`]) {
                    requirements.push({
                        faction: goal[`unlock_${i}`],
                        type: goal[`unlock_${i}_req_type`],
                        value: goal[`unlock_${i}_req_type_value`],
                    });
                }
            }
            ships.push({ name, goal, requirements });
        }

        if (ships.length === 0) {
            renderStatus(section, '이 진영에 해당하는 개발함이 없습니다.', 'empty', { compact: true });
            return section;
        }

        const title = document.createElement('h3');
        title.className = 'rt-section-title';
        title.textContent = '개발함';
        section.appendChild(title);

        const list = document.createElement('div');
        list.className = 'rt-research-list';

        for (const { name, goal, requirements } of ships) {
            const row = document.createElement('div');
            const rarityClass = goal.rarity_type === 'DR' ? 'dr' : 'pr';
            row.className = `rt-research-row ${rarityClass}`;

            const iconUrl = getShipIconByName(name);

            const chipHtml = requirements.map(req => {
                const chip = evaluateRequirement(req);
                return `<span class="rt-req-chip${chip.met ? ' met' : ''}">${chip.label}</span>`;
            }).join('');

            const allMet = requirements.every(req => evaluateRequirement(req).met);

            row.innerHTML = `
                ${iconUrl ? createImg(iconUrl, name, { className: 'rt-research-icon', fallback: IMG_FALLBACKS.CARD }) : '<div class="rt-research-icon placeholder"></div>'}
                <div class="rt-research-body">
                    <div class="rt-research-name">${name}${goal.project ? ` <span class="rt-research-project">${goal.project}기</span>` : ''}</div>
                    <div class="rt-research-reqs">${chipHtml}</div>
                </div>
                <div class="rt-research-status">${allMet ? '<span class="material-symbols-outlined">check_circle</span>' : ''}</div>
            `;
            list.appendChild(row);
        }
        section.appendChild(list);
        return section;
    }

    function evaluateRequirement(req) {
        const reqNatId = getNationalityIdByName(req.faction);
        const abbr = FACTION_ABBR[req.faction] || req.faction;
        const target = parseInt(req.value, 10) || 0;

        if (req.type === '점수') {
            const current = reqNatId !== null ? getFactionTotalPoints(reqNatId).earned : 0;
            return { met: current >= target, label: `${abbr} 점수 ${current}/${target}` };
        }

        if (req.type === '전열' || req.type === '후열' || req.type === '잠수') {
            const current = reqNatId !== null ? (buildPositionCounts(reqNatId)[req.type]?.owned ?? 0) : 0;
            return { met: current >= target, label: `${abbr} ${req.type} ${current}/${target}` };
        }

        return { met: false, label: `${abbr} ${req.type} ${req.value}` };
    }

    function renderSourceGroups(natId) {
        const section = document.createElement('div');
        section.className = 'rt-source-groups';

        const ships = getPermanentShipsForNationality(natId);

        const grouped = {};
        for (const sg of SOURCE_GROUPS) grouped[sg.key] = [];
        // A ship joins every group whose test passes, so group counts and points overlap by design; faction
        // totals sum the roster, not the groups.
        for (const ship of ships) {
            for (const sg of SOURCE_GROUPS) {
                if (sg.test(ship)) grouped[sg.key].push(ship);
            }
        }

        for (const key of Object.keys(grouped)) {
            grouped[key].sort((a, b) => {
                const ra = rarityOrder[a.rarity] ?? 5;
                const rb = rarityOrder[b.rarity] ?? 5;
                if (ra !== rb) return ra - rb;
                return a.name.localeCompare(b.name);
            });
        }

        const manual = renderManualGroup(natId);
        if (manual) section.appendChild(manual);

        for (const sg of SOURCE_GROUPS) {
            const groupShips = grouped[sg.key];
            if (groupShips.length === 0) continue;
            section.appendChild(createShipGroup(sg, groupShips));
        }

        if (!section.querySelector('.rt-group')) {
            renderStatus(section, '표시할 상시 획득 함순이가 없습니다.', 'empty', { compact: true });
            return section;
        }

        const filterEmptyHost = document.createElement('div');
        const filterEmpty = renderStatus(filterEmptyHost, '현재 필터와 일치하는 함순이가 없습니다.', 'empty', { compact: true });
        filterEmpty.classList.add('rt-filter-empty');
        filterEmpty.hidden = true;
        section.appendChild(filterEmpty);

        return section;
    }

    function createShipGroup(sg, groupShips) {
        let earned = 0;
        let max = 0;
        for (const s of groupShips) {
            const pts = getShipTechPoints(s.gid);
            earned += pts.earned;
            max += pts.total;
        }
        const pct = max > 0 ? Math.min(100, (earned / max) * 100) : 0;

        const group = document.createElement('div');
        group.className = 'rt-group';
        group.dataset.groupKey = sg.key;

        const header = document.createElement('button');
        header.className = 'rt-group-header';
        header.type = 'button';
        header.setAttribute('aria-expanded', 'true');
        header.innerHTML = `
            <span class="material-symbols-outlined rt-group-icon">${sg.icon}</span>
            <span class="rt-group-label">${sg.label}</span>
            <span class="rt-group-count">${groupShips.length}척</span>
            <span class="rt-group-minibar"><span class="rt-group-minibar-fill" style="width:${pct}%"></span></span>
            <span class="rt-group-pts"><b>${earned}</b> / ${max}pts</span>
            <span class="material-symbols-outlined rt-group-chevron">expand_less</span>
        `;

        const body = document.createElement('div');
        body.className = 'rt-group-body';
        const grid = document.createElement('div');
        grid.className = 'rt-ship-grid card-grid';
        for (const ship of groupShips) {
            grid.appendChild(createShipRow(ship, sg.key));
        }
        body.appendChild(grid);

        header.addEventListener('click', () => {
            const isOpen = group.classList.toggle('open');
            header.setAttribute('aria-expanded', String(isOpen));
            header.querySelector('.rt-group-chevron').textContent = isOpen ? 'expand_less' : 'expand_more';
        });

        group.classList.add('open');
        group.appendChild(header);
        group.appendChild(body);
        return group;
    }

    function renderManualGroup(natId) {
        const ships = [];
        for (const gid of pinned) {
            const ship = shipData[gid];
            if (!ship) continue;
            if (ship.nationality !== natId) continue;
            if (!hasTechPoints(ship)) continue;
            ships.push({ ...ship, gid });
        }
        if (ships.length === 0) return null;

        ships.sort((a, b) => {
            const ra = rarityOrder[a.rarity] ?? 5;
            const rb = rarityOrder[b.rarity] ?? 5;
            if (ra !== rb) return ra - rb;
            return a.name.localeCompare(b.name);
        });

        const sg = { key: 'manual', label: '내 목록 (수동 추가)', icon: 'bookmark' };
        const group = createShipGroup(sg, ships);
        group.classList.add('rt-group-manual');

        group.querySelectorAll('.rt-ship-row').forEach(row => {
            const gid = row.dataset.shipId;
            const removeBtn = document.createElement('button');
            removeBtn.type = 'button';
            removeBtn.className = 'rt-row-remove';
            removeBtn.title = '내 목록에서 제거';
            removeBtn.setAttribute('aria-label', '내 목록에서 제거');
            removeBtn.textContent = '✕';
            removeBtn.dataset.gid = gid;
            removeBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                pinned.delete(gid);
                savePinned();
                if (activeFaction) renderFactionContent(activeFaction);
            });
            row.appendChild(removeBtn);
        });

        return group;
    }

    function getRowLocation(ship, groupKey) {
        const byKind = {
            map: () => (mapDropGids.has(ship.gid) ? { kind: 'map', label: mapDropLabel.get(ship.gid) || '' } : null),
            archive: () => (archiveDropGids.has(ship.gid) ? { kind: 'archive', label: archiveDropLabel.get(ship.gid) || '' } : null),
            shop: () => (shopDropLabel.has(ship.gid) ? { kind: 'shop', label: shopDropLabel.get(ship.gid) } : null),
        };
        const candidates = byKind[groupKey]
            ? [byKind[groupKey], byKind.map, byKind.archive, byKind.shop]
            : [byKind.map, byKind.archive, byKind.shop];
        for (const candidate of candidates) {
            const hit = candidate();
            if (hit && hit.label) return hit;
        }
        return { kind: '', label: '' };
    }

    function createShipRow(ship, groupKey) {
        const row = document.createElement('div');
        row.className = `rt-ship-row rarity-border-${ship.rarity.toLowerCase()}`;
        row.dataset.shipId = ship.gid;
        row.dataset.rarity = ship.rarity.toLowerCase();

        const ptGet = ship.pt_get || 0;
        const ptLevel = ship.pt_level || 0;
        const ptUpgrade = ship.pt_upgrage || 0;
        const ptTotal = ptGet + ptLevel + ptUpgrade;

        const typeInfo = shipTypeData[ship.type];
        const typeIcon = typeInfo ? typeInfo.icon : '';
        const typeName = typeInfo ? typeInfo.type_name : '';

        const earnedNow = getShipTechPoints(ship.gid).earned;

        const { kind: dropLabelKind, label: dropLabel } = getRowLocation(ship, groupKey);

        const LOCATION_ICONS = { map: 'sailing', archive: 'menu_book', shop: 'shopping_cart' };
        const dropLabelHtml = dropLabel
            ? `<div class="rt-row-location rt-row-location-${dropLabelKind}" title="${dropLabel}">
                   <span class="material-symbols-outlined rt-row-location-icon">${LOCATION_ICONS[dropLabelKind]}</span>
                   <span class="rt-row-location-text">${dropLabel}</span>
               </div>`
            : '';

        row.innerHTML = `
            ${createImg(ship.icon, ship.name, { className: 'rt-row-icon', fallback: IMG_FALLBACKS.CARD })}
            <div class="rt-row-main">
                <div class="rt-row-header">
                    <span class="rt-row-name" title="${ship.name}">${ship.name}</span>
                    ${typeIcon ? `<img src="${typeIcon}" alt="${typeName}" class="rt-row-type" title="${typeName}">` : ''}
                    <span class="rt-row-rarity rarity-${ship.rarity.toLowerCase()}">${ship.rarity}</span>
                </div>
                ${dropLabelHtml}
            </div>
            <div class="rt-row-toggles">
                <label class="rt-toggle rt-toggle-get" title="입수 +${ptGet}">
                    <input type="checkbox" data-type="get" data-pts="${ptGet}">
                    <span>입수</span>
                </label>
                <label class="rt-toggle rt-toggle-level" title="Lv.120 +${ptLevel}">
                    <input type="checkbox" data-type="level" data-pts="${ptLevel}">
                    <span>120</span>
                </label>
                <label class="rt-toggle rt-toggle-upgrade" title="풀돌 +${ptUpgrade}">
                    <input type="checkbox" data-type="upgrade" data-pts="${ptUpgrade}">
                    <span>풀돌</span>
                </label>
            </div>
            <span class="rt-row-pts" title="현재 점수 / 최대 점수">
                <b class="rt-row-pts-current">${earnedNow}</b><span class="rt-row-pts-sep">/</span><span class="rt-row-pts-total">${ptTotal}</span>
            </span>
        `;

        return row;
    }

    function updateRowPts(row) {
        const shipId = row.dataset.shipId;
        const { earned } = getShipTechPoints(shipId);
        const el = row.querySelector('.rt-row-pts-current');
        if (el) el.textContent = String(earned);
    }

    function applyProgress() {
        rightPane.querySelectorAll('.rt-ship-row').forEach(row => {
            const shipId = row.dataset.shipId;
            const state = progress[shipId] || 0;
            const getBox = row.querySelector('[data-type="get"]');
            const levelBox = row.querySelector('[data-type="level"]');
            const upgradeBox = row.querySelector('[data-type="upgrade"]');
            if (getBox) getBox.checked = (state & 1) > 0;
            if (levelBox) levelBox.checked = (state & 2) > 0;
            if (upgradeBox) upgradeBox.checked = (state & 4) > 0;
            row.classList.toggle('completed', (state & 7) === 7);
            updateRowPts(row);
        });
    }

    /** Un-checking 입수 or 120 takes back the breaks that imply it, as 육성트래커 does. */
    function clearBreaks(shipId, mask, changedType) {
        const all = investmentStore.load();
        const cap = all[shipId]?.cap || 0;
        const next = applyMaskChange(mask, cap, changedType, false).cap;
        if (next === cap) return;
        all[shipId].cap = next;
        investmentStore.save(parseInvestment(all));
    }

    function saveProgress() {
        // From memory, never from the DOM, which holds only the current faction's ships.
        progressStore.save(progress);
    }

    function updateSidebarOnChange() {
        if (!activeFaction) return;
        const natId = getNationalityIdByName(activeFaction);
        if (natId === null) return;

        const oldSummary = sidebarBody.querySelector('.rt-summary');
        if (oldSummary) {
            oldSummary.replaceWith(renderFactionSummary(activeFaction, natId));
        }

        const oldResearch = sidebarBody.querySelector('.rt-research-panel');
        if (oldResearch) {
            oldResearch.replaceWith(renderResearchShips(activeFaction));
        }
    }

    function savePinned() {
        pinnedStore.save([...pinned]);
    }

    function applyFilters() {
        rightPane.querySelectorAll('.rt-ship-row').forEach(row => {
            const rarity = row.dataset.rarity;
            const isOwned = !!(progress[row.dataset.shipId] & 1);
            const status = isOwned ? 'owned' : 'missing';
            const show = activeRarities.has(rarity) && activeStatuses.has(status);
            row.classList.toggle('filter-hidden', !show);
        });
        let totalVisible = 0;
        rightPane.querySelectorAll('.rt-group').forEach(group => {
            const visible = group.querySelectorAll('.rt-ship-row:not(.filter-hidden)').length;
            totalVisible += visible;
            group.hidden = visible === 0;
            const countEl = group.querySelector('.rt-group-count');
            if (countEl) countEl.textContent = `${visible}척`;
        });
        const filterEmpty = rightPane.querySelector('.rt-filter-empty');
        if (filterEmpty) filterEmpty.hidden = totalVisible > 0;
    }

    function refreshGroupHeaders(groups) {
        (groups || rightPane.querySelectorAll('.rt-group')).forEach(group => {
            let earned = 0;
            let max = 0;
            group.querySelectorAll('.rt-ship-row').forEach(row => {
                const pts = getShipTechPoints(row.dataset.shipId);
                earned += pts.earned;
                max += pts.total;
            });
            const pct = max > 0 ? Math.min(100, (earned / max) * 100) : 0;
            const ptsEl = group.querySelector('.rt-group-pts');
            if (ptsEl) ptsEl.innerHTML = `<b>${earned}</b> / ${max}pts`;
            const fill = group.querySelector('.rt-group-minibar-fill');
            if (fill) fill.style.width = `${pct}%`;
        });
    }

    rightPane.addEventListener('change', (e) => {
        if (!e.target.matches('.rt-row-toggles input[type="checkbox"]')) return;
        const checkbox = e.target;
        const row = checkbox.closest('.rt-ship-row');
        if (!row) return;

        const getBox = row.querySelector('[data-type="get"]');
        const levelBox = row.querySelector('[data-type="level"]');
        const upgradeBox = row.querySelector('[data-type="upgrade"]');

        if (checkbox.checked) {
            if (checkbox.dataset.type === 'level' || checkbox.dataset.type === 'upgrade') {
                if (getBox) getBox.checked = true;
            }
        } else {
            if (checkbox.dataset.type === 'get') {
                if (levelBox) levelBox.checked = false;
                if (upgradeBox) upgradeBox.checked = false;
            }
        }

        const shipId = row.dataset.shipId;
        const state = ((getBox?.checked ? 1 : 0) | (levelBox?.checked ? 2 : 0) | (upgradeBox?.checked ? 4 : 0));
        if (state > 0) {
            progress[shipId] = state;
        } else {
            delete progress[shipId];
        }
        if (!checkbox.checked) clearBreaks(shipId, state, checkbox.dataset.type);

        row.classList.toggle('completed', state === 7);
        updateRowPts(row);

        const affectedGroups = new Set();
        const changedGroup = row.closest('.rt-group');
        if (changedGroup) affectedGroups.add(changedGroup);

        rightPane.querySelectorAll(`.rt-ship-row[data-ship-id="${shipId}"]`).forEach(other => {
            if (other === row) return;
            const g = other.querySelector('[data-type="get"]');
            const l = other.querySelector('[data-type="level"]');
            const u = other.querySelector('[data-type="upgrade"]');
            if (g) g.checked = !!(state & 1);
            if (l) l.checked = !!(state & 2);
            if (u) u.checked = !!(state & 4);
            other.classList.toggle('completed', state === 7);
            updateRowPts(other);
            const otherGroup = other.closest('.rt-group');
            if (otherGroup) affectedGroups.add(otherGroup);
        });

        saveProgress();

        updateSidebarOnChange();

        refreshGroupHeaders(affectedGroups);
        applyFilters();
    });

    loadData();
});
