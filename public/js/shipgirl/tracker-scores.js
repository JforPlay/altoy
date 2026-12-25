/**
 * tracker-scores.js
 * 점수판 and 연구 목표 for the 육성트래커. Loaded when either dialog is first opened;
 * both draw from one computeScores() result (tracker-model.js) taken at that moment.
 */
import { fetchJSON, getStorageItem, setStorageItem } from '../utils.js';

// Bare string, not an envelope: drive-sync.summary.js reads this format.
const GOAL_KEY = 'shipgirlTrackerSelectedGoal';
const toInt = (v) => parseInt(v, 10) || 0;

/**
 * @param {object} ctx
 * @param {object[]} ctx.roster
 * @param {{nations: object, types: object, attrs: object}} ctx.maps
 * @param {() => object} ctx.getScores - fresh computeScores() result
 * @returns {Promise<{ renderScores: () => void, renderGoal: () => void }>}
 */
export async function createScoreViews({ roster, maps, getScores }) {
    const [fleetTechGoalData, factionTechData] = await Promise.all([
        fetchJSON('data/shipgirl/fleet_tech_goal.json'),
        fetchJSON('data/shipgirl/fleet_tech_template.json'),
    ]);
    const { nations: nationalityData, types: shipTypeData, attrs: attrTypeData } = maps;

    const findShip = (name) => roster.find((s) => s.name === name)
        || roster.find((s) => s.name && (s.name.includes(name) || name.includes(s.name)));

    /** The saved goal, or the first ship. */
    function getSelectedGoal() {
        const saved = getStorageItem(GOAL_KEY, null);
        return saved && fleetTechGoalData[saved] ? saved : Object.keys(fleetTechGoalData)[0];
    }
    const setSelectedGoal = (shipName) => setStorageItem(GOAL_KEY, shipName);

    function drawGoal() {
        const name = getSelectedGoal();
        const { byName, positions } = getScores();
        document.getElementById('goal-detail-container')
            ?.replaceChildren(createDetailedGoalCard(name, fleetTechGoalData[name], byName, positions));
    }

    function renderScores() {
        const { byNation, stats, byName } = getScores();
        renderFleetTechTable(byNation);
        renderStatTechTable(stats);
        renderFactionTechBonuses(calculateFactionTechBonuses(byName));
    }

    /**
     * Calculates faction tech levels and bonuses based on current scores.
     * Only uses: id, groupid, pt, add fields from fleet_tech_template.json
     * @param {object} fleetTechByName - Fleet tech scores by nationality name.
     * @returns {object} Faction tech levels and bonuses for each faction.
     */
    function calculateFactionTechBonuses(fleetTechByName) {
        const factionBonuses = {};

        // Process each nationality to find their faction groupid
        Object.entries(nationalityData).forEach(([natId, natData]) => {
            const groupId = parseInt(natId);
            if (isNaN(groupId) || groupId < 1 || groupId > 4) return;

            const nationName = natData.name;
            const currentScore = fleetTechByName[nationName] || 0;

            // Find highest tech level achieved based on pt (required score)
            let currentLevel = 0;
            let activeTechData = null;

            for (let level = 1; level <= 9; level++) {
                const techId = `${groupId}00${level}`;
                const techData = factionTechData[techId];

                if (techData && currentScore >= techData.pt) {
                    currentLevel = level;
                    activeTechData = techData;
                } else {
                    break;
                }
            }

            if (activeTechData && currentLevel > 0) {
                // Build per-shipType per-attr bonus map
                // add field format: [[ship_type_ids], attr_type, value]
                // bonusByShipType: { shipTypeId: { attrType: value, ... }, ... }
                const bonusByShipType = {};

                activeTechData.add.forEach(([shipTypes, attrType, value]) => {
                    shipTypes.forEach(typeId => {
                        if (!bonusByShipType[typeId]) bonusByShipType[typeId] = {};
                        bonusByShipType[typeId][attrType] = (bonusByShipType[typeId][attrType] || 0) + value;
                    });
                });

                factionBonuses[groupId] = {
                    name: nationName,
                    level: currentLevel,
                    score: currentScore,
                    nextLevelScore: factionTechData[`${groupId}00${currentLevel + 1}`]?.pt || null,
                    bonusByShipType
                };
            }
        });

        return factionBonuses;
    }

    /**
     * Renders the faction tech bonuses display.
     * Layout: compact faction level cards at top, then one bonus table per faction.
     * @param {object} factionBonuses - Calculated faction bonuses.
     */
    function renderFactionTechBonuses(factionBonuses) {
        const container = document.getElementById('faction-tech-container');
        if (!container) return;

        container.innerHTML = '';
        container.className = 'faction-tech-wrapper';

        const factionEntries = Object.entries(factionBonuses).filter(([, d]) => d && d.level > 0);
        if (factionEntries.length === 0) return;

        // Header
        const header = document.createElement('div');
        header.className = 'faction-tech-header';
        header.textContent = '진영 기술 보너스';
        container.appendChild(header);

        // Compact faction level cards row
        const levelRow = document.createElement('div');
        levelRow.className = 'faction-level-row';

        factionEntries.forEach(([, data]) => {
            const card = document.createElement('div');
            card.className = 'faction-level-card';

            const nameEl = document.createElement('span');
            nameEl.className = 'faction-name';
            nameEl.textContent = data.name;

            const levelEl = document.createElement('span');
            levelEl.className = `faction-level${data.level === 9 ? ' max-level' : ''}`;
            levelEl.textContent = `Lv ${data.level}`;

            card.appendChild(nameEl);
            card.appendChild(levelEl);

            if (data.nextLevelScore) {
                const progressEl = document.createElement('span');
                progressEl.className = 'faction-progress';
                progressEl.textContent = `${data.score} / ${data.nextLevelScore}`;
                card.appendChild(progressEl);
            } else {
                const maxEl = document.createElement('span');
                maxEl.className = 'faction-progress faction-max';
                maxEl.textContent = 'MAX';
                card.appendChild(maxEl);
            }

            levelRow.appendChild(card);
        });
        container.appendChild(levelRow);

        // Aggregate all factions into one combined table
        const combined = {}; // { shipTypeId: { attrType: totalValue } }
        const allAttrs = new Set();

        factionEntries.forEach(([, data]) => {
            Object.entries(data.bonusByShipType).forEach(([typeId, attrs]) => {
                if (!combined[typeId]) combined[typeId] = {};
                Object.entries(attrs).forEach(([attrId, value]) => {
                    combined[typeId][attrId] = (combined[typeId][attrId] || 0) + value;
                    allAttrs.add(attrId);
                });
            });
        });

        if (Object.keys(combined).length === 0) return;

        const sortedAttrs = Array.from(allAttrs).sort((a, b) => a - b);
        const sortedShipTypes = Object.keys(combined).sort((a, b) => a - b);

        const table = document.createElement('table');
        table.className = 'score-table faction-bonus-table';

        // Header: 함종 | attr columns
        const thead = table.createTHead();
        const headerRow = thead.insertRow();
        const thShipType = document.createElement('th');
        thShipType.textContent = '함종';
        headerRow.appendChild(thShipType);
        sortedAttrs.forEach(attrId => {
            const th = document.createElement('th');
            th.textContent = attrTypeData[attrId]?.condition || `속성 ${attrId}`;
            headerRow.appendChild(th);
        });

        // Body: one row per ship type
        const tbody = table.createTBody();
        sortedShipTypes.forEach(typeId => {
            const row = tbody.insertRow();
            const typeCell = row.insertCell();
            typeCell.className = 'header-col';
            typeCell.textContent = shipTypeData[typeId]?.type_name || `타입 ${typeId}`;

            sortedAttrs.forEach(attrId => {
                const cell = row.insertCell();
                const val = combined[typeId][attrId];
                if (val) {
                    cell.textContent = `+${val}`;
                    cell.className = 'bonus-cell';
                } else {
                    cell.textContent = '-';
                    cell.className = 'bonus-cell empty';
                }
            });
        });

        container.appendChild(table);
    }

    /**
     * Renders the fleet tech score table.
     * @param {object} scores - The calculated fleet tech scores.
     */
    function renderFleetTechTable(scores) {
        const container = document.getElementById('fleet-tech-container');
        if (!container) return;
        container.innerHTML = '';

        const wrapper = document.createElement('div');
        wrapper.className = 'score-table-wrapper';

        const title = document.createElement('h2');
        title.textContent = '진영 점수';
        wrapper.appendChild(title);

        const table = document.createElement('table');
        table.className = 'score-table';

        const thead = table.createTHead();
        const headerRow = thead.insertRow();
        headerRow.innerHTML = '<th>진영</th><th>점수</th>';

        const tbody = table.createTBody();
        Object.keys(scores).forEach(id => {
            if (nationalityData[id] && scores[id] > 0) {
                const row = tbody.insertRow();
                const cell1 = row.insertCell();
                cell1.className = 'header-col';
                cell1.textContent = nationalityData[id].name;
                const cell2 = row.insertCell();
                cell2.textContent = scores[id];
            }
        });

        wrapper.appendChild(table);
        container.appendChild(wrapper);
    }

    /**
     * Renders the stat tech score table (transposed: ship types as rows, attrs as columns).
     * @param {object} scores - { attrId: { shipTypeId: { get, level } } }
     */
    function renderStatTechTable(scores) {
        const container = document.getElementById('stat-tech-container');
        if (!container) return;
        container.innerHTML = '';

        // Collect all ship types and attr types that have data
        const shipTypeSet = new Set();
        const attrSet = new Set();
        for (const attrId in scores) {
            for (const typeId in scores[attrId]) {
                const s = scores[attrId][typeId];
                if (s.get > 0 || s.level > 0) {
                    shipTypeSet.add(typeId);
                    attrSet.add(attrId);
                }
            }
        }

        if (shipTypeSet.size === 0) return;

        const sortedAttrs = Array.from(attrSet).sort((a, b) => a - b);
        const sortedShipTypes = Array.from(shipTypeSet).sort((a, b) => a - b);

        const wrapper = document.createElement('div');
        wrapper.className = 'score-table-wrapper';

        const title = document.createElement('h2');
        title.textContent = '함대 기술점수 (획득/120렙)';
        wrapper.appendChild(title);

        const table = document.createElement('table');
        table.className = 'score-table faction-bonus-table';

        // Header: 함종 | attr columns
        const thead = table.createTHead();
        const headerRow = thead.insertRow();
        const thType = document.createElement('th');
        thType.textContent = '함종';
        headerRow.appendChild(thType);
        sortedAttrs.forEach(attrId => {
            const th = document.createElement('th');
            th.textContent = attrTypeData[attrId]?.condition || `스탯 ${attrId}`;
            headerRow.appendChild(th);
        });

        // Body: one row per ship type
        const tbody = table.createTBody();
        sortedShipTypes.forEach(typeId => {
            const row = tbody.insertRow();
            const typeCell = row.insertCell();
            typeCell.className = 'header-col';
            typeCell.textContent = shipTypeData[typeId]?.type_name || `타입 ${typeId}`;

            sortedAttrs.forEach(attrId => {
                const cell = row.insertCell();
                const s = scores[attrId]?.[typeId] || { get: 0, level: 0 };
                if (s.get > 0 || s.level > 0) {
                    cell.textContent = `+${s.get} / +${s.level}`;
                    cell.className = 'bonus-cell';
                } else {
                    cell.textContent = '-';
                    cell.className = 'bonus-cell empty';
                }
            });
        });

        wrapper.appendChild(table);
        container.appendChild(wrapper);
    }

    /**
     * Updates the quick selection buttons based on current goal's project.
     */
    function updateQuickButtons() {
        const quickButtonsContainer = document.getElementById('goal-quick-buttons');
        if (!quickButtonsContainer) return;

        quickButtonsContainer.innerHTML = '';

        const selectedGoal = getSelectedGoal();
        const selectedProject = fleetTechGoalData[selectedGoal]?.project;

        // Get all ships from the same project
        const projectShips = Object.entries(fleetTechGoalData)
            .filter(([name, data]) => data.project === selectedProject)
            .sort((a, b) => a[0].localeCompare(b[0]));

        projectShips.forEach(([shipName, goalData]) => {
            const button = document.createElement('button');
            button.className = 'goal-quick-button';
            button.textContent = shipName;

            if (shipName === selectedGoal) {
                button.classList.add('active');
            }

            button.addEventListener('click', () => {
                setSelectedGoal(shipName);
                document.getElementById('goal-select-dropdown').value = shipName;
                drawGoal();
                updateQuickButtons();
            });

            quickButtonsContainer.appendChild(button);
        });
    }

    /**
     * Creates a detailed goal card for a single ship (larger, more detailed version).
     */
    function createDetailedGoalCard(shipName, goalData, currentScores, positionCounts) {
        const card = document.createElement('div');
        card.className = 'goal-card goal-card-detailed';

            const shipData = findShip(shipName);

        // Create main content wrapper (left side)
        const contentWrapper = document.createElement('div');
        contentWrapper.className = 'goal-card-content';

        // Header with ship name and rarity
        const header = document.createElement('div');
        header.className = 'goal-card-header';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'goal-ship-name';
        nameSpan.textContent = shipName;

        const raritySpan = document.createElement('span');
        raritySpan.className = `goal-rarity rarity-${goalData.rarity_type}`;
        raritySpan.textContent = goalData.rarity_type;

        header.appendChild(nameSpan);
        header.appendChild(raritySpan);
        contentWrapper.appendChild(header);

        // Requirements container
        const reqsContainer = document.createElement('div');
        reqsContainer.className = 'goal-requirements';

        let allComplete = true;

        // Process up to 3 unlock requirements
        for (let i = 1; i <= 3; i++) {
            const nationality = goalData[`unlock_${i}`];
            const reqType = goalData[`unlock_${i}_req_type`];
            const reqValue = toInt(goalData[`unlock_${i}_req_type_value`]);

            if (!nationality || !reqType || !reqValue) continue;

            const req = document.createElement('div');
            req.className = 'goal-requirement';

            let current = 0;
            let label = '';
            let isComplete = false;

            if (reqType === '점수') {
                // Fleet tech score requirement
                current = currentScores[nationality] || 0;
                label = `${nationality} 점수`;
                isComplete = current >= reqValue;
            } else {
                // Position-based requirement (전열 or 후열)
                current = positionCounts[nationality]?.[reqType] || 0;
                label = `${nationality} ${reqType}`;
                isComplete = current >= reqValue;
            }

            if (!isComplete) allComplete = false;

            // Requirement label
            const reqLabel = document.createElement('div');
            reqLabel.className = 'goal-req-label';
            reqLabel.textContent = label;

            // Progress bar
            const progressBar = document.createElement('div');
            progressBar.className = 'goal-progress-bar';

            const progressFill = document.createElement('div');
            progressFill.className = 'goal-progress-fill';
            const percentage = Math.min((current / reqValue) * 100, 100);
            progressFill.style.width = `${percentage}%`;
            if (isComplete) progressFill.classList.add('complete');

            progressBar.appendChild(progressFill);

            // Progress text
            const progressText = document.createElement('div');
            progressText.className = 'goal-progress-text';
            progressText.textContent = `${current} / ${reqValue}`;
            if (isComplete) {
                progressText.classList.add('complete');
                progressText.innerHTML = `${current} / ${reqValue} <span class="checkmark">✓</span>`;
            }

            req.appendChild(reqLabel);
            req.appendChild(progressBar);
            req.appendChild(progressText);
            reqsContainer.appendChild(req);
        }

        contentWrapper.appendChild(reqsContainer);

        // Overall completion status
        if (allComplete) {
            card.classList.add('complete');
            const completeLabel = document.createElement('div');
            completeLabel.className = 'goal-complete-label';
            completeLabel.textContent = '✓ 해금 가능';
            contentWrapper.appendChild(completeLabel);
        }

        // Add content to card
        card.appendChild(contentWrapper);

        // Add ship image (right side) - always create wrapper for consistent layout
        const imageWrapper = document.createElement('div');
        imageWrapper.className = 'goal-card-image-wrapper';

        if (shipData && shipData.icon) {
            const image = document.createElement('img');
            image.src = shipData.icon;
            image.alt = shipName;
            image.className = 'goal-card-image';
            image.loading = 'lazy';

            // Add error handling for missing images
            image.onerror = () => {
                // Show placeholder instead of hiding
                image.style.display = 'none';
                const placeholder = document.createElement('div');
                placeholder.className = 'goal-card-image-placeholder';
                placeholder.textContent = '?';
                imageWrapper.appendChild(placeholder);
            };

            imageWrapper.appendChild(image);
        } else {
            // No ship data found - show placeholder
            const placeholder = document.createElement('div');
            placeholder.className = 'goal-card-image-placeholder';
            placeholder.textContent = '?';
            imageWrapper.appendChild(placeholder);
        }

        card.appendChild(imageWrapper);

        return card;
    }

    /**
     * Renders the goal tracker content inside #goal-modal-body.
     */
    function renderGoalTracker() {
        const goalModalBody = document.getElementById('goal-modal-body');
        if (!goalModalBody) return;

        goalModalBody.innerHTML = '';

        // Create selection controls container
        const selectionContainer = document.createElement('div');
        selectionContainer.className = 'goal-selection-container';

        // Create dropdown for goal selection
        const dropdownWrapper = document.createElement('div');
        dropdownWrapper.className = 'goal-dropdown-wrapper';

        const dropdownLabel = document.createElement('label');
        dropdownLabel.textContent = '현재 목표:';
        dropdownLabel.className = 'goal-dropdown-label';

        const dropdown = document.createElement('select');
        dropdown.id = 'goal-select-dropdown';
        dropdown.className = 'goal-select-dropdown';

        // Group ships by project
        const projects = [...new Set(Object.values(fleetTechGoalData).map(ship => ship.project))].sort((a, b) => a - b);

        projects.forEach(project => {
            const optgroup = document.createElement('optgroup');
            optgroup.label = `${project}기`;

            Object.entries(fleetTechGoalData)
                .filter(([name, data]) => data.project === project)
                .forEach(([shipName, goalData]) => {
                    const option = document.createElement('option');
                    option.value = shipName;
                    option.textContent = `${shipName} (${goalData.rarity_type})`;
                    optgroup.appendChild(option);
                });

            dropdown.appendChild(optgroup);
        });

        const selectedGoal = getSelectedGoal();
        dropdown.value = selectedGoal;

        dropdown.addEventListener('change', (e) => {
            setSelectedGoal(e.target.value);
            drawGoal();
            updateQuickButtons();
        });

        dropdownWrapper.appendChild(dropdownLabel);
        dropdownWrapper.appendChild(dropdown);
        selectionContainer.appendChild(dropdownWrapper);

        // Create quick selection buttons container
        const quickButtonsWrapper = document.createElement('div');
        quickButtonsWrapper.className = 'goal-quick-buttons-wrapper';

        const quickLabel = document.createElement('div');
        quickLabel.textContent = '빠른 선택:';
        quickLabel.className = 'goal-quick-label';
        quickButtonsWrapper.appendChild(quickLabel);

        const quickButtonsContainer = document.createElement('div');
        quickButtonsContainer.id = 'goal-quick-buttons';
        quickButtonsContainer.className = 'goal-quick-buttons';

        quickButtonsWrapper.appendChild(quickButtonsContainer);
        selectionContainer.appendChild(quickButtonsWrapper);

        // Create detail card container
        const detailContainer = document.createElement('div');
        detailContainer.id = 'goal-detail-container';
        detailContainer.className = 'goal-detail-container';

        // Assemble into modal body
        goalModalBody.appendChild(selectionContainer);
        goalModalBody.appendChild(detailContainer);

        // Initial render
        updateQuickButtons();
        drawGoal();
    }

    return { renderScores, renderGoal: renderGoalTracker };
}
