/**
 * tracker-cards.js
 * HTML of one 함순이 in the 육성트래커: the 카드 / 목록 / 요약 presentations and the
 * detail panel body. Pure string builders; every control carries data-action (plus
 * data-key), and shipgirl-tracker.js handles them all through one delegated listener.
 *
 * `patchShip` updates a drawn element from fresh HTML by swapping only its
 * [data-part] nodes, so the art never reloads and keyboard focus stays put.
 */
import { escapeHtml, IMG_FALLBACKS } from '../utils.js';
import { AFF_LABELS, SKL_LABELS, MEMO_MAX, investedCost, progressRung } from './tracker-investment.js';
import { earnedPt, maxPt } from './tracker-model.js';

const icon = (name) => `<i class="fas ${name}" aria-hidden="true"></i>`;
const artUrl = (s) => s.icon.replace('/skin_icon/', '/skin_shipyard/');
const img = (src, cls = '', fallback = '') => `<img src="${escapeHtml(src)}" alt="" class="${cls}" loading="lazy" decoding="async"${fallback ? ` data-fallback="${escapeHtml(fallback)}"` : ''}>`;
const chip = (s) => (s.rarity ? `<span class="tk-rar rarity-${escapeHtml(s.rarity)}">${escapeHtml(s.rarity)}</span>` : '');
const button = (action, key, body, { cls = '', pressed, label = '', title = '', menu = false } = {}) =>
    `<button type="button" data-action="${action}"${key ? ` data-key="${key}"` : ''}${cls ? ` class="${cls}"` : ''}`
    + `${pressed == null ? '' : ` aria-pressed="${!!pressed}"`}${label ? ` aria-label="${escapeHtml(label)}"` : ''}`
    + `${title ? ` title="${escapeHtml(title)}"` : ''}${menu ? ' aria-haspopup="menu" aria-expanded="false"' : ''}>${body}</button>`;

/** 보유 / 풀돌 / 120 / 125, with the 기술 Pt each one earns. */
function strip(s, { mask, rec }) {
    const rung = progressRung(mask, rec.cap);
    return '<div class="tk-strip">' + [
        ['get', '보유', rung > 0, s.pt.get], ['upgrade', '풀돌', !!(mask & 4), s.pt.upgrade],
        ['120', '120', rung > 1, s.pt.level], ['125', '125', rung > 2, 0],
    ].map(([key, text, on, pt]) => button('step', key, text + (pt ? `<small>+${pt}</small>` : ''),
        { cls: on ? 'on' : '', pressed: on, label: `${s.name} ${/^\d/.test(text) ? 'Lv' : ''}${text}` })).join('') + '</div>';
}

function points(s, { mask }) {
    const max = maxPt(s);
    return max ? `<span class="tk-pt" title="기술 Pt"><b>${earnedPt(s, mask)}</b> / ${max}</span>` : '';
}

/** 스작 / 호감작 / 개장 / 전장: label over value. `short` drops the two a ship doesn't have. */
function tiles(s, { rec }, short = false) {
    const skl = rec.skl || 0;
    const aff = rec.aff || 0;
    const tile = (cls, action, label, value, opts) => button(action, '', `<small>${label}</small><b>${value}</b>`, { cls, label: `${s.name} ${label}: ${value}`, ...opts });
    const none = (label) => (short ? '' : `<span class="na" title="이 함순이는 ${label}이 없습니다"><small>${label}</small><b>–</b></span>`);
    return '<div class="tk-tiles">'
        + tile(['', 'mid', 'mid', 'done'][skl], 'skl', '스작', SKL_LABELS[skl].replace('스작 ', ''), { menu: true })
        + tile(!aff ? '' : aff % 2 ? 'mid' : 'done', 'aff', '호감작', AFF_LABELS[aff].replace('호감작 ', ''), { menu: true })
        + (s.retrofit ? tile(rec.ret ? 'done' : '', 'ret', '개장', rec.ret ? '완료' : '안함', { pressed: rec.ret }) : none('개장'))
        + (s.spWeapon ? tile(rec.spw ? 'done' : '', 'spw', '전장', rec.spw ? '보유' : '미보유', { pressed: rec.spw }) : none('전장'))
        + '</div>';
}

/** 입수 / 120렙 stat bonuses with the hull types that receive them. */
function bonuses(s, { mask, rec }, types, full = false) {
    const row = (label, b, got) => {
        if (!b) return '';
        const hulls = b.hulls.map((id) => types[id]).filter(Boolean);
        const names = hulls.map((t) => t.type_name.trim()).join('/');
        return `<div class="${got ? 'got' : ''}" title="${escapeHtml(names)}"><span class="t">${label}</span>`
            + `<span>${escapeHtml(b.attrName)} <b>+${b.value}</b></span><span class="hulls">`
            + (full ? escapeHtml(names) : hulls.map((t) => `<img src="${escapeHtml(t.icon)}" alt="${escapeHtml(t.type_name.trim())}" loading="lazy">`).join('')) + '</span></div>';
    };
    const rung = progressRung(mask, rec.cap);
    const html = row('입수', s.getBonus, rung > 0) + row('120렙', s.levelBonus, rung > 1);
    return html && `<div class="tk-bonus">${html}</div>`;
}

const marks = (s, { rec, listed }, part = true) => `<span class="tk-marks"${part ? ' data-part="marks"' : ''}>`
    + button('fav', '', icon('fa-star'), { cls: `star ${rec.fav ? 'on' : ''}`, pressed: rec.fav, label: `${s.name} 즐겨찾기` })
    + button('list', '', icon('fa-bookmark'), { cls: `mark ${listed ? 'on' : ''}`, label: `${s.name} 목록에 담기${listed ? ' (담김)' : ''}` })
    + '</span>';

const sub = (s) => [s.typeName, s.natName].filter(Boolean).map(escapeHtml).join(' · ');
const shell = (s, st, cls, inner) => `<article class="ship-card ${cls} rarity-${escapeHtml(s.rarity)}${st.mask & 1 ? '' : ' un'}" data-ship-id="${s.gid}">${inner}</article>`;

function card(s, st, { types }) {
    const pt = points(s, st);
    const memo = st.rec.memo;
    return shell(s, st, 'tk-card',
        `<div class="art">${img(artUrl(s), '', s.icon || IMG_FALLBACKS.CARD)}${chip(s)}${marks(s, st)}`
        + button('open', '', `<b class="nm">${escapeHtml(s.name)}</b><small>${s.typeIcon ? img(s.typeIcon) : ''}${sub(s)}</small>`, { cls: 'who' })
        + `</div><div class="in" data-part="body"><div><div class="hd">${pt ? `기술 Pt${pt}` : '육성'}</div>${strip(s, st)}</div>`
        + bonuses(s, st, types) + tiles(s, st)
        + `<div class="foot">${button('memo', '', icon('fa-pen') + (memo ? escapeHtml(memo) : '메모'), { cls: `m ${memo ? 'has' : ''}`, title: memo || '' })}`
        + `${button('open', 'info', '입수 정보')}</div></div>`);
}

function row(s, st) {
    const memo = st.rec.memo;
    return shell(s, st, 'tk-row',
        img(s.icon, 'pic')
        + button('open', '', `<b class="nm">${escapeHtml(s.name)}</b><small>${chip(s)}${sub(s)}</small>`, { cls: 'who' })
        + `<div class="in" data-part="body">${strip(s, st)}${tiles(s, st)}<span class="ptc">${points(s, st)}</span>`
        + `${button('memo', '', icon('fa-pen'), { cls: `m ${memo ? 'has' : ''}`, label: `${s.name} 메모`, title: memo || '메모' })}</div>`
        + marks(s, st));
}

function tile(s, st, { metric, stepping }) {
    const value = metric.read(st.mask, st.rec);
    const state = `${s.name} · ${metric.name} ${metric.labels[value]}`;
    const hint = stepping ? (value < metric.max ? ' — 누르면 다음 단계' : ' — 최고 단계') : '';
    return `<article class="ship-card tk-tile rarity-${escapeHtml(s.rarity)}${st.mask & 1 ? '' : ' un'}${value === metric.max ? ' top' : ''}" data-ship-id="${s.gid}" data-wall="${value}">`
        + img(s.icon)
        + `<button type="button" class="hit" data-part="hit" data-action="tile" aria-label="${escapeHtml(state + hint)}" title="${escapeHtml(state)}">`
        + `${chip(s)}<span class="nm">${escapeHtml(s.name)}</span><i class="bar" style="width:${value / metric.max * 100}%"></i></button></article>`;
}

/** One 함순이 as HTML. view = cards | ledger | wall. */
export function shipHtml(view, s, st, ctx) {
    return (view === 'wall' ? tile : view === 'ledger' ? row : card)(s, st, ctx);
}

/** Remaining 성정 유닛 to the next stop the buttons reach (Lv120, then Lv125). */
function nextGoal(s, { rec }) {
    const cap = rec.cap || 0;
    if (cap >= 5) return '육성 완료 (Lv125)';
    const target = cap < 4 ? 4 : 5;
    const from = investedCost(cap, s.rarity);
    const to = investedCost(target, s.rarity);
    if (!from || !to) return '';
    return `Lv${target === 4 ? 120 : 125}까지 성정 유닛 I ${(to.u1 - from.u1).toLocaleString()}개`
        + (to.u2 > from.u2 ? `, II ${(to.u2 - from.u2).toLocaleString()}개` : '');
}

/** Detail panel body: every record of one 함순이, its lists, memo and 입수 방법. */
export function panelHtml(s, st, { types, lists }) {
    const goal = nextGoal(s, st);
    const bonus = bonuses(s, st, types, true);
    return `<div data-ship-id="${s.gid}" class="rarity-${escapeHtml(s.rarity)}"><div data-part="top">`
        + `<div class="who">${img(s.icon)}<div><small>${chip(s)}${sub(s)}</small>${marks(s, st, false)}</div></div>`
        + `<h3>육성${points(s, st)}</h3>${strip(s, st)}${goal ? `<p class="goal">${goal}</p>` : ''}${tiles(s, st, true)}`
        + (bonus ? `<h3>능력치 보너스</h3>${bonus}` : '')
        + `<h3>담긴 목록</h3><div class="lists">${lists.map((l) => {
            const on = l.gids.includes(s.gid);
            return button('in-list', l.id, `${icon(on ? 'fa-check' : 'fa-plus')}${escapeHtml(l.name)}`, { cls: on ? 'on' : '', pressed: on });
        }).join('')}${button('list', 'new', `${icon('fa-plus')}새 목록`)}</div></div>`
        + `<h3><label for="tk-memo">메모</label></h3><textarea id="tk-memo" class="scroll-styled" rows="4" maxlength="${MEMO_MAX}" placeholder="자유 코멘트 (입수처, 육성 계획 등)">${escapeHtml(st.rec.memo || '')}</textarea>`
        + `<h3>입수 방법</h3><ul>${s.desc.map((d) => `<li>${escapeHtml(d)}</li>`).join('') || '<li>정보 없음</li>'}</ul></div>`;
}

const focusSelector = (el) => (el?.dataset?.action
    ? `[data-action="${el.dataset.action}"]${el.dataset.key ? `[data-key="${el.dataset.key}"]` : ':not([data-key])'}` : null);

/** Swap `el`'s [data-part] nodes (and class) for the ones in `html`, keeping focus. */
export function patchShip(el, html) {
    const box = document.createElement('div');
    box.innerHTML = html;
    const next = box.firstElementChild;
    const focus = el.contains(document.activeElement) ? focusSelector(document.activeElement) : null;
    el.className = next.className;
    if (next.dataset.wall) el.dataset.wall = next.dataset.wall;
    const parts = [...next.querySelectorAll('[data-part]')];
    for (const part of parts) el.querySelector(`[data-part="${part.dataset.part}"]`)?.replaceWith(part);
    if (focus && !el.contains(document.activeElement)) el.querySelector(focus)?.focus({ preventScroll: true });
}
