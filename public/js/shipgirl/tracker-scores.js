import { escapeHtml, fetchJSON, getStorageItem, setStorageItem } from '../utils.js';

// Bare string, not an envelope: drive-sync.summary.js reads this format.
const GOAL_KEY = 'shipgirlTrackerSelectedGoal';
const IMAGE_PLACEHOLDER = '<div class="goal-card-image-placeholder">?</div>';
const toInt = (v) => parseInt(v, 10) || 0;

export async function createScoreViews({ roster, maps, getScores }) {
    const [fleetTechGoalData, factionTechData] = await Promise.all([
        fetchJSON('data/shipgirl/fleet_tech_goal.json'),
        fetchJSON('data/shipgirl/fleet_tech_template.json'),
    ]);
    const { nations: nationalityData, types: shipTypeData, attrs: attrTypeData } = maps;

    const findShip = (name) => roster.find((s) => s.name === name)
        || roster.find((s) => s.name && (s.name.includes(name) || name.includes(s.name)));

    function getSelectedGoal() {
        const saved = getStorageItem(GOAL_KEY, null);
        return saved && fleetTechGoalData[saved] ? saved : Object.keys(fleetTechGoalData)[0];
    }

    function renderScores() {
        const { byNation, stats, byName } = getScores();
        renderFleetTechTable(byNation);
        renderStatTechTable(stats);
        renderFactionTechBonuses(calculateFactionTechBonuses(byName));
    }

    function calculateFactionTechBonuses(fleetTechByName) {
        const factionBonuses = {};

        Object.entries(nationalityData).forEach(([natId, natData]) => {
            const groupId = parseInt(natId);
            if (isNaN(groupId) || groupId < 1 || groupId > 4) return;

            const nationName = natData.name;
            const currentScore = fleetTechByName[nationName] || 0;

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

    function typeByAttrTable(cells) {
        const byNumber = (a, b) => a - b;
        const types = Object.keys(cells).sort(byNumber);
        const attrs = [...new Set(types.flatMap((id) => Object.keys(cells[id])))].sort(byNumber);
        const cell = (text) => (text ? `<td class="bonus-cell">${text}</td>` : '<td class="bonus-cell empty">-</td>');
        return `<table class="score-table faction-bonus-table">
            <thead><tr><th>함종</th>${attrs.map((id) => `<th>${escapeHtml(attrTypeData[id]?.condition || `스탯 ${id}`)}</th>`).join('')}</tr></thead>
            <tbody>${types.map((id) => `<tr>
                <td class="header-col">${escapeHtml(shipTypeData[id]?.type_name || `타입 ${id}`)}</td>
                ${attrs.map((attr) => cell(cells[id][attr])).join('')}
            </tr>`).join('')}</tbody>
        </table>`;
    }

    function renderFactionTechBonuses(factionBonuses) {
        const container = document.getElementById('faction-tech-container');
        if (!container) return;
        container.className = 'faction-tech-wrapper';

        const factions = Object.values(factionBonuses);
        if (factions.length === 0) {
            container.innerHTML = '';
            return;
        }

        const totals = {};
        for (const { bonusByShipType } of factions) {
            for (const [typeId, attrs] of Object.entries(bonusByShipType)) {
                totals[typeId] ??= {};
                for (const [attrId, value] of Object.entries(attrs)) {
                    totals[typeId][attrId] = (totals[typeId][attrId] || 0) + value;
                }
            }
        }
        const cells = Object.fromEntries(Object.entries(totals).map(([typeId, attrs]) => [typeId,
            Object.fromEntries(Object.entries(attrs).map(([attrId, value]) => [attrId, `+${value}`]))]));

        container.innerHTML = `<div class="faction-tech-header">진영 기술 보너스</div>
            <div class="faction-level-row">${factions.map(({ name, level, score, nextLevelScore }) => `
                <div class="faction-level-card">
                    <span class="faction-name">${escapeHtml(name)}</span>
                    <span class="faction-level${level === 9 ? ' max-level' : ''}">Lv ${level}</span>
                    ${nextLevelScore
                        ? `<span class="faction-progress">${score} / ${nextLevelScore}</span>`
                        : '<span class="faction-progress faction-max">MAX</span>'}
                </div>`).join('')}
            </div>
            ${Object.keys(cells).length ? typeByAttrTable(cells) : ''}`;
    }

    function renderFleetTechTable(scores) {
        const container = document.getElementById('fleet-tech-container');
        if (!container) return;
        const rows = Object.keys(scores).filter((id) => nationalityData[id] && scores[id] > 0);
        container.innerHTML = `<div class="score-table-wrapper">
            <h2>진영 점수</h2>
            <table class="score-table">
                <thead><tr><th>진영</th><th>점수</th></tr></thead>
                <tbody>${rows.map((id) => `<tr><td class="header-col">${escapeHtml(nationalityData[id].name)}</td><td>${scores[id]}</td></tr>`).join('')}</tbody>
            </table>
        </div>`;
    }

    function renderStatTechTable(scores) {
        const container = document.getElementById('stat-tech-container');
        if (!container) return;
        const cells = {};
        for (const [attrId, byType] of Object.entries(scores)) {
            for (const [typeId, s] of Object.entries(byType)) {
                if (s.get > 0 || s.level > 0) (cells[typeId] ??= {})[attrId] = `+${s.get} / +${s.level}`;
            }
        }
        container.innerHTML = Object.keys(cells).length === 0 ? '' : `<div class="score-table-wrapper">
            <h2>함대 기술점수 (획득/120렙)</h2>
            ${typeByAttrTable(cells)}
        </div>`;
    }

    function goalCardHtml(shipName) {
        const goal = fleetTechGoalData[shipName];
        const { byName, positions } = getScores();
        const requirements = [1, 2, 3].map((i) => {
            const nation = goal[`unlock_${i}`];
            const type = goal[`unlock_${i}_req_type`];
            const target = toInt(goal[`unlock_${i}_req_type_value`]);
            if (!nation || !type || !target) return null;
            const current = (type === '점수' ? byName[nation] : positions[nation]?.[type]) || 0;
            return { label: `${nation} ${type}`, current, target, done: current >= target };
        }).filter(Boolean);
        const complete = requirements.every((r) => r.done);
        const icon = findShip(shipName)?.icon;
        const rarity = escapeHtml(goal.rarity_type);

        return `<div class="goal-card goal-card-detailed${complete ? ' complete' : ''}">
            <div class="goal-card-content">
                <div class="goal-card-header">
                    <span class="goal-ship-name">${escapeHtml(shipName)}</span>
                    <span class="goal-rarity rarity-${rarity}">${rarity}</span>
                </div>
                <div class="goal-requirements">${requirements.map(({ label, current, target, done }) => `
                    <div class="goal-requirement">
                        <div class="goal-req-label">${escapeHtml(label)}</div>
                        <div class="goal-progress-bar"><div class="goal-progress-fill${done ? ' complete' : ''}" style="width: ${Math.min((current / target) * 100, 100)}%"></div></div>
                        <div class="goal-progress-text${done ? ' complete' : ''}">${current} / ${target}${done ? ' <span class="checkmark">✓</span>' : ''}</div>
                    </div>`).join('')}
                </div>
                ${complete ? '<div class="goal-complete-label">✓ 해금 가능</div>' : ''}
            </div>
            <div class="goal-card-image-wrapper">${icon
                ? `<img src="${escapeHtml(icon)}" alt="${escapeHtml(shipName)}" class="goal-card-image" loading="lazy">`
                : IMAGE_PLACEHOLDER}</div>
        </div>`;
    }

    function drawGoal() {
        const selected = getSelectedGoal();
        const { project } = fleetTechGoalData[selected];
        const names = Object.keys(fleetTechGoalData)
            .filter((name) => fleetTechGoalData[name].project === project)
            .sort((a, b) => a.localeCompare(b));

        document.getElementById('goal-select-dropdown').value = selected;
        document.getElementById('goal-quick-buttons').innerHTML = names.map((name) =>
            `<button class="goal-quick-button${name === selected ? ' active' : ''}" data-goal="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join('');

        const detail = document.getElementById('goal-detail-container');
        detail.innerHTML = goalCardHtml(selected);
        const image = detail.querySelector('.goal-card-image');
        image?.addEventListener('error', () => { image.outerHTML = IMAGE_PLACEHOLDER; });
    }

    function renderGoal() {
        const body = document.getElementById('goal-modal-body');
        if (!body) return;

        const goals = Object.entries(fleetTechGoalData);
        const projects = [...new Set(goals.map(([, goal]) => goal.project))].sort((a, b) => a - b);
        const options = (project) => goals.filter(([, goal]) => goal.project === project).map(([name, goal]) =>
            `<option value="${escapeHtml(name)}">${escapeHtml(`${name} (${goal.rarity_type})`)}</option>`).join('');

        body.innerHTML = `<div class="goal-selection-container">
                <div class="goal-dropdown-wrapper">
                    <label class="goal-dropdown-label" for="goal-select-dropdown">현재 목표:</label>
                    <select id="goal-select-dropdown" class="goal-select-dropdown">${projects.map((project) =>
                        `<optgroup label="${project}기">${options(project)}</optgroup>`).join('')}</select>
                </div>
                <div class="goal-quick-buttons-wrapper">
                    <div class="goal-quick-label">빠른 선택:</div>
                    <div id="goal-quick-buttons" class="goal-quick-buttons"></div>
                </div>
            </div>
            <div id="goal-detail-container" class="goal-detail-container"></div>`;

        const select = (name) => { setStorageItem(GOAL_KEY, name); drawGoal(); };
        body.querySelector('#goal-select-dropdown').addEventListener('change', (e) => select(e.target.value));
        body.querySelector('#goal-quick-buttons').addEventListener('click', (e) => {
            const button = e.target.closest('[data-goal]');
            if (button) select(button.dataset.goal);
        });
        drawGoal();
    }

    return { renderScores, renderGoal };
}
