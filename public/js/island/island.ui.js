import { escapeHtml, createImg, IMG_FALLBACKS, DATA_FOR_TOY_BASE } from '../utils.js';

'use strict';

/** The game's own item-slot frames. Island rarity only goes 1–4, so there is no gold tier to map. */
const RARITY_FRAMES = {
    1: `${DATA_FOR_TOY_BASE}/island/rarity_grey.webp`,
    2: `${DATA_FOR_TOY_BASE}/island/rarity_blue.webp`,
    3: `${DATA_FOR_TOY_BASE}/island/rarity_purple.webp`,
    4: `${DATA_FOR_TOY_BASE}/island/rarity_orange.webp`
};

/** `src` is a full URL. Sizing comes from the class or the parent rule. */
export function itemFrame(src, name, rarity, className = '') {
    const frame = RARITY_FRAMES[rarity] || RARITY_FRAMES[1];
    const img = createImg(src, name || '', { fallback: IMG_FALLBACKS.DEFAULT });
    return `<span class="item-frame ${className}" style="background-image:url('${frame}')">${img}</span>`;
}

export function itemImg(item, className = '') {
    const src = item?.icon
        ? `${DATA_FOR_TOY_BASE}/island/islandprops/${item.icon.split('/').pop()}.webp`
        : IMG_FALLBACKS.DEFAULT;
    return itemFrame(src, item?.name, item?.rarity, className);
}

/** For what has no sprite. `icon` is a Material Symbols name. */
export function glyphTile(icon, className = '', attrs = '') {
    return `<span class="isl-glyph ${className}" ${attrs}><span class="material-symbols-outlined" aria-hidden="true">${escapeHtml(icon)}</span></span>`;
}

/** `status` comes from `windowStatus` (island.season-map.js). */
export function statusBadge(status) {
    if (!status) return '';
    const cls = status.isLive ? 'badge--success season-badge--current' : 'badge--neutral season-badge--past';
    return `<span class="badge season-badge ${cls}"><span class="season-badge__dot"></span>${status.label}</span>`;
}

/**
 * Each fact is wrapped: bare text nodes become anonymous flex items, which would put the flex gap inside "80
 * EXP".
 */
export function renderFacts(facts, trailingHtml = '') {
    const parts = facts.map(f => `<span>${f}</span>`);
    if (trailingHtml) parts.push(trailingHtml);
    return parts.join('<span class="sep"></span>');
}

/** Column heads that sort: `columns` is `{ key: label }`, the click handler reads `[data-sort]`. */
export function sortHeads(columns, { sort, isDescending }) {
    return Object.entries(columns).map(([key, label]) => {
        const isOn = key === sort;
        const order = key === 'name' ? ['ㄱ-ㅎ', 'ㅎ-ㄱ'] : ['낮은순', '높은순'];
        return `
            <button type="button" class="isl-sort ${isOn ? 'is-on' : ''}" data-sort="${key}" aria-pressed="${isOn}"
                    title="${label} 정렬${isOn ? ` (${order[Number(isDescending)]})` : ''}">
                ${label}${isOn ? `<span class="material-symbols-outlined" aria-hidden="true">${isDescending ? 'arrow_downward' : 'arrow_upward'}</span>` : ''}
            </button>
        `;
    }).join('');
}

export function section(title, bodyHtml, extraClass = '') {
    return `
        <section class="isl-section ${extraClass}">
            <div class="isl-section-head"><h4>${title}</h4><span class="rule"></span></div>
            ${bodyHtml}
        </section>
    `;
}
