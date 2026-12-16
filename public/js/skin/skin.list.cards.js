/**
 * skin.list.cards.js
 * Presentation pieces shared by the skin list's results, filter rail and drawer:
 * a tiny element builder, label swatches/icons, sale/price/rarity bits, the three
 * result views (갤러리 / 카드 / 목록) and sentinel-driven pagination.
 * Every builder takes the page store (`core`) explicitly; nothing here holds state.
 */
import { resolveUrl, IMG_FALLBACKS } from '../utils.js';

/** Element builder. String children become text nodes (never innerHTML). */
export function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'style') el.style.cssText = v;
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'value' || typeof v === 'boolean') el[k] = v;
        else el.setAttribute(k, v);
    }
    el.append(...kids.flat(Infinity).filter((c) => c != null && c !== false));
    return el;
}

export const icon = (name) => h('i', { class: `fas ${name}`, 'aria-hidden': 'true' });
export const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');
export const gemImg = () => h('img', { class: 'sl-gem', src: resolveUrl('assets/icon/60px-Ruby.webp'), alt: '다이아' });

// Label swatches / icons (presentation only; values come from the model's FACETS).
export const SWATCHES = {
    hairColor: { '금발': '#f2cf72', '갈색': '#8a5a3b', '흑발': '#272830', '은발·백발': '#eceef4', '적발': '#c8413a', '청발': '#3d7bd9', '녹발': '#47a56b', '분홍': '#f3a2c4', '보라': '#9468d4', '회색': '#99a0a8' },
    eyeColor: { '금색': '#e6b03a', '갈색': '#7a4a2a', '흑색': '#24242c', '은색·회색': '#b8bdc6', '적색': '#d23a3a', '청색': '#2f74d8', '녹색': '#3c9e5c', '분홍': '#ee8cb4', '보라': '#8a5fd0', '오드아이': 'linear-gradient(90deg,#d23a3a 50%,#2f74d8 50%)' },
};
export const VALUE_ICONS = {
    eyewear: { '없음': 'fa-ban', '안경': 'fa-glasses', '선글라스': 'fa-sun', '고글': 'fa-mask', '안대': 'fa-eye-slash' },
    posture: { '서기': 'fa-male', '앉기·무릎꿇기': 'fa-chair', '엎드리기': 'fa-hand-paper', '눕기': 'fa-bed', '거꾸로': 'fa-arrows-alt-v', '기타': 'fa-question' },
    facing: { '정면': 'fa-user', '후면': 'fa-undo-alt' },
    emphasis: { '없음': 'fa-ban', '발바닥': 'fa-shoe-prints', '겨드랑이': 'fa-hand-paper' },
    beastFeatures: { '없음': 'fa-ban', '동물귀': 'fa-cat', '꼬리': 'fa-paw', '뿔': 'fa-dragon', '날개': 'fa-feather-alt', '후광': 'fa-circle-notch' },
    hairMultiTone: { '단색': 'fa-circle', '브릿지': 'fa-stream', '그라데이션': 'fa-adjust', '투톤': 'fa-star-half-alt', '기타': 'fa-palette' },
};
/** Short display names; 'X' is the source's "no special tag" marker. */
export const TAG_SHORT = { '특수배경 (움짤)': '움짤', '특수 쁘띠모션': '특수 쁘띠', 'X': '태그 없음' };

export const tagList = (s) => s.tags.filter((t) => t !== 'X').map((t) => TAG_SHORT[t] || t);
const saleDate = (s) => s.period.match(/\d{4}\/\d{2}\/\d{2}/)?.[0] || '';

/** Short sale label; `dateOnly` when a 판매중 badge already sits on the card. */
export function saleText(s, dateOnly = false) {
    if (s.sale === '판매중') {
        const end = `~${saleDate(s).slice(5)}`;
        return h('span', { class: 'sl-sale is-live' }, dateOnly ? `${end} 까지` : `판매중 ${end}`);
    }
    return h('span', { class: 'sl-sale' }, s.sale === '지난 한정' ? '한정' : s.sale);
}
export function saleLong(s) {
    if (s.sale === '판매중') return `판매중 · ${saleDate(s)}까지`;
    if (s.sale === '지난 한정' && saleDate(s)) return `지난 한정 · ${saleDate(s)} 종료`;
    return s.period || s.sale;
}

export const art = (s, cls, alt = '') => h('img', { class: cls, src: s.img || IMG_FALLBACKS.CARD, alt, loading: 'lazy', decoding: 'async', 'data-fallback': IMG_FALLBACKS.CARD });
export const price = (s) => (s.price ? h('span', { class: 'sl-price' }, gemImg(), fmt(s.price)) : h('span', { class: 'sl-price is-none' }, '가격 없음'));
export const rchip = (s) => h('span', { class: `sl-rchip rarity-${s.rarity}` }, s.rarity);

/** 보유 / 찜 toggles on a card. */
export function acts(core, s) {
    const wrap = h('span', { class: 'sl-acts' },
        h('button', { type: 'button', class: 'sl-act', onclick: (e) => { e.stopPropagation(); core.toggleOwned(s.id); } }, icon('fa-check')),
        h('button', { type: 'button', class: 'sl-act', onclick: (e) => { e.stopPropagation(); core.toggleWanted(s.id); } }, icon('fa-heart')));
    syncActs(core, wrap, s);
    return wrap;
}

/** Repaint a card's toggles in place (keeps keyboard focus on the pressed button). */
export function syncActs(core, wrap, s) {
    const owned = core.isOwned(s.id);
    const wanted = core.isWanted(s.id);
    const [own, want] = wrap.children;
    own.classList.toggle('is-owned', owned);
    own.setAttribute('aria-pressed', String(owned));
    own.title = owned ? '보유 해제' : '보유 표시';
    own.setAttribute('aria-label', own.title);
    want.classList.toggle('is-wanted', wanted);
    want.setAttribute('aria-pressed', String(wanted));
    want.disabled = owned;
    want.title = owned ? '보유중인 스킨' : '찜';
    want.setAttribute('aria-label', want.title);
}

const hit = (s, open) => h('button', { type: 'button', class: 'sl-hit', 'aria-label': `${s.char} ${s.skinName} 자세히`, onclick: () => open(s) });

/** 갤러리: the 함순이 DB card (art, scrim, info rows over the art). */
export function galleryCard(core, s, open) {
    const tags = tagList(s);
    return h('article', { class: `sl-g rarity-${s.rarity}`, dataset: { skinId: s.id } },
        hit(s, open),
        art(s, 'sl-g-art'),
        h('span', { class: 'sl-g-scrim' }),
        h('span', { class: 'sl-g-tl' }, s.sale === '판매중' && h('span', { class: 'sl-gb is-live' }, '판매중'), s.type !== '기본' && h('span', { class: 'sl-gb' }, s.type)),
        rchip(s),
        acts(core, s),
        h('div', { class: 'sl-g-meta' },
            h('b', { class: 'sl-g-name' }, s.skinName),
            h('span', { class: 'sl-g-row' }, icon('fa-user'), s.char),
            h('span', { class: 'sl-g-row sl-g-buy' }, price(s), saleText(s, true)),
            tags.length ? h('span', { class: 'sl-g-tags' }, tags.slice(0, 3).map((t) => h('span', null, t))) : null));
}

/** 카드: text under the art. */
export function shopCard(core, s, open) {
    const tags = tagList(s);
    return h('article', { class: `sl-c rarity-${s.rarity}`, dataset: { skinId: s.id } },
        h('div', { class: 'sl-c-art' },
            hit(s, open),
            art(s, ''),
            rchip(s), acts(core, s),
            s.type !== '기본' && h('span', { class: 'sl-c-theme' }, s.type)),
        h('div', { class: 'sl-c-info' },
            h('small', null, s.char),
            h('b', null, s.skinName),
            h('div', { class: 'sl-c-buy' }, price(s), saleText(s)),
            tags.length ? h('div', { class: 'sl-pills' }, tags.map((t) => h('span', null, t))) : null));
}

/** 목록: one row per skin; phones show a sub-line instead of the columns. */
export function listRow(core, s, open) {
    const tags = tagList(s);
    return h('article', { class: 'sl-l', dataset: { skinId: s.id } },
        hit(s, open),
        art(s, 'sl-l-art'),
        h('div', { class: 'sl-l-name' }, h('b', null, s.skinName), h('small', null, s.char),
            h('span', { class: 'sl-l-sub' }, saleText(s), tags.map((t) => h('span', { class: 'sl-l-tag' }, t)))),
        rchip(s),
        h('span', { class: 'sl-l-type' }, s.type),
        h('div', { class: 'sl-pills sl-l-tags' }, tags.map((t) => h('span', null, t))),
        h('span', { class: 'sl-l-sale' }, saleText(s)),
        h('span', { class: 'sl-l-rel' }, s.release || '-'),
        price(s),
        acts(core, s));
}

/** Column labels for the desktop 목록 grid. */
export const listHead = () => h('div', { class: 'sl-l sl-l-cols', 'aria-hidden': 'true' },
    ['', '스킨', '레어도', '타입', '태그', '판매', '출시', '가격', ''].map((t) => h('span', null, t)));

/**
 * Append `items` to `container` in batches as a sentinel scrolls into view.
 * `root` is the scroll container when it is not the page itself.
 */
export function paginate(container, items, make, { batch = 60, root = null } = {}) {
    container._slio?.disconnect();
    container.replaceChildren();
    let i = 0;
    const sentinel = h('div', { class: 'sl-sentinel', 'aria-hidden': 'true' });
    container.append(sentinel);
    const more = () => {
        const frag = document.createDocumentFragment();
        for (const end = Math.min(i + batch, items.length); i < end; i++) frag.append(make(items[i]));
        sentinel.before(frag);
        if (i >= items.length) { io.disconnect(); sentinel.remove(); }
    };
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) more(); }, { root, rootMargin: '800px' });
    container._slio = io;
    more();
    if (i < items.length) io.observe(sentinel);
}
