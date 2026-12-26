import { escapeHtml, renderInBatches, renderStatus } from '../utils.js';
import { getEquipIconUrl, getRarityBgUrl, getHearingEntry } from './equip.data.js';

let state;
let ctx;

export function setup(stateRef, context) {
    state = stateRef;
    ctx = context || {};
}

/**
 * Each real line break becomes its own `.hearing-line`, so the CSS gap applies only between actual lines, not
 * where a long line soft-wraps.
 */
export function renderHearingComment(text) {
    return String(text || '')
        .split('\n')
        .map(line => `<span class="hearing-line">${escapeHtml(line)}</span>`)
        .join('');
}

export function renderHearingGrid() {
    const grid = state.elements.equipGrid;
    if (!grid) return;
    grid.classList.add('mode-hearing');

    const visible = state.filteredData.filter(e => !e._isSPWeapon && getHearingEntry(e.id));

    if (visible.length === 0) {
        renderStatus(grid, '표시할 한줄평이 없습니다.', 'empty');
        return;
    }

    renderTypeSections(grid, visible, 'card-grid hearing-masonry', buildHearingCard);
}

/** One heading and one card grid per equipment type. */
export function renderTypeSections(container, equips, gridClass, buildCard) {
    const groups = new Map();
    for (const equip of equips) {
        const typeName = equip.type_name2 || equip.type_name || `타입 ${equip.type}`;
        if (!groups.has(typeName)) groups.set(typeName, []);
        groups.get(typeName).push(equip);
    }

    const items = [...groups].flatMap(([typeName, group]) => {
        const sorted = ctx.sortEquips ? ctx.sortEquips(group) : group;
        return sorted.map((equip, i) => ({ equip, opens: i === 0 ? { typeName, count: group.length } : null }));
    });

    let cards;
    renderInBatches(container, items, ({ equip, opens }) => {
        if (opens) {
            const section = document.createElement('div');
            section.className = 'equip-type-section';
            section.innerHTML = `
                <div class="type-section-header section-title">
                    <h2>${escapeHtml(opens.typeName)}</h2>
                    <span class="type-section-count">(${opens.count})</span>
                </div>`;
            cards = document.createElement('div');
            cards.className = gridClass;
            container.append(section, cards);
        }
        cards.append(buildCard(equip));
    });
}

function buildHearingCard(equip) {
    const entry = getHearingEntry(equip.id);
    const iconUrl = getEquipIconUrl(equip.icon);
    const bgUrl = getRarityBgUrl(equip.rarity);
    const reviews = entry.reviews || [];
    const first = reviews[0] || '';
    const moreCount = Math.max(0, reviews.length - 1);

    let statsHtml = (equip.max_attrs || []).map(attr =>
        `<span class="equip-stat-item"><span class="equip-stat-name">${escapeHtml(attr.name)}</span><span class="equip-stat-value">${escapeHtml(String(attr.value))}</span></span>`
    ).join('');
    if (equip.reload_time != null) {
        statsHtml += `<span class="equip-stat-item equip-stat-reload"><span class="equip-stat-name">사속</span><span class="equip-stat-value">${equip.reload_time}s</span></span>`;
    }

    const card = document.createElement('div');
    card.className = `hearing-card rarity-${equip.rarity}`;
    card.dataset.equipId = equip.id;
    card.innerHTML = `
        <div class="hearing-card-header">
            <div class="equip-icon-wrapper">
                <img class="equip-icon-bg-img" src="${bgUrl}" alt="" loading="lazy">
                ${iconUrl ? `<img class="equip-icon-img" src="${iconUrl}" alt="${escapeHtml(equip.name)}" loading="lazy">` : ''}
            </div>
            <div class="equip-card-info">
                <div class="hearing-card-name"><button type="button" class="card-open">${escapeHtml(equip.name)}</button>${entry.alias ? `<span class="hearing-alias">${escapeHtml(entry.alias)}</span>` : ''}</div>
                <div class="equip-card-meta">
                    <span class="equip-rarity-badge rarity-${equip.rarity}">${escapeHtml(equip.rarity_name)}</span>
                    ${equip.nation_code ? `<span class="equip-nation-code">${escapeHtml(equip.nation_code)}</span>` : ''}
                </div>
                ${statsHtml ? `<div class="equip-card-stats">${statsHtml}</div>` : ''}
            </div>
        </div>
        <div class="hearing-card-comments">
            ${first ? `<div class="hearing-comment">${renderHearingComment(first)}</div>` : ''}
            ${moreCount > 0 ? `<div class="hearing-more">+${moreCount} 한줄평 더 ▸</div>` : ''}
        </div>`;

    return card;
}
