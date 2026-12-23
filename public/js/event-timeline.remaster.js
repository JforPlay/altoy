/**
 * event-timeline.remaster.js
 * 선택 복각 view of the event timeline: one card per 선택형 경량화 복각 banner
 * (data/event-timeline/remaster_banners.json, WSL remaster_banner_process.py),
 * joined with ship_group_data (icons, gid links), equip_hearing 별명 and the
 * hand-kept notes (data/remaster_banner_notes.json).
 *
 * Lazily imported by event-timeline.js on first entry into the view; all page
 * state and shared card helpers arrive through `ctx`. DOM-free logic lives in
 * event-timeline.remaster.model.js.
 */

import { createImgElement, dataForToyUrl, hideElement, resolveUrl, toggleElement } from './utils.js';
import {
    bannerMatches,
    equipFramePath,
    findOrigin,
    firstWindowLabel,
    formatWindow,
    itemKey,
    sortBanners,
    summarizeOthers,
    windowState
} from './event-timeline.remaster.model.js';

// Re-exported so the page entry parses 별명 once, without a boot-time model import.
export { parseEquipAliases } from './event-timeline.remaster.model.js';

const RARITIES = new Set(['UR', 'SSR', 'SR', 'R', 'N']);

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
}

/** Memo lines as one text block (so a line clamp can cut across them), each led by a dot. */
function memoBlock(lines, className) {
    if (!lines?.length) return null;
    const block = el('div', className);
    lines.forEach((line, i) => {
        if (i) block.appendChild(document.createElement('br'));
        block.appendChild(el('span', 'remaster-note-line', line));
    });
    return block;
}

// One observer per render: it re-checks, on every size change, whether each
// clamped memo is actually cut off, and shows its 더보기 only then.
let clampObserver = null;

function syncMore(memo) {
    const more = memo.nextElementSibling;
    toggleElement(more, memo.classList.contains('is-open') || memo.scrollHeight > memo.clientHeight + 1);
}

/** A memo clamped to a few lines (CSS) with a 더보기 / 접기 toggle, or null. */
function clampedMemo(lines, memoClass, wrapClass) {
    const memo = memoBlock(lines, `${memoClass} remaster-clamp`);
    if (!memo) return null;
    const more = el('button', 'remaster-more', '더보기');
    more.type = 'button';
    more.setAttribute('aria-expanded', 'false');
    hideElement(more);
    more.addEventListener('click', () => {
        const open = memo.classList.toggle('is-open');
        more.textContent = open ? '접기' : '더보기';
        more.setAttribute('aria-expanded', String(open));
    });
    const wrap = el('div', wrapClass);
    wrap.append(memo, more);
    clampObserver?.observe(memo);
    return wrap;
}

function iconImg(path, alt, className) {
    const img = createImgElement(dataForToyUrl(path), alt, className ? { className } : {});
    img.setAttribute('data-onfail', 'hide');
    return img;
}

function section(title) {
    const wrap = el('section', 'remaster-section');
    wrap.appendChild(el('h3', 'remaster-section-title', title));
    const rows = el('div', 'remaster-rows');
    wrap.appendChild(rows);
    return { wrap, rows };
}

function row(iconNode, headNodes, source, noteLines) {
    const item = el('div', 'remaster-row');
    const icon = el('div', 'remaster-row-icon');
    if (iconNode) icon.appendChild(iconNode);
    item.appendChild(icon);

    const body = el('div', 'remaster-row-body');
    const head = el('div', 'remaster-row-head');
    headNodes.forEach(n => head.appendChild(n));
    body.appendChild(head);
    if (source) body.appendChild(el('div', 'remaster-source', source));
    item.appendChild(body);

    // Second grid row (CSS): the 한줄평 tag under the icon, the memo beside it, on one baseline.
    const memo = clampedMemo(noteLines, 'remaster-item-notes', 'remaster-item-memo');
    if (memo) item.append(el('span', 'remaster-note-tag', '한줄평'), memo);
    return item;
}

function shipRow(reward, itemNotes, ctx) {
    const shipgirl = ctx.findShipgirlByGid(reward.id);
    const icon = ctx.createShipgirlIconLink(reward.name, shipgirl);
    const name = el('span', 'remaster-row-name', shipgirl?.name || reward.name);
    return row(icon, [name], reward.source, itemNotes[itemKey(reward)]?.lines);
}

function equipRow(reward, itemNotes, ctx) {
    const icon = el('div', 'remaster-equip-frame');
    const bg = equipFramePath(reward.rarity);
    if (bg) icon.appendChild(iconImg(bg, '', 'remaster-equip-bg'));
    if (reward.icon) icon.appendChild(iconImg(reward.icon, reward.name, 'remaster-equip-icon'));
    const name = el('a', 'remaster-row-name', reward.name);
    name.href = resolveUrl(`equip/equip-viewer/?equip=${encodeURIComponent(reward.id)}`);
    const head = [name];
    if (RARITIES.has(reward.rarity)) head.push(el('span', `rarity-badge rarity-${reward.rarity}`, reward.rarity));
    for (const alias of ctx.aliases.get(String(reward.id)) ?? []) {
        head.push(el('span', 'chip remaster-alias', alias));
    }
    return row(icon, head, reward.source, itemNotes[itemKey(reward)]?.lines);
}

function othersBlock(rewards, itemNotes) {
    const groups = summarizeOthers(rewards);
    if (!groups.length) return null;
    const details = el('details', 'remaster-others');
    details.appendChild(el('summary', null,
        `기타 보상 (${groups.map(g => `${g.label} ${g.items.length}`).join(' · ')})`));

    for (const group of groups) {
        const wrap = el('div', 'remaster-other-group');
        wrap.appendChild(el('h4', 'remaster-other-title', group.label));
        const items = el('div', 'remaster-other-items');
        const noted = [];
        for (const reward of group.items) {
            const chip = el('span', 'remaster-other-item');
            chip.title = reward.source || '';
            if (reward.icon) chip.appendChild(iconImg(reward.icon, reward.name));
            chip.appendChild(el('span', null, reward.name));
            items.appendChild(chip);
            for (const line of itemNotes[itemKey(reward)]?.lines ?? []) noted.push(`${reward.name}: ${line}`);
        }
        wrap.appendChild(items);
        const notes = memoBlock(noted, 'remaster-item-notes');
        if (notes) wrap.appendChild(notes);
        details.appendChild(wrap);
    }
    return details;
}

function bannerCard(banner, ctx) {
    const notes = ctx.notesByBanner[banner.id] ?? {};
    const itemNotes = notes.items ?? {};
    const card = el('article', 'remaster-card');

    const header = el('div', 'remaster-card-header');
    header.appendChild(el('h2', 'remaster-card-title', banner.name));
    const label = firstWindowLabel(banner, ctx.data.windows);
    if (label) header.appendChild(ctx.createBadge(label, 'badge-rerun'));
    const origin = findOrigin(banner.name, ctx.events);
    if (origin) {
        const originEl = el('span', 'remaster-origin', `원본 ${origin.날짜}`);
        header.appendChild(originEl);
        if (origin['무딱 이벤?'] === 'O') header.appendChild(ctx.createBadge('무딱', 'badge-category'));
    }
    card.appendChild(header);

    const bannerNotes = clampedMemo(notes.lines, 'remaster-notes', 'remaster-banner-memo');
    if (bannerNotes) card.appendChild(bannerNotes);

    const ships = banner.rewards.filter(r => r.kind === 'ship');
    if (ships.length) {
        const { wrap, rows } = section('함순이');
        ships.forEach(r => rows.appendChild(shipRow(r, itemNotes, ctx)));
        card.appendChild(wrap);
    }

    const equips = banner.rewards.filter(r => r.kind === 'equip');
    if (equips.length) {
        const { wrap, rows } = section('장비');
        equips.forEach(r => rows.appendChild(equipRow(r, itemNotes, ctx)));
        card.appendChild(wrap);
    }

    const others = othersBlock(banner.rewards, itemNotes);
    if (others) card.appendChild(others);
    return card;
}

/**
 * Render the view into ctx.container.
 * ctx = { container, countEl, data, notesByBanner, aliases, events, query, now,
 *         findShipgirlByGid, createShipgirlIconLink, createBadge, renderState }
 * `query` arrives normalizeRomanNumerals(...).toLowerCase()-ed.
 */
export function renderRemasterView(ctx) {
    const { container, countEl, data, notesByBanner, aliases, query, now } = ctx;
    clampObserver?.disconnect();
    clampObserver = null;
    const matched = sortBanners(data.banners)
        .filter(b => bannerMatches(b, query, { notes: notesByBanner[b.id], aliases }));
    countEl.textContent = `선택 복각 배너 ${matched.length}개`;
    if (matched.length === 0) {
        ctx.renderState('검색 결과가 없습니다', '다른 검색어를 시도해보세요.', 'empty');
        return;
    }

    clampObserver = new ResizeObserver(entries => entries.forEach(entry => syncMore(entry.target)));

    const fragment = document.createDocumentFragment();
    const state = windowState(data.windows, now);
    if (state) {
        const text = state.active
            ? `선택 기간 ${formatWindow(state.window)} · 진행 중`
            : `최근 선택 기간 ${formatWindow(state.window)}`;
        fragment.appendChild(el('div', 'remaster-window', text));
    }
    matched.forEach(banner => fragment.appendChild(bannerCard(banner, ctx)));
    container.replaceChildren(fragment);
}
