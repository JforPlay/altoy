import {
    fetchJSON, loadPageData, renderStatus, renderInBatches, debounce, escapeHtml, dataForToyUrl
} from '../utils.js';
import { itemFrame, glyphTile, renderFacts, section } from './island.ui.js';
import {
    QUEST_TYPES, questType, plainText, questRewards, questGoal, questConditions,
    questStatus, questPeriod, questSeries, filterQuests
} from './island.quest.model.js';

'use strict';

const BATCH = 60;

const state = {
    quests: [],
    byId: new Map(),
    items: {},
    type: 'all',
    query: '',
    visible: [],
    selectedId: null
};

async function init(sharedData) {
    const data = await loadPageData(
        () => fetchJSON('data/island/tasks.json'),
        document.getElementById('quest-list'),
        {
            loadingMessage: '퀘스트를 불러오는 중...',
            errorMessage: '퀘스트 데이터를 불러오지 못했습니다.',
            contextLabel: '[Quest Module]'
        }
    );
    if (!data) return;

    state.items = sharedData?.items || {};
    state.quests = Object.values(data);
    state.byId = new Map(state.quests.map(quest => [String(quest.id), quest]));

    renderTypeOptions();
    renderList();
    setupEventListeners();
}

function setupEventListeners() {
    document.getElementById('quest-type-select')?.addEventListener('change', (e) => {
        state.type = e.target.value;
        renderList();
    });

    document.getElementById('quest-search')?.addEventListener('input', debounce((e) => {
        state.query = e.target.value;
        renderList();
    }, 300));

    document.getElementById('quest-list')?.addEventListener('click', (e) => {
        const row = e.target.closest('.isl-row');
        if (row) showQuest(row.dataset.questId);
    });

    document.getElementById('quest-detail')?.addEventListener('click', (e) => {
        const link = e.target.closest('[data-quest-id]');
        if (!link) return;
        selectQuest(link.dataset.questId);
        // The clicked link is gone with the old detail.
        document.querySelector('#quest-detail .isl-title')?.focus();
    });
}

function renderTypeOptions() {
    const select = document.getElementById('quest-type-select');
    if (!select) return;

    const options = Object.entries(QUEST_TYPES)
        .map(([type, { name }]) => [type, name, state.quests.filter(quest => String(quest.type) === type).length])
        .filter(([, , count]) => count > 0);
    select.innerHTML = [['all', '전체 퀘스트', state.quests.length], ...options]
        .map(([type, name, count]) => `<option value="${type}">${escapeHtml(name)} (${count})</option>`)
        .join('');
}

function statusBadge(quest) {
    const status = questStatus(quest.unlock_time, Date.now());
    if (!status) return '';
    const cls = status.isLive ? 'badge--success season-badge--current' : 'badge--neutral season-badge--past';
    return `<span class="badge season-badge ${cls}"><span class="season-badge__dot"></span>${status.label}</span>`;
}

function typeGlyph(quest, className) {
    return `<span class="quest-type" data-type="${Number(quest.type)}">${glyphTile(questType(quest.type).icon, className)}</span>`;
}

/** `revealId` makes the first batch long enough to hold that quest. */
function renderList(revealId = null) {
    const list = document.getElementById('quest-list');
    if (!list) return;

    state.visible = filterQuests(state.quests, state);
    const count = document.getElementById('quest-count');
    if (count) count.textContent = `퀘스트 ${state.visible.length}개`;

    if (state.visible.length === 0) {
        renderStatus(list, '검색 결과가 없습니다', 'empty', { icon: 'search_off' });
        return;
    }

    list.scrollTop = 0;
    const revealIndex = state.visible.findIndex(quest => String(quest.id) === revealId);
    renderInBatches(list, state.visible, quest => list.append(createRow(quest)), {
        root: list,
        batch: Math.max(BATCH, revealIndex + 10)
    });
}

function createRow(quest) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'isl-row';
    row.dataset.questId = quest.id;
    markSelected(row);
    row.innerHTML = `
        ${typeGlyph(quest, 'isl-row-icon')}
        <span class="isl-row-name">${escapeHtml(quest.name)}</span>
        <span class="isl-row-meta">
            <span class="quest-row-sub">${escapeHtml(questPeriod(quest.unlock_time) || plainText(quest.series_name) || questType(quest.type).name)}</span>
            ${statusBadge(quest)}
        </span>
    `;
    return row;
}

function markSelected(row) {
    const isSelected = row.dataset.questId === state.selectedId;
    row.classList.toggle('active', isSelected);
    row.setAttribute('aria-pressed', String(isSelected));
}

function showQuest(questId) {
    const quest = state.byId.get(questId);
    if (!quest) return;

    state.selectedId = questId;
    document.querySelectorAll('#quest-list .isl-row').forEach(markSelected);
    renderDetail(quest);
}

/** Opens a quest from outside the list: clears a filter that hides it and scrolls the list to its row. */
function selectQuest(questId) {
    const id = String(questId);
    if (!state.byId.has(id)) {
        console.warn(`[Quest Module] Quest not found: ${id}`);
        return;
    }

    state.selectedId = id;
    if (!state.visible.some(quest => String(quest.id) === id)) {
        state.type = 'all';
        state.query = '';
        document.getElementById('quest-type-select').value = 'all';
        document.getElementById('quest-search').value = '';
    }
    renderList(id);
    showQuest(id);

    // Not scrollIntoView: on a phone it would also move the page away from the detail.
    const list = document.getElementById('quest-list');
    const row = list?.querySelector(`.isl-row[data-quest-id="${id}"]`);
    if (row) {
        list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top
            - (list.clientHeight - row.offsetHeight) / 2;
    }
}

function getQuestName(questId) {
    return state.byId.get(String(questId))?.name || null;
}

function renderNode({ name, icon, rarity, count }) {
    return `
        <div class="isl-node-item">
            ${icon ? itemFrame(dataForToyUrl(`${icon}.webp`), name, rarity) : glyphTile('lock_open', 'item-frame')}
            <div class="isl-node-stack">
                ${count ? `<div class="isl-node-qty">×${count.toLocaleString()}</div>` : ''}
                <div class="isl-node-name">${escapeHtml(name)}</div>
            </div>
        </div>
    `;
}

function renderNodes(nodes) {
    return `<div class="isl-node">${nodes.map(renderNode).join('')}</div>`;
}

function renderGoal({ name, amount, items }) {
    const single = items.length === 1 ? items[0] : null;
    return `
        <div class="chain-link">
            ${single?.icon
        ? itemFrame(dataForToyUrl(`${single.icon}.webp`), single.name, single.rarity)
        : glyphTile('flag', 'item-frame')}
            <span class="chain-link-text"><span class="chain-link-name">${escapeHtml(name)}</span></span>
            <span class="chain-link-rt"><b>${amount}</b></span>
        </div>
        ${items.length > 1 ? renderNodes(items) : ''}
    `;
}

function renderCondition(condition) {
    if (condition.kind === 'quest') {
        const { quest } = condition;
        return `
            <button class="chain-link" type="button" data-quest-id="${escapeHtml(quest.id)}">
                ${typeGlyph(quest, 'item-frame')}
                <span class="chain-link-text">
                    <span class="chain-link-name">${escapeHtml(quest.name)}</span>
                    <span class="chain-link-to">${escapeHtml(questSeries(quest) || questType(quest.type).name)}</span>
                </span>
                <span class="chain-link-rt"><span class="material-symbols-outlined" aria-hidden="true">chevron_right</span></span>
            </button>
        `;
    }
    const isAbility = condition.kind === 'ability';
    return `
        <div class="chain-link">
            ${glyphTile(isAbility ? 'lock_open' : 'inventory_2', 'item-frame')}
            <span class="chain-link-text">
                <span class="chain-link-name">${isAbility ? `「${escapeHtml(condition.name)}」 해금` : '다음 중 하나 보유'}</span>
            </span>
        </div>
        ${isAbility ? '' : renderNodes(condition.items)}
    `;
}

function renderDetail(quest) {
    const container = document.getElementById('quest-detail');
    if (!container) return;

    const rewards = questRewards(quest, state.items);
    const goal = questGoal(quest, state.items);
    const conditions = questConditions(quest, state.byId, state.items);
    const facts = [questType(quest.type).name, questSeries(quest), questPeriod(quest.unlock_time)]
        .filter(Boolean)
        .map(escapeHtml);

    container.innerHTML = `
        <header class="isl-head">
            ${typeGlyph(quest, 'isl-head-art')}
            <div class="isl-headline">
                <h3 class="isl-title" tabindex="-1">${escapeHtml(quest.name)}</h3>
                <p class="isl-facts">${renderFacts(facts, statusBadge(quest))}</p>
            </div>
        </header>
        ${quest.task_desc ? `<p class="quest-desc">${escapeHtml(plainText(quest.task_desc))}</p>` : ''}
        ${rewards.length ? section('보상', renderNodes(rewards)) : ''}
        ${goal ? section('목표', renderGoal(goal)) : ''}
        ${conditions.length
        ? section(conditions.length > 1 ? '선행 조건 (모두 충족)' : '선행 조건', conditions.map(renderCondition).join(''))
        : ''}
    `;
}

export { init, selectQuest, getQuestName };
