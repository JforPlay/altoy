/**
 * sim.aircraft.main.js
 * Main entry point for the aircraft simulator page.
 * Initializes the engine and AircraftSimData, populates the equipment selector,
 * renders weapon cards, and fires aircraft groups when the fire button is clicked.
 * Part of the simulators module group; mirrors sim.weapon.main.js structure.
 */

import { debounce, getUrlParam, setUrlParams, resolveUrl, showElement, hideElement, createImgElement, setupFpsDisplay, DATA_FOR_TOY_BASE } from '../utils.js';
import { SimulationEngine } from './sim.engine.common.js';
import { AircraftSimData } from './sim.aircraft.data.js';
import { launchPlanes } from './sim.weapon.fire.js';
import {
    SIM_DEFAULT_SPEED,
    SIM_GAME_COORDS,
    SIM_TARGET_FPS,
    buildWeaponCard,
    makeClickableCard,
    populateChoicesOrSelect,
    registerDefaultBattleEntities,
    renderLevelToggle,
    renderPlaceholder,
    setPressed,
    setupEnemyToggle,
    setupPauseButton,
    setupSpeedControls
} from './sim.ui.js';

const EQUIP_ICON_BASE = `${DATA_FOR_TOY_BASE}/equips`;

const RARITY_COLORS = {
    2: 'var(--rarity-n)', 3: 'var(--rarity-r)', 4: 'var(--rarity-sr)',
    5: 'var(--rarity-ssr)', 6: 'var(--rarity-ur)',
};

document.addEventListener('DOMContentLoaded', async () => {
    // --- DOM Elements ---
    const simContainer = document.getElementById('simulation-container');
    const vanguard = document.getElementById('vanguard');
    const mainfleet = document.getElementById('mainfleet');
    const enemy = document.getElementById('enemy');
    const playerAreaDiv = document.getElementById('player-area');
    const fireButton = document.getElementById('fire-button');
    const enemyToggle = document.getElementById('enemy-toggle');
    const pauseButton = document.getElementById('pause-button');
    const aircraftSelect = document.getElementById('aircraft-select');
    const visualLog = document.getElementById('visual-log');
    const weaponCardsContainer = document.getElementById('weapon-cards-container');
    const aircraftInfoCard = document.getElementById('aircraft-info-card');
    const levelToggleContainer = document.getElementById('level-toggle-container');

    // --- State ---
    let currentLevelIndex = 0;
    let currentEquipId = null;
    let activeAircraft = [];
    let displayToken = 0;
    const typeFilterButtons = [];

    // --- Engine Initialization ---
    const simEngine = new SimulationEngine({
        container: simContainer,
        gameCoords: SIM_GAME_COORDS,
        targetFps: SIM_TARGET_FPS,
        gSpeed: SIM_DEFAULT_SPEED,
        visualLog: visualLog
    });

    const aircraftSimData = new AircraftSimData(simEngine);

    registerDefaultBattleEntities(simEngine, { vanguard, mainfleet, enemy });

    let choicesInstance;
    let allDeduped = [];

    // --- Initialize ---
    try {
        await aircraftSimData.loadData();
    } catch (error) {
        renderPlaceholder(weaponCardsContainer, '함재기 데이터를 불러올 수 없습니다. 잠시 후 다시 시도하세요.', 'error');
        fireButton.disabled = true;
        return;
    }
    simEngine.updateLayoutAndScale(playerAreaDiv);
    allDeduped = aircraftSimData.getDeduplicatedList();
    populateAircraftSelector();
    initTypeFilter();
    setupFpsDisplay(document.getElementById('fps-display'));
    setupSpeedControls(simEngine);
    setupPauseButton(simEngine, pauseButton);
    setupEnemyToggle(simEngine, enemyToggle, playerAreaDiv);

    const equipIdFromUrl = getUrlParam('equip');
    if (equipIdFromUrl) {
        if (choicesInstance) choicesInstance.setChoiceByValue(equipIdFromUrl);
        await updateAircraftDisplay(equipIdFromUrl);
    } else {
        const selectedId = choicesInstance?.getValue(true);
        if (selectedId && selectedId !== 'none') await updateAircraftDisplay(selectedId);
    }

    // --- Event Listeners ---
    window.addEventListener('resize', debounce(() => {
        simEngine.updateLayoutAndScale(playerAreaDiv);
    }, 150));

    if (aircraftSelect) {
        aircraftSelect.addEventListener('change', async (e) => {
            currentLevelIndex = 0;
            await updateAircraftDisplay(e.target.value);
        });
    }

    fireButton.addEventListener('click', async () => {
        activeAircraft.forEach(a => a.destroy());
        activeAircraft = [];
        simEngine.clearBullets();
        if (currentEquipId) await fireAircraft(currentEquipId);
        else simEngine.logToScreen('No aircraft selected.', 'error');
    });

    // ===== Aircraft Selector =====

    // --- Aircraft Selector (grouped by type with filter) ---
    function populateAircraftSelector(filterType = null) {
        if (!aircraftSelect) return;
        if (allDeduped.length === 0) allDeduped = aircraftSimData.getDeduplicatedList();

        const filtered = filterType
            ? allDeduped.filter(e => e.type_name === filterType)
            : allDeduped;

        // Group by type_name
        const groups = {};
        for (const equip of filtered) {
            const typeName = equip.type_name || '기타';
            if (!groups[typeName]) groups[typeName] = [];
            groups[typeName].push({ value: String(equip.id), label: equip.name });
        }

        const typeOrder = ['전투기', '뇌격기', '폭격기', '수상기', '대잠기'];
        const choiceGroups = typeOrder
            .filter(t => groups[t])
            .map(t => ({ label: t, choices: groups[t] }));

        for (const t of Object.keys(groups)) {
            if (!typeOrder.includes(t)) {
                choiceGroups.push({ label: t, choices: groups[t] });
            }
        }

        const firstEquip = filtered[0];
        choicesInstance = populateChoicesOrSelect(aircraftSelect, choiceGroups, {
            choicesConfig: {
                searchEnabled: true,
                itemSelectText: '선택',
                shouldSort: false,
                searchPlaceholderValue: '함재기 검색...',
                noResultsText: '검색 결과 없음',
                placeholder: false,
            },
            firstValue: firstEquip ? String(firstEquip.id) : null,
            destroyExisting: choicesInstance,
        });

        return firstEquip ? String(firstEquip.id) : null;
    }

    function initTypeFilter() {
        const container = document.getElementById('type-filter');
        if (!container) return;

        const typeOrder = ['전투기', '뇌격기', '폭격기', '수상기', '대잠기'];
        const availableTypes = new Set(allDeduped.map(e => e.type_name));

        const makeFilterBtn = (label, filterType, isInitial) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `type-filter-btn${isInitial ? ' active' : ''}`;
            btn.textContent = label;
            btn.setAttribute('aria-pressed', String(isInitial));
            btn.addEventListener('click', async () => {
                setActiveFilterBtn(btn);
                const selectedId = populateAircraftSelector(filterType);
                currentLevelIndex = 0;
                if (selectedId) await updateAircraftDisplay(selectedId);
            });
            container.appendChild(btn);
            typeFilterButtons.push(btn);
        };

        makeFilterBtn('전체', null, true);
        for (const type of typeOrder) {
            if (availableTypes.has(type)) makeFilterBtn(type, type, false);
        }
    }

    function setActiveFilterBtn(activeBtn) {
        for (const btn of typeFilterButtons) setPressed(btn, btn === activeBtn);
    }

    // ===== Display Update =====

    // --- Update Display ---
    async function updateAircraftDisplay(equipId) {
        if (!equipId || equipId === 'none') {
            renderPlaceholder(weaponCardsContainer, '함재기를 선택하여 무기 정보를 확인하세요.');
            hideElement(aircraftInfoCard);
            levelToggleContainer.replaceChildren();
            currentEquipId = null;
            return;
        }

        const token = ++displayToken;
        currentEquipId = equipId;
        setUrlParams({ equip: equipId }, { replace: true });

        // Find lite data for this equip
        const equipLite = aircraftSimData.equipList.find(e => String(e.id) === String(equipId));

        await aircraftSimData.ensureAircraftWeaponsLoaded(equipId, currentLevelIndex);
        if (token !== displayToken) return;

        updateAircraftInfoCard(equipId, equipLite);
        updateLevelToggle(equipId);
        await updateWeaponCards(equipId);
    }

    function updateAircraftInfoCard(equipId, equipLite) {
        const meta = document.getElementById('aircraft-meta');
        if (!equipLite) {
            hideElement(aircraftInfoCard);
            return;
        }

        const iconUrl = equipLite.icon ? `${EQUIP_ICON_BASE}/${equipLite.icon}.webp` : '';
        const rarityColor = RARITY_COLORS[equipLite.rarity] || 'var(--text-muted)';

        // Get aircraft template stats
        const weaponIds = aircraftSimData.getWeaponIdsForLevel(equipId, currentLevelIndex);
        const aircraftData = weaponIds.length > 0 ? aircraftSimData.getAircraftTemplate(weaponIds[0]) : null;

        const fragment = document.createDocumentFragment();
        const header = document.createElement('div');
        header.className = 'skill-header';
        header.id = 'equip-link';
        if (iconUrl) {
            header.appendChild(createImgElement(iconUrl, '', { className: 'skill-icon aircraft-equip-icon' }));
        }
        const headerText = document.createElement('div');
        const name = document.createElement('div');
        name.className = 'skill-name';
        name.textContent = equipLite.name;
        const sub = document.createElement('div');
        sub.className = 'sim-muted-text';
        sub.textContent = `${equipLite.type_name} · ${equipLite.nation_name || ''}`;
        headerText.append(name, sub);
        const rarity = document.createElement('span');
        rarity.className = 'badge ammo-badge aircraft-rarity-badge';
        rarity.style.background = rarityColor;
        rarity.textContent = equipLite.rarity_name;
        header.append(headerText, rarity);
        fragment.appendChild(header);

        if (aircraftData) {
            const stats = document.createElement('div');
            stats.className = 'weapon-stats aircraft-stats';
            const statRows = [
                ['항속', aircraftData.speed],
                ['회피', aircraftData.dodge],
                ['회피한계', aircraftData.dodge_limit],
                ['충돌 데미지', aircraftData.crash_DMG],
                ['탑재 무장', aircraftData.weapon_ID ? `${aircraftData.weapon_ID.length}개` : null],
            ];
            for (const [label, value] of statRows) {
                if (value == null) continue;
                const item = document.createElement('div');
                item.className = 'stat-item';
                const labelEl = document.createElement('span');
                labelEl.className = 'stat-label';
                labelEl.textContent = label;
                const valueEl = document.createElement('span');
                valueEl.className = 'stat-value';
                valueEl.textContent = value;
                item.append(labelEl, valueEl);
                stats.appendChild(item);
            }
            fragment.appendChild(stats);
        }

        const moreInfo = document.createElement('div');
        moreInfo.className = 'more-info';
        moreInfo.textContent = '클릭하여 장비 정보 보기 →';
        fragment.appendChild(moreInfo);

        meta.replaceChildren(fragment);
        showElement(aircraftInfoCard);

        makeClickableCard(aircraftInfoCard, {
            onActivate: () => { window.location.href = resolveUrl(`equip/equip-viewer?equip=${equipId}`); },
            ariaLabel: `${equipLite.name} 장비 정보 보기`,
        });
    }

    function updateLevelToggle(equipId) {
        const maxLevel = aircraftSimData.getMaxLevelIndex(equipId);
        if (maxLevel <= 0) {
            levelToggleContainer.replaceChildren();
            return;
        }

        // Clamp current level
        if (currentLevelIndex > maxLevel) currentLevelIndex = maxLevel;

        const levelLabel = `+${currentLevelIndex}`;
        const isMax = currentLevelIndex === maxLevel;
        renderLevelToggle(levelToggleContainer, levelLabel, isMax, async () => {
            currentLevelIndex = (currentLevelIndex + 1) % (maxLevel + 1);
            await updateAircraftDisplay(currentEquipId);
        });
    }

    async function updateWeaponCards(equipId) {
        const weaponIds = aircraftSimData.getWeaponIdsForLevel(equipId, currentLevelIndex);
        if (weaponIds.length === 0) {
            renderPlaceholder(weaponCardsContainer, '무기 데이터가 없습니다.');
            return;
        }

        const cards = [];
        let weaponIndex = 1;

        for (const wid of weaponIds) {
            const aircraftData = aircraftSimData.getAircraftTemplate(wid);
            if (!aircraftData?.weapon_ID) continue;

            for (const subWid of aircraftData.weapon_ID) {
                const weapon = aircraftSimData.getWeaponById(subWid);
                if (!weapon) continue;
                cards.push(buildWeaponCard(weapon, { weaponId: subWid }, weaponIndex++, true, {
                    bulletData: simEngine.allBulletData,
                    barrageData: simEngine.allBarrageData
                }));
            }
        }

        if (cards.length === 0) {
            renderPlaceholder(weaponCardsContainer, '무기 데이터를 불러올 수 없습니다.');
            return;
        }

        weaponCardsContainer.replaceChildren(...cards);
    }

    // ===== Firing Logic =====

    async function fireAircraft(equipId) {
        const weaponIds = aircraftSimData.getWeaponIdsForLevel(equipId, currentLevelIndex);
        if (weaponIds.length === 0) {
            simEngine.logToScreen('No weapon data for this aircraft.', 'error');
            return;
        }

        await aircraftSimData.ensureAircraftWeaponsLoaded(equipId, currentLevelIndex);

        const equipLite = aircraftSimData.equipList.find(e => String(e.id) === String(equipId));
        simEngine.logToScreen(`Launching: ${equipLite?.name || equipId} (+${currentLevelIndex})`);

        let armed = false;
        for (const wid of weaponIds) {
            const aircraftData = aircraftSimData.getAircraftTemplate(wid);
            if (!aircraftData?.weapon_ID) continue;

            armed = launchPlanes(simEngine, {
                aircraftData,
                launcher: aircraftSimData.getWeaponById(wid),
                from: () => simEngine.getEntityGamePos('mainfleet'),
                getWeapon: (id) => aircraftSimData.getWeaponById(id),
                onLaunch: (plane) => activeAircraft.push(plane),
            }) || armed;
        }
        if (!armed) simEngine.logToScreen('대공 무장만 있는 함재기라 수상 목표에는 발사하지 않습니다.');
    }
});
