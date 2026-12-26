import { fetchJSON, formatTime, getStorageItem, setStorageItem, renderStatus, DATA_FOR_TOY_BASE } from '../utils.js';

const state = {
    technologies: {},
    selectedTechId: null,
    activeCategory: 'all',
    completedTechs: {},
    resourceData: {},
    showCheckedTotals: false
};

const CATEGORIES = {
    1: { name: '본부 인증', icon: 'admin_panel_settings', color: '#7289da' },
    2: { name: '채집', icon: 'nature', color: '#43b581' },
    3: { name: '재배', icon: 'agriculture', color: '#faa61a' },
    4: { name: '사육', icon: 'savings', color: '#99aab5' },
    5: { name: '요리', icon: 'restaurant', color: '#f47fff' },
    6: { name: '제조', icon: 'construction', color: '#00b0f4' }
};

const UNLOCK_TYPES = {
    1: 'quest',
    3: 'tech'
};

async function init(sharedData) {
    if (sharedData && sharedData.items) {
        state.resourceData = sharedData.items;
    }

    const techData = await fetchJSON('data/island/technology.json');
    state.technologies = window.IslandEngine.normalizeArrayFields(techData);

    loadCompletionState();

    renderCategoryFilter();
    renderTechnologyTree();

    setupEventDelegation();

    return true;
}

function setupEventDelegation() {
    const filterContainer = document.getElementById('tech-category-filter');
    if (filterContainer) {
        filterContainer.addEventListener('click', (e) => {
            const btn = e.target.closest('.category-filter-btn');
            if (btn) {
                const category = btn.dataset.category;
                filterByCategory(category === 'all' ? 'all' : parseInt(category));
            }
        });
    }

    const treeContainer = document.getElementById('tech-tree-container');
    if (treeContainer) {
        let isDragging = false;
        let startX, startY, scrollLeft, scrollTop;

        treeContainer.addEventListener('mousedown', (e) => {
            if (e.target.closest('[data-tech-id]') ||
                e.target.closest('[data-toggle-tech-id]') ||
                e.target.closest('button')) {
                return;
            }

            isDragging = true;
            startX = e.pageX - treeContainer.offsetLeft;
            startY = e.pageY - treeContainer.offsetTop;
            scrollLeft = treeContainer.scrollLeft;
            scrollTop = treeContainer.scrollTop;
            treeContainer.style.cursor = 'grabbing';
        });

        // A breakpoint resizes the grid without re-rendering it, leaving stale connector coordinates. Not a
        // ResizeObserver: it fires before the media query restyles the nodes, so it would measure the
        // outgoing node size.
        let repositionTimer;
        window.addEventListener('resize', () => {
            clearTimeout(repositionTimer);
            repositionTimer = setTimeout(() => positionConnections(treeContainer), 150);
        });

        treeContainer.addEventListener('mouseleave', () => {
            isDragging = false;
            treeContainer.style.cursor = 'grab';
        });

        treeContainer.addEventListener('mouseup', () => {
            isDragging = false;
            treeContainer.style.cursor = 'grab';
        });

        treeContainer.addEventListener('mousemove', (e) => {
            if (!isDragging) return;
            e.preventDefault();
            const x = e.pageX - treeContainer.offsetLeft;
            const y = e.pageY - treeContainer.offsetTop;
            const walkX = (x - startX) * 1.5;
            const walkY = (y - startY) * 1.5;
            treeContainer.scrollLeft = scrollLeft - walkX;
            treeContainer.scrollTop = scrollTop - walkY;
        });

        treeContainer.addEventListener('click', (e) => {
            const toggle = e.target.closest('[data-toggle-tech-id]');
            if (toggle) {
                e.stopPropagation();
                const techId = toggle.dataset.toggleTechId;
                toggleTechCompletion(techId);
                return;
            }

            const techCard = e.target.closest('[data-tech-id]');
            if (techCard) {
                const techId = techCard.dataset.techId;
                selectTechnology(techId);
                return;
            }
        });
    }

    const detailContainer = document.getElementById('tech-detail');
    if (detailContainer) {
        detailContainer.addEventListener('click', (e) => {
            if (e.target.closest('#tech-detail-close')) {
                closeTechnologyDetail();
                return;
            }
            const questItem = e.target.closest('.requirement-item.clickable[data-quest-id]');
            if (questItem) {
                const questId = parseInt(questItem.dataset.questId, 10);
                if (Number.isFinite(questId)) navigateToQuest(questId);
            }
        });
    }
}

const STORAGE_KEY_TECH_COMPLETION = 'island-tech-completion';

function loadCompletionState() {
    try {
        const saved = getStorageItem(STORAGE_KEY_TECH_COMPLETION, null);
        state.completedTechs = saved ? JSON.parse(saved) : {};
    } catch (error) {
        console.error('[Island Technology] Failed to load completion state:', error);
        state.completedTechs = {};
    }
}

function saveCompletionState() {
    try {
        setStorageItem(STORAGE_KEY_TECH_COMPLETION, JSON.stringify(state.completedTechs));
    } catch (error) {
        console.error('[Island Technology] Failed to save completion state:', error);
    }
}

function toggleTechCompletion(techId) {
    const tech = state.technologies[techId];
    if (!tech) return;

    state.completedTechs[techId] = !state.completedTechs[techId];

    saveCompletionState();

    renderTechnologyTree();

    setTimeout(() => {
        const element = document.querySelector(`[data-tech-id="${techId}"]`);
        if (element) {
            element.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    }, 100);
}

function canCompleteTech(techId, currentTechs) {
    const tech = state.technologies[techId];
    if (!tech) return false;

    if (!tech.sys_unlock || tech.sys_unlock.length === 0) {
        return true;
    }

    for (const [type, depTechId] of tech.sys_unlock) {
        if (type === 3) { // Tech dependency
            const depTech = currentTechs.find(t => t.id === depTechId);

            if (depTech && !state.completedTechs[depTechId]) {
                return false;
            }
        }
    }

    return true;
}

function renderCategoryFilter() {
    const container = document.getElementById('tech-category-filter');
    if (!container) return;

    const categories = [
        { id: 'all', name: '전체', icon: 'apps', color: '#7289da' },
        ...Object.entries(CATEGORIES).map(([id, data]) => ({
            id: parseInt(id),
            ...data
        }))
    ];

    container.innerHTML = categories.map(cat => `
        <button class="category-filter-btn ${state.activeCategory === cat.id ? 'active' : ''}"
                data-category="${cat.id}"
                style="--category-color: ${cat.color}">
            <span class="material-symbols-outlined">${cat.icon}</span>
            <span>${cat.name}</span>
        </button>
    `).join('');
}

function filterByCategory(category) {
    state.activeCategory = category;

    document.querySelectorAll('.category-filter-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.category == category);
    });

    renderTechnologyTree();
}

function getFilteredTechnologies() {
    const allTechs = Object.values(state.technologies);

    if (state.activeCategory === 'all') {
        return allTechs;
    }

    return allTechs.filter(tech => tech.tech_belong === state.activeCategory);
}

function renderTechnologyTree() {
    const container = document.getElementById('tech-tree-container');
    if (!container) return;

    const techs = getFilteredTechnologies();

    if (techs.length === 0) {
        renderStatus(container, '기술을 찾을 수 없습니다', 'empty', { icon: 'device_hub' });
        return;
    }

    if (state.activeCategory === 'all') {
        renderCategoryGroupedView(techs, container);
    } else {
        renderSkillTreeView(techs, container);
    }
}

function renderCategoryGroupedView(techs, container) {
    const grouped = {};
    techs.forEach(tech => {
        if (!grouped[tech.tech_belong]) {
            grouped[tech.tech_belong] = [];
        }
        grouped[tech.tech_belong].push(tech);
    });

    let html = Object.entries(grouped)
        .sort(([a], [b]) => parseInt(a) - parseInt(b))
        .map(([catId, categoryTechs]) => {
            const category = CATEGORIES[catId];
            return `
                <div class="tech-category-group">
                    <h3 class="tech-category-title">
                        <span class="material-symbols-outlined" style="color: ${category.color}">${category.icon}</span>
                        ${category.name}
                        <span class="tech-count">${categoryTechs.length}</span>
                    </h3>
                    <div class="tech-grid card-grid">
                        ${categoryTechs.map(tech => createTechCard(tech, categoryTechs)).join('')}
                    </div>
                </div>
            `;
        }).join('');

    container.innerHTML = html;

    renderResourceTotalsContainer(techs);
}

function renderSkillTreeView(techs, container) {
    const uniqueXCoords = [...new Set(techs.map(t => Math.floor(t.axis[0])))].sort((a, b) => a - b);
    const xCoordMap = {};
    uniqueXCoords.forEach((rawX, index) => {
        xCoordMap[rawX] = index + 1;
    });

    const maxX = uniqueXCoords.length;
    const maxY = Math.max(...techs.map(t => Math.floor(t.axis[1])));

    let html = '<div class="skill-tree-grid" style="--max-x: ' + maxX + '; --max-y: ' + maxY + ';">';

    const connections = [];
    techs.forEach(tech => {
        if (tech.sys_unlock && tech.sys_unlock.length > 0) {
            tech.sys_unlock.forEach(([type, targetId]) => {
                if (type === 3) {
                    const targetTech = techs.find(t => t.id === targetId);
                    if (targetTech) {
                        connections.push({ from: targetTech.id, to: tech.id });
                    }
                }
            });
        }
    });

    html += renderConnections(connections);

    techs.forEach(tech => {
        const hasExternalDep = checkExternalDependencies(tech, techs);
        const rawX = Math.floor(tech.axis[0]);
        const rawY = Math.floor(tech.axis[1]);
        const normalizedX = xCoordMap[rawX];
        html += createSkillTreeNode(tech, normalizedX, rawY, hasExternalDep, techs);
    });

    html += '</div>';

    container.innerHTML = html;
    positionConnections(container);

    renderResourceTotalsContainer(techs);
}

function checkExternalDependencies(tech, currentTechs) {
    if (!tech.sys_unlock || tech.sys_unlock.length === 0) {
        return null;
    }

    const externalDeps = [];
    tech.sys_unlock.forEach(([type, targetId]) => {
        if (type === 3) {
            const targetTech = state.technologies[targetId];
            const isInCurrentList = currentTechs.find(t => t.id === targetId);

            if (targetTech && !isInCurrentList) {
                externalDeps.push({
                    tech: targetTech,
                    category: CATEGORIES[targetTech.tech_belong]
                });
            }
        }
    });

    return externalDeps.length > 0 ? externalDeps : null;
}

function renderConnections(connections) {
    if (connections.length === 0) return '';

    const lines = connections
        .map(conn => `<line class="tech-connection" data-from="${conn.from}" data-to="${conn.to}" />`)
        .join('');

    return `<svg class="skill-tree-connections" style="grid-column: 1 / -1; grid-row: 1 / -1;">${lines}</svg>`;
}

/**
 * Measure node centres from the laid-out DOM, not from the CSS rem values: nodes are content-box, so they
 * render larger than their grid track, and the breakpoints resize tracks, nodes and gap together. The SVG has
 * no viewBox, so user units are CSS pixels.
 */
function positionConnections(container) {
    const svg = container.querySelector('.skill-tree-connections');
    if (!svg) return;

    const origin = svg.getBoundingClientRect();
    const centreOf = techId => {
        const node = container.querySelector(`.skill-tree-node[data-tech-id="${techId}"]`);
        if (!node) return null;
        const rect = node.getBoundingClientRect();
        return [rect.x - origin.x + rect.width / 2, rect.y - origin.y + rect.height / 2];
    };

    svg.querySelectorAll('line').forEach(line => {
        const from = centreOf(line.dataset.from);
        const to = centreOf(line.dataset.to);
        if (!from || !to) {
            line.remove();
            return;
        }
        line.setAttribute('x1', from[0]);
        line.setAttribute('y1', from[1]);
        line.setAttribute('x2', to[0]);
        line.setAttribute('y2', to[1]);
    });
}

function createSkillTreeNode(tech, x, y, externalDeps = null, currentTechs = []) {
    const isLocked = tech.sys_unlock && tech.sys_unlock.length > 0;
    const isCompleted = state.completedTechs[tech.id] || false;
    const canComplete = canCompleteTech(tech.id, currentTechs);

    let topLeftBadges = '';

    if (externalDeps && externalDeps.length > 0) {
        const depCategories = [...new Set(externalDeps.map(d => d.category.name))].join(', ');
        topLeftBadges += `
            <div class="tech-badge external-dep-badge" title="외부 필요: ${depCategories}">
                <span class="material-symbols-outlined">link</span>
            </div>
        `;
    }
    else if (!canComplete && !isCompleted) {
        topLeftBadges += `
            <div class="tech-badge lock-badge" title="필요 조건을 먼저 완료하세요">
                <span class="material-symbols-outlined">lock</span>
            </div>
        `;
    }

    const toggleButton = `
        <button class="tech-completion-toggle ${isCompleted ? 'completed' : ''} ${!canComplete ? 'disabled' : ''}"
                data-toggle-tech-id="${tech.id}"
                title="${!canComplete ? '필요 조건을 먼저 완료하세요' : (isCompleted ? '완료 취소' : '완료 표시')}"
                aria-label="${isCompleted ? '완료됨' : '미완료'}"
                aria-checked="${isCompleted}"
                ${!canComplete ? 'disabled' : ''}>
            <span class="material-symbols-outlined">${isCompleted ? 'check_circle' : 'radio_button_unchecked'}</span>
        </button>
    `;

    return `
        <div class="skill-tree-node ${isLocked ? 'locked' : 'available'} ${isCompleted ? 'tech-completed' : ''}"
             data-tech-id="${tech.id}"
             style="grid-column: ${x}; grid-row: ${y};">
            ${topLeftBadges}
            ${toggleButton}
            <div class="node-icon">
                <img src="${DATA_FOR_TOY_BASE}/island/islandtechnology/${tech.tech_icon}.webp" alt="${tech.tech_name}" />
            </div>
            <div class="node-name">
                <span class="badge badge--neutral node-level-badge">Lv.${tech.island_level}</span>
                ${tech.tech_name}
            </div>
        </div>
    `;
}

function createTechCard(tech, currentTechs = []) {
    const isLocked = tech.sys_unlock && tech.sys_unlock.length > 0;
    const isCompleted = state.completedTechs[tech.id] || false;
    const canComplete = canCompleteTech(tech.id, currentTechs);

    const lockBadge = (!canComplete && !isCompleted) ? `
        <div class="tech-badge lock-badge" title="필요 조건을 먼저 완료하세요">
            <span class="material-symbols-outlined">lock</span>
        </div>
    ` : '';

    const toggleButton = `
        <button class="tech-completion-toggle ${isCompleted ? 'completed' : ''} ${!canComplete ? 'disabled' : ''}"
                data-toggle-tech-id="${tech.id}"
                title="${!canComplete ? '필요 조건을 먼저 완료하세요' : (isCompleted ? '완료 취소' : '완료 표시')}"
                aria-label="${isCompleted ? '완료됨' : '미완료'}"
                aria-checked="${isCompleted}"
                ${!canComplete ? 'disabled' : ''}>
            <span class="material-symbols-outlined">${isCompleted ? 'check_circle' : 'radio_button_unchecked'}</span>
        </button>
    `;

    return `
        <div class="tech-card ${isLocked ? 'locked' : 'available'} ${isCompleted ? 'tech-completed' : ''}"
             data-tech-id="${tech.id}">
            ${lockBadge}
            ${toggleButton}
            <div class="tech-card-icon">
                <img src="${DATA_FOR_TOY_BASE}/island/islandtechnology/${tech.tech_icon}.webp" alt="${tech.tech_name}" />
            </div>
            <div class="tech-card-content">
                <h4 class="tech-card-name">
                    <span class="badge badge--neutral node-level-badge">Lv.${tech.island_level}</span>
                    ${tech.tech_name}
                </h4>
            </div>
        </div>
    `;
}

function selectTechnology(techId) {
    state.selectedTechId = techId;
    const tech = state.technologies[techId];

    if (!tech) {
        console.error(`[Island Technology] Technology not found: ${techId}`);
        return;
    }

    document.querySelectorAll('[data-tech-id]').forEach(el => {
        el.classList.toggle('selected', el.dataset.techId === techId);
    });

    const detailPanel = document.getElementById('tech-detail');
    if (detailPanel) {
        detailPanel.classList.add('visible');
    }

    renderTechnologyDetail(tech);

    // Quest names live in the quest tab's data; fill them in once it is there.
    const questId = tech.sys_unlock?.find(([type]) => type === 1)?.[1];
    if (questId && !questTab?.getQuestName(questId)) {
        loadQuestTab().then(() => {
            if (state.selectedTechId === techId && questTab.getQuestName(questId)) renderTechnologyDetail(tech);
        });
    }
}

function closeTechnologyDetail() {
    state.selectedTechId = null;

    const detailPanel = document.getElementById('tech-detail');
    if (detailPanel) {
        detailPanel.classList.remove('visible');
    }

    document.querySelectorAll('[data-tech-id]').forEach(el => {
        el.classList.remove('selected');
    });
}

function renderTechnologyDetail(tech) {
    const container = document.getElementById('tech-detail');
    if (!container) return;

    const category = CATEGORIES[tech.tech_belong];
    const formula = tech.formula_id;

    container.innerHTML = `
        <div class="tech-detail-content">
            <!-- Close Button -->
            <button class="tech-detail-close" id="tech-detail-close" aria-label="Close detail panel">
                <span class="material-symbols-outlined">close</span>
            </button>

            <!-- Header -->
            <div class="tech-detail-header">
                <div class="tech-detail-icon">
                    <img src="${DATA_FOR_TOY_BASE}/island/islandtechnology/${tech.tech_icon}.webp" alt="${tech.tech_name}" />
                </div>
                <div class="tech-detail-title">
                    <h2>${tech.tech_name}</h2>
                    <div class="tech-detail-meta">
                        <span class="badge tech-category-badge" style="background-color: ${category.color}20; color: ${category.color};">
                            ${category.name}
                        </span>
                        <span class="badge badge--neutral tech-level-badge">Island Lv.${tech.island_level}</span>
                    </div>
                </div>
            </div>

            <!-- Description -->
            <div class="detail-section">
                <h3>
                    <span class="material-symbols-outlined">description</span>
                    설명
                </h3>
                <p class="tech-description">${tech.tech_desc}</p>
            </div>

            <!-- Requirements -->
            ${renderRequirements(tech)}

            <!-- Formula Details -->
            ${renderFormulaDetails(formula)}

            <!-- Completion Bonus -->
            ${tech.complete_tips ? `
                <div class="detail-section">
                    <h3>
                        <span class="material-symbols-outlined">check_circle</span>
                        완료 보상
                    </h3>
                    <div class="completion-tips">
                        ${tech.complete_tips.replace(/<color=#1E8FFE>/g, '<span class="highlight">').replace(/<\/color>/g, '</span>')}
                    </div>
                </div>
            ` : ''}
        </div>
    `;
}

function renderRequirements(tech) {
    if (!tech.sys_unlock || tech.sys_unlock.length === 0) {
        return `
            <div class="detail-section">
                <h3>
                    <span class="material-symbols-outlined">lock_open</span>
                    필요 조건
                </h3>
                <p class="no-requirements">필요 조건 없음</p>
            </div>
        `;
    }

    const requirements = tech.sys_unlock.map(([type, id]) => {
        const typeName = UNLOCK_TYPES[type] || 'unknown';
        let displayName = `${typeName} #${id}`;
        let categoryBadge = '';
        let clickable = '';
        let clickHandler = '';

        if (type === 1) { // Quest requirement - make it clickable
            clickable = 'clickable';
            clickHandler = `data-quest-id="${id}"`;

            displayName = questTab?.getQuestName(id) || displayName;

            categoryBadge = `<span class="badge requirement-quest-badge">퀘스트</span>`;
        } else if (type === 3) {
            const reqTech = state.technologies[id];
            if (reqTech) {
                displayName = reqTech.tech_name;

                if (reqTech.tech_belong !== tech.tech_belong) {
                    const reqCategory = CATEGORIES[reqTech.tech_belong];
                    categoryBadge = `<span class="badge requirement-category-badge" style="background-color: ${reqCategory.color}20; color: ${reqCategory.color};">${reqCategory.name}</span>`;
                }
            }
        }

        return `
            <div class="requirement-item ${clickable}" ${clickHandler}>
                <span class="material-symbols-outlined">${type === 1 ? 'task_alt' : 'build'}</span>
                <div class="requirement-content">
                    <span>${displayName}</span>
                    ${categoryBadge}
                </div>
                ${type === 1 ? '<span class="material-symbols-outlined link-arrow">arrow_forward</span>' : ''}
            </div>
        `;
    }).join('');

    return `
        <div class="detail-section">
            <h3>
                <span class="material-symbols-outlined">lock</span>
                필요 조건
            </h3>
            <div class="requirements-list">
                ${requirements}
            </div>
        </div>
    `;
}

function renderFormulaDetails(formula) {
    if (!formula) return '';

    const workloadTime = formatTime(formula.workload);
    const costs = formula.cost || [];

    return `
        <div class="detail-section">
            <h3>
                <span class="material-symbols-outlined">science</span>
                연구 정보
            </h3>
            <div class="formula-stats">
                <div class="formula-stat">
                    <span class="stat-icon material-symbols-outlined">schedule</span>
                    <div class="stat-info">
                        <span class="stat-label">연구 시간</span>
                        <span class="stat-value">${workloadTime}</span>
                    </div>
                </div>
                <div class="formula-stat">
                    <span class="stat-icon material-symbols-outlined">stars</span>
                    <div class="stat-info">
                        <span class="stat-label">경험치</span>
                        <span class="stat-value">${formula.ship_exp} EXP</span>
                    </div>
                </div>
                <div class="formula-stat">
                    <span class="stat-icon material-symbols-outlined">bolt</span>
                    <div class="stat-info">
                        <span class="stat-label">스태미나</span>
                        <span class="stat-value">${formula.stamina_cost}</span>
                    </div>
                </div>
            </div>

            ${costs.length > 0 ? `
                <div class="formula-costs">
                    <h4>필요 자원</h4>
                    <div class="cost-list">
                        ${costs.map(([resourceId, amount]) => {
        const resource = state.resourceData[resourceId];
        const resourceName = resource?.name || `Resource #${resourceId}`;
        const resourceIcon = resource?.icon ? `${DATA_FOR_TOY_BASE}/island/islandprops/${resource.icon.split('/').pop()}.webp` : '';
        return `
                            <div class="cost-item">
                                <div class="cost-resource-display">
                                    ${resourceIcon ? `<img src="${resourceIcon}" alt="${resourceName}" class="cost-resource-icon">` : '<span class="material-symbols-outlined cost-resource-icon">inventory_2</span>'}
                                    <span class="cost-resource-name">${resourceName}</span>
                                </div>
                                <span class="cost-amount">×${amount}</span>
                            </div>
                        `;
    }).join('')}
                    </div>
                </div>
            ` : ''}
        </div>
    `;
}

function calculateResourceTotals(techs) {
    const totals = {};

    techs.forEach(tech => {
        const isCompleted = !!state.completedTechs[tech.id];
        if (isCompleted !== state.showCheckedTotals) return;

        if (tech.formula_id && tech.formula_id.cost) {
            tech.formula_id.cost.forEach(([resourceId, amount]) => {
                totals[resourceId] = (totals[resourceId] || 0) + amount;
            });
        }
    });

    return totals;
}

function renderResourceTotalsContainer(techs) {
    const resourceContainer = document.getElementById('tech-resource-totals');
    if (!resourceContainer) {
        console.warn('[Island Technology] Resource totals container not found');
        return;
    }

    resourceContainer.innerHTML = renderResourceTotals(techs);

    const toggleBtn = resourceContainer.querySelector('.resource-totals-mode-toggle');
    if (toggleBtn) {
        toggleBtn.addEventListener('click', () => {
            state.showCheckedTotals = !state.showCheckedTotals;
            renderResourceTotalsContainer(techs);
        });
    }
}

function renderResourceTotals(techs) {
    const totals = calculateResourceTotals(techs);
    const resourceEntries = Object.entries(totals);
    const titleText = state.showCheckedTotals
        ? '체크한 연구 자원 총합'
        : '체크 안된 (미완료) 연구 자원 총합';
    const toggleLabel = state.showCheckedTotals
        ? '자원 계산 방식 : 체크 기준'
        : '자원 계산 방식 : 체크 안된 기준';
    const toggleIcon = state.showCheckedTotals ? 'check_circle' : 'pending';
    const emptyMessage = state.showCheckedTotals
        ? '체크한 연구가 없습니다.'
        : '모든 기술이 완료되었습니다!';

    const toggleBtnHtml = `
        <button class="btn btn-secondary resource-totals-mode-toggle">
            <span class="material-symbols-outlined">${toggleIcon}</span>
            ${toggleLabel}
        </button>`;

    if (resourceEntries.length === 0) {
        return `
            <div class="resource-totals-container" id="resource-totals">
                <div class="resource-totals-header">
                    <h3 class="resource-totals-title">
                        <span class="material-symbols-outlined">inventory_2</span>
                        ${titleText}
                        ${toggleBtnHtml}
                    </h3>
                </div>
                <p class="resource-totals-empty">${emptyMessage}</p>
            </div>
        `;
    }

    const completedCount = techs.filter(t => state.completedTechs[t.id]).length;
    const totalCount = techs.length;
    const progressPercent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

    return `
        <div class="resource-totals-container" id="resource-totals">
            <div class="resource-totals-header">
                <h3 class="resource-totals-title">
                    <span class="material-symbols-outlined">inventory_2</span>
                    ${titleText}
                    ${toggleBtnHtml}
                </h3>
                <div class="tech-progress">
                    <span class="tech-progress-text">${completedCount} / ${totalCount} 완료</span>
                    <div class="tech-progress-bar">
                        <div class="tech-progress-fill" style="width: ${progressPercent}%"></div>
                    </div>
                </div>
            </div>
            <div class="resource-totals-grid card-grid">
                ${resourceEntries.map(([resourceId, amount]) => {
        const resourceName = state.resourceData[resourceId]?.name || `Resource #${resourceId}`;
        const resourceIcon = state.resourceData[resourceId]?.icon || 'help';
        return `
                        <div class="resource-total-item">
                            <div class="resource-total-icon">
                                <img src="${DATA_FOR_TOY_BASE}/island/islandprops/${resourceIcon.split('/').pop()}.webp" alt="${resourceName}" />
                            </div>
                            <div class="resource-total-info">
                                <span class="resource-total-name">${resourceName}</span>
                                <span class="resource-total-amount">${amount.toLocaleString()}</span>
                            </div>
                        </div>
                    `;
    }).join('')}
            </div>
        </div>
    `;
}

let questTab = null;

async function loadQuestTab() {
    await window.IslandEngine.loadModule('quests');
    questTab = await import('./island.quest.engine.js');
}

async function navigateToQuest(questId) {
    if (!window.IslandEngine?.activateTab) return;

    await window.IslandEngine.activateTab('quests');
    await loadQuestTab();
    questTab.selectQuest(questId);
}

window.TechnologyModule = {
    init,
    filterByCategory,
    selectTechnology,
    navigateToQuest,
    state: () => state
};

export { init, filterByCategory, selectTechnology, navigateToQuest };
