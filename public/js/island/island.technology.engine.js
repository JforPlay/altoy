import {
    fetchJSON, loadPageData, renderStatus, formatTime, getStorageItem, setStorageItem, showToast, debounce, createImg,
    escapeHtml, dataForToyUrl
} from '../utils.js';
import { itemImg, glyphTile, renderFacts, section } from './island.ui.js';
import {
    TECH_CATEGORIES, indexTechs, missingBefore, techStatus, filterTechs, resourceTotals, layoutTree
} from './island.technology.model.js';

'use strict';

const COMPLETION_KEY = 'island-tech-completion';

/** The game has no icon for 본부 인증: it borrows the one of its first tech. */
const CATEGORY_ICONS = {
    1: '', 2: 'tech_type_gather', 3: 'tech_type_plant', 4: 'tech_type_feed', 5: 'tech_type_cook', 6: 'tech_type_mechine'
};

const state = {
    byId: new Map(),
    techs: [],
    items: {},
    done: {},         // { [techId]: true }
    lastCheck: null,  // what the latest check marked, so that pressing it again takes all of it back
    selectedId: null,
    category: 'all',
    status: 'all',
    query: '',
    showSpent: false
};

let questTab = null;

const byId = (id) => document.getElementById(id);

async function init(sharedData) {
    const data = await loadPageData(() => fetchJSON('data/island/technology.json'), byId('tech-tree'), {
        loadingMessage: '기술 불러오는 중...',
        errorMessage: '기술 데이터를 불러오지 못했습니다.',
        contextLabel: '[Technology Module]'
    });
    if (!data) return;

    state.items = sharedData?.items || {};
    state.byId = indexTechs(data);
    state.techs = [...state.byId.values()].sort((a, b) => a.tech_belong - b.tech_belong || a.id - b.id);
    state.done = loadDone();

    byId('tech-category').innerHTML = [['all', '전체 기술'], ...Object.entries(TECH_CATEGORIES)]
        .map(([id, name]) => `<option value="${id}">${name}</option>`).join('');
    renderTree();
    renderTotals();
    setupEventListeners();
}

function loadDone() {
    try {
        const saved = JSON.parse(getStorageItem(COMPLETION_KEY, '{}'));
        return Object.fromEntries(Object.entries(saved || {}).filter(([, isDone]) => isDone));
    } catch (error) {
        console.warn('[Technology Module] Could not read the saved techs:', error);
        return {};
    }
}

function setupEventListeners() {
    byId('tab-technology').addEventListener('click', (e) => {
        const target = e.target.closest('[data-toggle-id], [data-tech-id], [data-quest-id], [data-tech-action], [data-tech-panel]');
        if (!target) return;
        const { toggleId, techId, questId, techAction, techPanel } = target.dataset;
        if (toggleId) toggleDone(Number(toggleId));
        else if (questId) openQuest(questId);
        else if (techPanel) showPanel(techPanel);
        else if (techAction === 'close') {
            const node = nodeOf(state.selectedId);
            selectTech(null);
            node.querySelector('.tech-open').focus({ preventScroll: true });
        } else if (techAction === 'totals') {
            state.showSpent = !state.showSpent;
            renderTotals();
            byId('tech-totals').querySelector('.is-active').focus();
        } else if (techId) {
            selectTech(Number(techId));
            // The detail is far from the node in the tab order, and a link inside it is gone with the old detail.
            if (e.detail === 0 || !target.isConnected) {
                byId('tech-detail').querySelector('.isl-title').focus({ preventScroll: true });
            }
        }
    });

    const search = byId('tech-search');
    const applyFilter = () => {
        state.category = byId('tech-category').value;
        state.status = byId('tech-status').value;
        state.query = search.value;
        paintTree();
        renderTotals();
        showMatches();
    };
    byId('tech-category').addEventListener('change', applyFilter);
    byId('tech-status').addEventListener('change', applyFilter);
    search.addEventListener('input', debounce(applyFilter, 300));
    search.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        search.value = '';
        applyFilter();
    });

    setupTreePan();

    // Another tab, or a Drive download in this one: the next check would write the old state over it.
    window.addEventListener('storage', (e) => {
        if (e.key !== COMPLETION_KEY) return;
        state.done = loadDone();
        state.lastCheck = null;
        renderProgress();
    });
}

/** Drag with the mouse; a finger scrolls a tree by itself. */
function setupTreePan() {
    byId('tech-tree').addEventListener('pointerdown', (e) => {
        const tree = e.target.closest('.tech-scroll');
        if (!tree || e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('button')) return;
        const start = e.clientX + tree.scrollLeft;
        const pan = (move) => { tree.scrollLeft = start - move.clientX; };
        tree.setPointerCapture(e.pointerId);
        tree.addEventListener('pointermove', pan);
        tree.addEventListener('lostpointercapture', () => tree.removeEventListener('pointermove', pan), { once: true });
    });
}

/** Checking a tech checks what it needs too: nobody has a tech without its requirements. */
function toggleDone(id) {
    const tech = state.byId.get(id);
    if (state.done[id]) {
        const taken = state.lastCheck?.[0] === id ? state.lastCheck : [id];
        taken.forEach(each => delete state.done[each]);
        state.lastCheck = null;
    } else {
        const missing = missingBefore(tech, state.byId, state.done);
        state.lastCheck = [id, ...missing];
        state.lastCheck.forEach(each => { state.done[each] = true; });
        if (missing.length) {
            showToast(`선행 기술 ${missing.length}개도 완료로 표시했습니다. 다시 누르면 함께 취소됩니다.`, 'success', 5000);
        }
    }
    setStorageItem(COMPLETION_KEY, JSON.stringify(state.done));
    renderProgress();
}

function renderProgress() {
    paintTree();
    renderTotals();
    if (state.selectedId) paintDetail();
}

const nodeOf = (id) => byId('tech-tree').querySelector(`.tech-node[data-id="${id}"]`);

function selectTech(id) {
    const node = nodeOf(id ?? state.selectedId);
    if (id && node.closest('.tech-group').hidden) clearFilters();
    const before = node.getBoundingClientRect().top;

    state.selectedId = id;
    renderDetail();
    showPanel(id ? 'detail' : 'totals');
    byId('tech-tree').querySelectorAll('.tech-node').forEach(markSelected);

    // On a narrow screen the detail sits under its category, so opening or closing one moves the trees below it.
    window.scrollBy({ top: node.getBoundingClientRect().top - before, behavior: 'instant' });
    if (id) reveal(node);
}

/** Beside the trees there is room for one of the two. In one column both show, whatever this says. */
function showPanel(name) {
    const side = byId('tech-side');
    side.dataset.panel = name;
    side.scrollTop = 0;
    side.querySelectorAll('[data-tech-panel]').forEach(tab => {
        tab.setAttribute('aria-pressed', String(tab.dataset.techPanel === name));
        tab.disabled = tab.dataset.techPanel === 'detail' && !state.selectedId;
    });
}

function clearFilters() {
    Object.assign(state, { category: 'all', status: 'all', query: '' });
    byId('tech-category').value = 'all';
    byId('tech-status').value = 'all';
    byId('tech-search').value = '';
    paintTree();
    renderTotals();
}

function reveal(node) {
    const tree = node.closest('.tech-scroll');
    const isInside = node.offsetLeft >= tree.scrollLeft
        && node.offsetLeft + node.offsetWidth <= tree.scrollLeft + tree.clientWidth;
    if (!isInside) tree.scrollLeft = node.offsetLeft - (tree.clientWidth - node.offsetWidth) / 2;
    for (const element of [node, ...byId('tech-side').querySelectorAll('.tech-side-head, .isl-head')]) {
        element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    }
}

/** A filter only dims the rest of a tree, so the first match can be far to the right. */
function showMatches() {
    if (state.status === 'all' && !state.query.trim()) return;
    document.querySelectorAll('.tech-group:not([hidden]) .tech-scroll').forEach(tree => {
        tree.scrollLeft = Math.min(...[...tree.querySelectorAll('.tech-node:not(.is-filtered)')].map(node => node.offsetLeft));
    });
}

const techArt = (icon, category, className) =>
    `<span class="tech-icon ${className}" data-category="${category}">${createImg(dataForToyUrl(`island/islandtechnology/${icon}.webp`), '')}</span>`;

const techImg = (tech, className) => techArt(tech.tech_icon, tech.tech_belong, className);

/** `order` puts the open tech under its category when the page is one column. */
function renderTree() {
    byId('tech-tree').innerHTML = Object.entries(TECH_CATEGORIES).map(([id, name]) => {
        const techs = filterTechs(state.techs, { category: id });
        const { width, height, nodes, lines } = layoutTree(techs);
        return `
            <section class="isl-group tech-group" data-category="${id}" style="order:${id * 2}" aria-label="${name}">
                <header class="isl-group-head tech-group-head">
                    ${techArt(CATEGORY_ICONS[id] || techs[0].tech_icon, id, '')}
                    <h3 class="isl-title">${name}</h3>
                    <span class="tech-group-count"></span>
                    <div class="tech-bar" aria-hidden="true"></div>
                </header>
                <div class="tech-scroll scroll-styled">
                    <div class="tech-canvas" style="width:${width}px;height:${height}px">
                        <svg width="${width}" height="${height}" aria-hidden="true">
                            ${lines.map(({ from, path }) => `<path d="${path}" data-from="${from}"/>`).join('')}
                        </svg>
                        ${nodes.map(({ tech, x, y }) => `
                            <div class="tech-node" data-id="${tech.id}" style="left:${x}px;top:${y}px">
                                ${techImg(tech, '')}
                                <button type="button" class="tech-open" data-tech-id="${tech.id}">${escapeHtml(tech.tech_name)}</button>
                                <button type="button" class="tech-check" role="checkbox" data-toggle-id="${tech.id}" aria-label="${escapeHtml(tech.tech_name)} 완료">
                                    <span class="material-symbols-outlined" aria-hidden="true"></span>
                                </button>
                            </div>
                        `).join('')}
                    </div>
                </div>
            </section>
        `;
    }).join('') + '<div id="tech-empty" hidden></div>';
    renderStatus(byId('tech-empty'), '해당하는 기술이 없습니다', 'empty', { icon: 'search_off' });
    paintTree();
}

/** Everything in the trees that changes: progress, what is locked, selected or filtered out. */
function paintTree() {
    const tree = byId('tech-tree');
    const matches = new Set(filterTechs(state.techs, state).map(tech => tech.id));
    byId('tech-count').textContent = `기술 ${matches.size}개`;
    byId('tech-empty').hidden = matches.size > 0;

    tree.querySelectorAll('.tech-node').forEach(node => {
        const tech = state.byId.get(Number(node.dataset.id));
        node.dataset.status = techStatus(tech, state.done);
        node.classList.toggle('is-filtered', !matches.has(tech.id));
        markSelected(node);
        paintCheck(node.querySelector('.tech-check'), tech.id);
    });
    tree.querySelectorAll('path').forEach(line => line.classList.toggle('is-done', Boolean(state.done[line.dataset.from])));
    tree.querySelectorAll('.tech-group').forEach(group => {
        const techs = filterTechs(state.techs, { category: group.dataset.category });
        const doneCount = techs.filter(tech => state.done[tech.id]).length;
        group.hidden = !techs.some(tech => matches.has(tech.id));
        group.querySelector('.tech-group-count').innerHTML = `<b>${doneCount}</b> / ${techs.length}`;
        group.querySelector('.tech-bar').style.setProperty('--progress', doneCount / techs.length);
    });
}

function markSelected(node) {
    node.classList.toggle('active', Number(node.dataset.id) === state.selectedId);
}

function paintCheck(button, id) {
    const isDone = Boolean(state.done[id]);
    button.setAttribute('aria-checked', String(isDone));
    button.querySelector('.material-symbols-outlined').textContent = isDone ? 'check_circle' : 'radio_button_unchecked';
}

function techLink(id, category) {
    const tech = state.byId.get(id);
    return `
        <button type="button" class="chain-link" data-tech-id="${id}">
            ${techImg(tech, 'item-frame')}
            <span class="chain-link-text">
                <span class="chain-link-name">${escapeHtml(tech.tech_name)}</span>
                <span class="chain-link-to">Lv.${tech.island_level}${tech.tech_belong === category ? '' : ` · ${TECH_CATEGORIES[tech.tech_belong]}`}</span>
            </span>
            <span class="chain-link-rt" data-link-state="${id}"></span>
        </button>
    `;
}

function questLink(id) {
    return `
        <button type="button" class="chain-link" data-quest-id="${id}">
            ${glyphTile('task_alt', 'item-frame')}
            <span class="chain-link-text">
                <span class="chain-link-name">${escapeHtml(questTab?.getQuestName(id) || '퀘스트')}</span>
                <span class="chain-link-to">퀘스트</span>
            </span>
            <span class="chain-link-rt"><span class="material-symbols-outlined" aria-hidden="true">chevron_right</span></span>
        </button>
    `;
}

const itemNodes = (entries) => entries.map(([id, amount]) => `
    <div class="isl-node-item" title="${escapeHtml(state.items[id]?.name)}">
        ${itemImg(state.items[id])}
        <div class="isl-node-stack">
            <div class="isl-node-qty">×${amount.toLocaleString()}</div>
            <div class="isl-node-name">${escapeHtml(state.items[id]?.name || `아이템 ${id}`)}</div>
        </div>
    </div>
`).join('');

/** The game marks places and names with a colour tag. */
const markedText = (text) => escapeHtml(text).replace(/&lt;color=.*?&gt;/g, '<b>').replace(/&lt;\/color&gt;/g, '</b>');

function renderDetail() {
    const container = byId('tech-detail');
    const tech = state.byId.get(state.selectedId);
    container.hidden = !tech;
    if (!tech) return;
    container.style.order = tech.tech_belong * 2 + 1;

    const { workload, ship_exp: exp, stamina_cost: stamina } = tech.formula_id;
    const needs = tech.needs.map(id => techLink(id, tech.tech_belong)).join('') + tech.quests.map(questLink).join('');
    container.innerHTML = `
        <header class="isl-head">
            ${techImg(tech, 'isl-head-art')}
            <div class="isl-headline">
                <h3 class="isl-title" tabindex="-1">${escapeHtml(tech.tech_name)}</h3>
                <p class="isl-facts">${renderFacts([
        TECH_CATEGORIES[tech.tech_belong], `아일랜드 <b>Lv.${tech.island_level}</b>`, `<b>${formatTime(workload)}</b>`,
        `<b>${exp}</b> EXP`, `스태미나 <b>${stamina}</b>`
    ])}</p>
            </div>
            <button type="button" class="btn btn-ghost btn-icon" data-tech-action="close" aria-label="닫기">
                <span class="material-symbols-outlined">close</span>
            </button>
        </header>
        <p class="isl-desc">${escapeHtml(tech.tech_desc)}</p>
        <button type="button" class="btn btn-outline tech-check tech-check-wide" role="checkbox" data-toggle-id="${tech.id}">
            <span class="material-symbols-outlined" aria-hidden="true"></span><span></span>
        </button>
        ${section('연구 비용', `<div class="isl-node">${itemNodes(tech.cost)}</div>`)}
        ${needs ? section('선행 조건', needs) : ''}
        ${tech.leadsTo.length ? section('다음 기술', tech.leadsTo.map(id => techLink(id, tech.tech_belong)).join('')) : ''}
        ${tech.complete_tips ? section('완료하면', `<p class="isl-desc tech-tip">${markedText(tech.complete_tips)}</p>`) : ''}
    `;
    paintDetail();

    // Quest names are in the quest tab's data; fill them in once it is there.
    if (tech.quests.length && !questTab) {
        loadQuestTab().then(() => {
            if (state.selectedId === tech.id) renderDetail();
        });
    }
}

function paintDetail() {
    const container = byId('tech-detail');
    const button = container.querySelector('.tech-check');
    paintCheck(button, state.selectedId);
    const missing = missingBefore(state.byId.get(state.selectedId), state.byId, state.done).length;
    button.lastElementChild.textContent = state.done[state.selectedId]
        ? '완료한 기술'
        : `완료로 표시${missing ? ` (선행 ${missing}개 포함)` : ''}`;
    container.querySelectorAll('[data-link-state]').forEach(element => {
        element.innerHTML = state.done[element.dataset.linkState]
            ? '<span class="material-symbols-outlined tech-done" aria-label="완료">check_circle</span>'
            : '<span class="material-symbols-outlined" aria-hidden="true">chevron_right</span>';
    });
}

function renderTotals() {
    const techs = filterTechs(state.techs, { category: state.category });
    const doneCount = techs.filter(tech => state.done[tech.id]).length;
    const totals = resourceTotals(techs, state.done, state.showSpent);
    const choice = (label, isSpent) => {
        const isOn = state.showSpent === isSpent;
        return `<button type="button" class="btn btn-outline btn-sm ${isOn ? 'is-active' : ''}" aria-pressed="${isOn}" ${isOn ? '' : 'data-tech-action="totals"'}>${label}</button>`;
    };
    const name = TECH_CATEGORIES[state.category] || '전체 기술';
    const facts = `<p class="isl-facts">${renderFacts([`완료 <b>${doneCount}</b> / ${techs.length}`])}</p>`;
    const bar = `<div class="tech-bar" style="--progress:${doneCount / techs.length}" aria-hidden="true"></div>`;
    // Over the tabs when the panel is beside the trees, over the totals in one column.
    byId('tech-progress').innerHTML = `<h3 class="isl-title">${name}</h3>${facts}${bar}`;
    byId('tech-totals').innerHTML = `
        <header class="tech-totals-head">
            <div class="isl-headline">
                <h3 class="isl-title">${name} 연구 자원</h3>
                ${facts}
            </div>
            <div class="btn-group" role="group" aria-label="자원 계산 기준">
                ${choice('남은 자원', false)}${choice('사용한 자원', true)}
            </div>
        </header>
        ${bar}
        ${totals.length
        ? `<div class="tech-resources">${itemNodes(totals)}</div>`
        : `<p class="isl-desc">${state.showSpent ? '아직 완료로 표시한 기술이 없습니다.' : '모든 기술을 완료했습니다!'}</p>`}
    `;
}

async function loadQuestTab() {
    await window.IslandEngine.loadModule('quests');
    questTab = await import('./island.quest.engine.js');
}

async function openQuest(id) {
    await window.IslandEngine.activateTab('quests');
    await loadQuestTab();
    questTab.selectQuest(id);
}

export { init };
