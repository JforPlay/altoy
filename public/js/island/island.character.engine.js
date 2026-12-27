import { fetchJSON, loadPageData, renderStatus, createImg, debounce, escapeHtml, dataForToyUrl } from '../utils.js';
import { itemImg, glyphTile, renderFacts, section, statusBadge } from './island.ui.js';
import {
    SOURCE_TYPES, characterSource, filterCharacters, limitBreakAt, statAt, powerAt, enhancementBonus, rankOf
} from './island.character.model.js';

'use strict';

const ATTRIBUTES = { 1: '재배', 2: '채집', 3: '사육', 4: '요리', 5: '경영', 6: '제조' };
const ENHANCEMENTS = ['강화 없음', '1차 강화', '2차 강화'];
const MAX_LEVEL = 50;

/** The level, enhancement and skill level stay when another character opens, so two can be compared. */
const state = {
    characters: [],
    items: {},
    ranks: {},
    levels: {},
    source: 'all',
    query: '',
    selected: null,
    level: 1,
    enhancement: 0,
    skillLevel: 1
};

const byId = (id) => document.getElementById(id);

async function init(sharedData) {
    const data = await loadPageData(
        () => Promise.all([
            fetchJSON('data/island/characters.json'),
            fetchJSON('data/island/island_chara_att.json'),
            fetchJSON('data/island/island_chara_level.json')
        ]),
        byId('character-list'),
        {
            loadingMessage: '함순이 불러오는 중...',
            errorMessage: '함순이 데이터를 불러오지 못했습니다.',
            contextLabel: '[Character Module]'
        }
    );
    if (!data) return;

    const [characters, ranks, levels] = data;
    const now = Date.now();
    state.items = sharedData?.items || {};
    state.ranks = ranks;
    state.levels = levels;
    state.characters = Object.values(characters)
        .map(char => ({ ...char, source: characterSource(char, state.items, sharedData?.seasons, now) }));

    renderSourceOptions();
    renderList();
    setupEventListeners();
}

function setupEventListeners() {
    const search = byId('character-search');
    const applySearch = () => {
        state.query = search.value;
        renderList();
    };
    search.addEventListener('input', debounce(applySearch, 300));
    search.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        search.value = '';
        applySearch();
    });

    byId('character-source-select').addEventListener('change', (e) => {
        state.source = e.target.value;
        renderList();
    });

    byId('character-list').addEventListener('click', (e) => {
        const row = e.target.closest('.isl-row');
        if (row) selectCharacter(row.dataset.charId);
    });

    const detail = byId('character-detail');
    detail.addEventListener('input', (e) => {
        if (e.target.id !== 'character-level') return;
        state.level = Number(e.target.value);
        updateStats();
    });
    detail.addEventListener('click', (e) => {
        const button = e.target.closest('button');
        if (!button) return;
        if (button.dataset.questId) {
            openQuest(button.dataset.questId);
        } else if (button.dataset.enhancement) {
            state.enhancement = Number(button.dataset.enhancement);
            updateStats();
        } else if (button.dataset.skillLevel) {
            state.skillLevel = Number(button.dataset.skillLevel);
            updateSkill();
        }
    });
}

async function openQuest(questId) {
    await window.IslandEngine.activateTab('quests');
    const { selectQuest } = await import('./island.quest.engine.js');
    selectQuest(questId);
}

function renderSourceOptions() {
    const options = Object.entries(SOURCE_TYPES)
        .map(([type, { name }]) => [type, name, filterCharacters(state.characters, { source: type }).length])
        .filter(([, , count]) => count > 0);
    byId('character-source-select').innerHTML = [['all', '전체 획득처', state.characters.length], ...options]
        .map(([type, name, count]) => `<option value="${type}">${escapeHtml(name)} (${count})</option>`)
        .join('');
}

function renderList() {
    const list = byId('character-list');
    const visible = filterCharacters(state.characters, state);
    byId('character-count').textContent = `함순이 ${visible.length}명`;

    if (visible.length === 0) {
        renderStatus(list, '검색 결과가 없습니다', 'empty', { icon: 'search_off' });
        return;
    }
    list.innerHTML = visible.map(renderRow).join('');
    list.scrollTop = 0;
    markSelected();
}

function renderRow(char) {
    const { source } = char;
    return `
        <button class="isl-row" type="button" data-char-id="${char.id}">
            <span class="isl-row-icon character-portrait">
                ${char.chara_pic_code ? createImg(dataForToyUrl(`island/islandshipicon/${char.chara_pic_code}.webp`), '', { onFail: 'hide' }) : ''}
            </span>
            <span class="isl-row-name">${escapeHtml(char.name)}</span>
            <span class="isl-row-meta">
                ${source ? `
                    <span class="isl-row-stat character-source" data-source="${source.type}">
                        <span class="material-symbols-outlined" aria-hidden="true">${source.icon}</span>${source.name}
                    </span>
                    <span class="isl-row-sub">${escapeHtml(source.note)}</span>
                    ${statusBadge(source.status)}
                ` : `행동력 ${char.power}`}
            </span>
        </button>
    `;
}

function markSelected() {
    byId('character-list').querySelectorAll('.isl-row').forEach(row => {
        const isSelected = row.dataset.charId === String(state.selected?.id);
        row.classList.toggle('active', isSelected);
        row.setAttribute('aria-pressed', String(isSelected));
    });
}

function selectCharacter(charId) {
    state.selected = state.characters.find(char => String(char.id) === charId) || null;
    if (!state.selected) return;
    markSelected();
    renderDetail(state.selected);
}

function renderDetail(char) {
    byId('character-detail').innerHTML = `
        <header class="isl-head">
            <span class="isl-head-art character-art">
                ${char.unit_id ? createImg(dataForToyUrl(`island/islandcharicon/${char.unit_id}.webp`), char.name, { onFail: 'hide' }) : ''}
            </span>
            <div class="isl-headline">
                <h3 class="isl-title">${escapeHtml(char.name)}</h3>
                <p class="isl-facts">${renderFacts(['행동력 <b id="character-power"></b>', `회복 <b>${char.power_recover}</b>`])}</p>
            </div>
        </header>
        ${char.source ? section('획득 방법', renderSource(char.source)) : ''}
        ${section('스탯', renderStats())}
        ${char.skill_id?.name ? section('스킬', renderSkill(char.skill_id)) : ''}
        ${char.skin?.length ? section('스킨', `<ul class="character-skins">${char.skin.map(renderSkin).join('')}</ul>`) : ''}
    `;
    updateStats();
    updateSkill();
}

function renderSource(source) {
    const tag = source.quest ? 'button' : 'div';
    const right = [
        source.price ? `<span><b>${source.price.toLocaleString()}</b> ${escapeHtml(state.items[1]?.name || '')}</span>` : '',
        statusBadge(source.status),
        source.quest ? '<span class="material-symbols-outlined" aria-hidden="true">chevron_right</span>' : ''
    ].join('');
    return `
        <${tag} class="chain-link" ${source.quest ? `type="button" data-quest-id="${source.quest}"` : ''}>
            <span class="character-source" data-source="${source.type}">${glyphTile(source.icon, 'item-frame')}</span>
            <span class="chain-link-text">
                <span class="chain-link-name">${source.name}</span>
                <span class="chain-link-to">${[source.note, source.period].filter(Boolean).map(escapeHtml).join(' · ')}</span>
            </span>
            <span class="chain-link-rt">${right}</span>
        </${tag}>
    `;
}

function renderSegments(label, key, options) {
    return `
        <div class="character-seg" role="group" aria-label="${label}">
            ${options.map(([value, text]) => `<button type="button" data-${key}="${value}">${text}</button>`).join('')}
        </div>
    `;
}

function markSegments(key, value) {
    byId('character-detail').querySelectorAll(`button[data-${key}]`).forEach(button => {
        button.setAttribute('aria-pressed', String(button.getAttribute(`data-${key}`) === String(value)));
    });
}

function renderStats() {
    return `
        <div class="character-level">
            <label for="character-level">레벨 <b id="character-level-value"></b></label>
            <p class="isl-facts" id="character-level-facts"></p>
            <input type="range" class="isl-slider" id="character-level" min="1" max="${MAX_LEVEL}" value="${state.level}">
        </div>
        ${renderSegments('강화 단계', 'enhancement', ENHANCEMENTS.map((name, i) => [i, name]))}
        <table class="character-stats">
            <thead>
                <tr>
                    <th scope="col">속성</th>
                    <th scope="col">스탯</th>
                    <th scope="col">등급</th>
                    <th scope="col">기본값</th>
                    <th scope="col">한계돌파별 성장률</th>
                </tr>
            </thead>
            <tbody id="character-stat-rows"></tbody>
        </table>
    `;
}

function updateStats() {
    const char = state.selected;
    const { level, enhancement } = state;
    const nextExp = level < MAX_LEVEL ? state.levels[level]?.level_up_exp : 0;

    byId('character-power').textContent = powerAt(char, level);
    byId('character-level-value').textContent = level;
    byId('character-level').style.setProperty('--level', (level - 1) / (MAX_LEVEL - 1));
    byId('character-level-facts').innerHTML = renderFacts([
        `한계돌파 <b>${limitBreakAt(level)}</b>`,
        nextExp ? `다음 레벨까지 <b>${nextExp.toLocaleString()}</b> EXP` : '최대 레벨'
    ]);
    markSegments('enhancement', enhancement);

    byId('character-stat-rows').innerHTML = char.base_att.map(([attrId, base], i) => {
        const growth = char.growth_att[i][1];
        const bonus = enhancementBonus(char, attrId, enhancement);
        const value = statAt(base, growth, level) + bonus;
        const rank = rankOf(value, state.ranks);
        const rates = growth
            .map((rate, block) => `<span${block === limitBreakAt(level) ? ' class="is-current"' : ''}>${rate}</span>`)
            .join('');
        return `
            <tr>
                <th scope="row">${ATTRIBUTES[attrId] || attrId}</th>
                <td><b>${value}</b>${bonus ? ` <small>+${bonus}</small>` : ''}</td>
                <td><span class="character-rank" data-rank="${rank}">${rank}</span></td>
                <td>${base}</td>
                <td><span class="character-growth">${rates}</span></td>
            </tr>
        `;
    }).join('');
}

function renderSkill(skill) {
    const maxLevel = skill.desc_add?.[0]?.length || 0;
    return `
        <div class="character-skill">
            <span class="character-skill-icon">${skill.icon ? createImg(dataForToyUrl(`island/islandskillicon/${skill.icon}.webp`), '', { onFail: 'hide' }) : ''}</span>
            <div>
                <h5>${escapeHtml(skill.name)}</h5>
                <p class="isl-desc" id="character-skill-desc"></p>
            </div>
        </div>
        ${maxLevel ? renderSegments('스킬 레벨', 'skill-level', Array.from({ length: maxLevel }, (_, i) => [i + 1, i + 1])) : ''}
        <div class="character-skill-material" id="character-skill-material"></div>
    `;
}

function updateSkill() {
    const skill = state.selected.skill_id;
    if (!byId('character-skill-desc')) return;

    byId('character-skill-desc').innerHTML = escapeHtml(skill.desc || '')
        .replace(/\$(\d)/g, (_, slot) => `<b>${escapeHtml(skill.desc_add?.[slot - 1]?.[state.skillLevel - 1]?.[0] ?? '?')}</b>`);
    markSegments('skill-level', state.skillLevel);

    const materials = skill.material?.[state.skillLevel - 1] || [];
    byId('character-skill-material').innerHTML = materials.length ? `
        <span class="character-skill-next">Lv.${state.skillLevel + 1} 강화 재료</span>
        <div class="isl-node">
            ${materials.map(([itemId, count]) => {
        const item = state.items[itemId];
        return `
                <div class="isl-node-item">
                    ${itemImg(item)}
                    <div class="isl-node-stack">
                        <div class="isl-node-qty">×${count}</div>
                        <div class="isl-node-name">${escapeHtml(item?.name || itemId)}</div>
                    </div>
                </div>
            `;
    }).join('')}
        </div>
    ` : '';
}

function renderSkin(skin) {
    return `
        <li>
            <span class="character-skin-icon">${skin.icon ? createImg(dataForToyUrl(`island/islanddressicon/${skin.icon}.webp`), '', { onFail: 'dim' }) : ''}</span>
            <div>
                <h5>${escapeHtml(skin.name)}</h5>
                <p>${escapeHtml(skin.desc || '')}</p>
            </div>
        </li>
    `;
}

export { init };
