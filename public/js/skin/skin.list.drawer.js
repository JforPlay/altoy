/**
 * skin.list.drawer.js
 * Loaded on first use: the detail drawer (right side on desktop, bottom sheet on
 * phones) that shows one skin or the 내 컬렉션 (옷장 / 장바구니) view, plus the two
 * Modal.astro dialogs it opens: 전체 일러 (painting composited with its default
 * face, as on the detail page) and 캡처용 (a screenshot-friendly wish list).
 */
import { openModal, setupModal, lockBodyScroll, unlockBodyScroll, showToast } from '../utils.js';
import { composeDefaultPainting } from './skin.expression.js';
import { ensureExpressionManifest } from '../expression-manifest.js';
import { h, icon, fmt, gemImg, art, price, rchip, saleText, saleLong, tagList, SWATCHES, VALUE_ICONS } from './skin.list.cards.js';

/**
 * @param {object} core - page store
 * @param {HTMLElement} pageRoot - made inert while the drawer is open
 * @returns {{openSkin: Function, openCollection: Function, refresh: Function}}
 */
export function createDrawer(core, pageRoot) {
    const el = document.getElementById('sl-drawer');
    const backdrop = document.getElementById('sl-drawer-backdrop');
    const titleEl = document.getElementById('sl-drawer-title');
    const body = document.getElementById('sl-drawer-body');
    const closeBtn = el.querySelector('.sl-dr-x');
    const paintImg = document.getElementById('sl-paint-img');
    const paintName = document.getElementById('sl-paint-name');
    const paintLink = document.getElementById('sl-paint-link');
    const shareBody = document.getElementById('sl-share-body');

    let mode = null; // 'skin' | 'coll' while open
    let cur = null;
    let collTab = 'owned';
    let groupMode = 'type';
    let lastFocus = null;

    /** Re-render without dropping keyboard focus: refocus the control with the same data-act. */
    function keepFocus(render) {
        const act = body.contains(document.activeElement) ? document.activeElement.dataset.act : null;
        render();
        if (act) body.querySelector(`[data-act="${act}"]`)?.focus();
    }

    function show(title) {
        titleEl.textContent = title;
        if (el.classList.contains('open')) return;
        lastFocus = document.activeElement;
        el.inert = false;
        el.classList.add('open');
        backdrop.classList.add('visible');
        pageRoot.inert = true;
        lockBodyScroll();
        closeBtn.focus();
    }
    function close() {
        if (!el.classList.contains('open')) return;
        mode = null;
        el.classList.remove('open');
        backdrop.classList.remove('visible');
        el.inert = true;
        pageRoot.inert = false;
        unlockBodyScroll();
        if (lastFocus?.isConnected) lastFocus.focus();
    }
    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', close);
    // Capture phase: runs before setupModal's Escape handler, so an open modal
    // above the drawer closes alone.
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && mode && !document.querySelector('.c-modal.active')) close();
    }, true);

    // ----- 전체 일러 -------------------------------------------------------
    let paintGen = 0;
    let paintUrl = null;
    function releasePainting() {
        paintGen++;
        if (paintUrl) { URL.revokeObjectURL(paintUrl); paintUrl = null; }
    }
    paintImg.closest('.c-modal').setAttribute('aria-label', '전체 일러스트');
    setupModal('sl-paint-modal', { restoreFocus: true, onClose: () => { releasePainting(); paintImg.removeAttribute('src'); } });

    /** painting.png has a face hole: composite the default face; else painting → ASMR → shipyard. */
    async function openPainting(s) {
        releasePainting();
        const gen = paintGen;
        paintName.textContent = s.fullName;
        paintLink.href = core.detailUrl(s);
        paintImg.alt = `${s.fullName} 전체 일러스트`;
        paintImg.removeAttribute('src');
        paintImg.classList.add('is-loading');
        paintImg.onload = () => { if (gen === paintGen) paintImg.classList.remove('is-loading'); };
        openModal('sl-paint-modal', { focusFirst: true });
        const manifest = await ensureExpressionManifest();
        if (gen !== paintGen) return;
        if (manifest?.[s.id]) {
            const url = await composeDefaultPainting(s.id, manifest[s.id]);
            if (gen !== paintGen) { if (url) URL.revokeObjectURL(url); return; }
            if (url) { paintUrl = url; paintImg.src = url; return; }
        }
        // Only a skin the manifest says has no faces is safe to show bare.
        const bare = manifest && !manifest[s.id] && s.img.replace(/\/skin_shipyard\/(\d+)\.webp$/, '/output_expressions/$1/painting.png');
        const chain = [bare, s.asmr, s.img].filter(Boolean);
        paintImg.onerror = () => { if (gen === paintGen && chain.length) paintImg.src = chain.shift(); };
        paintImg.src = chain.shift();
    }

    // ----- 캡처용 -----------------------------------------------------------
    shareBody.closest('.c-modal').setAttribute('aria-label', '캡처용 찜 목록');
    setupModal('sl-share-modal', { restoreFocus: true });
    function openShare(list) {
        const m = core.money(list);
        shareBody.replaceChildren(
            h('div', { class: 'sl-share-head' }, h('strong', null, '내 찜 목록'), h('span', null, `${list.length}개 · ${new Date().toLocaleDateString('ko-KR')}`)),
            h('div', { class: 'sl-share-grid' }, list.map((s) => h('figure', null,
                art(s, ''),
                h('figcaption', null, h('b', null, s.skinName), h('span', null, s.char), h('span', { class: 'sl-share-price' }, gemImg(), s.price ? fmt(s.price) : '?'))))),
            h('div', { class: 'sl-share-foot' },
                h('span', null, gemImg(), fmt(m.gems)),
                h('span', null, `약 ${fmt(m.krw)}원`),
                h('span', null, `${m.truck.toFixed(2)} 깡트럭`)));
        openModal('sl-share-modal', { focusFirst: true });
    }

    // ----- one skin ----------------------------------------------------------
    function renderSkin() {
        const s = cur;
        const owned = core.isOwned(s.id);
        const wanted = core.isWanted(s.id);
        const tags = tagList(s);
        const siblings = core.skins.filter((o) => o.char === s.char);
        body.replaceChildren(...[
            h('div', { class: 'sl-dr-art' },
                art(s, 'sl-dr-img', `${s.fullName} 일러스트`),
                rchip(s),
                h('button', { type: 'button', class: 'sl-dr-full', onclick: () => openPainting(s) }, icon('fa-expand'), ' 전체 일러')),
            h('h2', { class: 'sl-dr-name' }, s.skinName),
            h('p', { class: 'sl-dr-char' }, `${s.char} · ${s.faction}`),
            h('div', { class: 'sl-dr-facts' },
                h('div', null, h('small', null, '가격'), price(s)),
                h('div', null, h('small', null, '판매'), h('span', { class: s.sale === '판매중' ? 'sl-sale is-live' : '' }, saleLong(s))),
                h('div', null, h('small', null, '출시'), h('span', null, s.release || '-')),
                h('div', null, h('small', null, '타입'), h('span', null, s.type)),
                h('div', { class: 'sl-dr-wide' }, h('small', null, '태그'), h('span', { class: 'sl-pills' }, tags.length ? tags.map((t) => h('span', null, t)) : '없음'))),
            h('div', { class: 'sl-dr-sub' }, '외형 특성', h('small', null, '누르면 필터에 추가')),
            h('div', { class: 'sl-dr-traits' }, core.facets.filter((f) => f.group === 'look').map((f) => {
                const vals = [].concat(s.labels[f.key] ?? []);
                const mark = SWATCHES[f.key] && vals[0] ? h('i', { class: 'sl-dot sl-dot--sm', style: `background:${SWATCHES[f.key][vals[0]]}` })
                    : VALUE_ICONS[f.key]?.[vals[0]] && icon(VALUE_ICONS[f.key][vals[0]]);
                return h('button', { type: 'button', disabled: !vals.length, onclick: () => { close(); core.addFilters(f.key, vals); } },
                    h('small', null, f.label), h('span', null, mark, ` ${vals.join(', ') || '미분류'}`));
            })),
            h('div', { class: 'sl-dr-actions' },
                h('button', { type: 'button', class: owned ? 'is-owned' : '', dataset: { act: 'own' }, 'aria-pressed': String(owned), onclick: () => core.toggleOwned(s.id) }, icon('fa-check'), owned ? ' 보유중' : ' 보유 표시'),
                h('button', { type: 'button', class: wanted ? 'is-wanted' : '', dataset: { act: 'want' }, 'aria-pressed': String(wanted), disabled: owned, onclick: () => core.toggleWanted(s.id) }, icon('fa-heart'), wanted ? ' 찜함' : ' 찜하기'),
                h('a', { href: core.detailUrl(s) }, '상세정보 / 대사 ', icon('fa-arrow-right')),
                h('a', { href: core.shipUrl(s) }, '함순이 DB ', icon('fa-arrow-right'))),
            siblings.length > 1 && h('div', { class: 'sl-dr-sibs' },
                h('div', { class: 'sl-dr-sub' }, `${s.char}의 스킨`, h('small', null, `${siblings.length}벌`)),
                h('div', null, siblings.map((o) => h('button', {
                    type: 'button', class: o === s ? 'is-cur' : '', dataset: { act: `sib-${o.id}` }, title: o.skinName, 'aria-label': o.skinName, 'aria-current': o === s ? 'true' : null,
                    onclick: () => { cur = o; keepFocus(renderSkin); body.scrollTop = 0; },
                }, art(o, ''))))),
        ].filter(Boolean));
    }
    function openSkin(s) {
        mode = 'skin';
        cur = s;
        show('스킨 정보');
        renderSkin();
        body.scrollTop = 0;
    }

    // ----- 내 컬렉션 ---------------------------------------------------------
    function renderCollection() {
        const tabs = h('div', { class: 'sl-seg sl-dr-tabs' }, [['owned', `옷장 ${core.coll.owned.size}`], ['cart', `장바구니 ${core.coll.wanted.size}`]].map(([k, l]) => h('button', {
            type: 'button', dataset: { act: `tab-${k}` }, 'aria-pressed': String(collTab === k), onclick: () => { collTab = k; keepFocus(renderCollection); },
        }, l)));
        const miniGrid = (list) => h('div', { class: 'sl-mini' }, list.map((s) => h('button', { type: 'button', title: `${s.char} ${s.skinName}`, 'aria-label': `${s.char} ${s.skinName}`, onclick: () => openSkin(s) }, art(s, ''), rchip(s))));
        if (collTab === 'owned') {
            const list = core.ownedSkins();
            const m = core.money(list);
            body.replaceChildren(tabs, ...(list.length ? [
                h('div', { class: 'sl-stats' },
                    h('div', null, h('b', null, fmt(list.length)), h('small', null, '보유 스킨')),
                    h('div', null, h('b', null, gemImg(), fmt(m.gems)), h('small', null, '총 가치')),
                    h('div', null, h('b', null, `${((list.length / core.skins.length) * 100).toFixed(1)}%`), h('small', null, '전체 대비'))),
                h('div', { class: 'sl-seg sl-seg--sm', role: 'group', 'aria-label': '묶어 보기' }, [['type', '타입'], ['tag', '태그'], ['faction', '진영']].map(([v, l]) => h('button', { type: 'button', dataset: { act: `group-${v}` }, 'aria-pressed': String(groupMode === v), onclick: () => { groupMode = v; keepFocus(renderCollection); } }, l))),
                ...core.groupBy(list, groupMode).map(([name, skins]) => h('div', null, h('div', { class: 'sl-dr-sub' }, name, h('small', null, `${skins.length}`)), miniGrid(skins))),
            ] : [h('div', { class: 'sl-empty' }, icon('fa-tshirt'), h('p', null, '보유 표시한 스킨이 없어요'), h('small', null, '카드의 ', icon('fa-check'), ' 버튼으로 표시해보세요'))]));
        } else {
            const list = core.wantedSkins();
            const m = core.money(list);
            const unpriced = list.filter((s) => !s.price).length;
            body.replaceChildren(tabs, ...(list.length ? [
                h('ul', { class: 'sl-cart' }, list.map((s) => h('li', null,
                    h('button', { type: 'button', class: 'sl-cart-art', 'aria-label': `${s.char} ${s.skinName} 자세히`, onclick: () => openSkin(s) }, art(s, '')),
                    h('div', { class: 'sl-cart-txt' }, h('b', null, s.skinName), h('small', null, s.char), saleText(s)),
                    price(s),
                    h('button', { type: 'button', class: 'sl-cart-x', 'aria-label': '찜 해제', title: '찜 해제', onclick: () => core.toggleWanted(s.id) }, icon('fa-times'))))),
                h('div', { class: 'sl-sum' },
                    h('div', null, h('span', null, '필요 다이아'), h('b', null, gemImg(), fmt(m.gems), unpriced ? ` (+${unpriced}개 미정)` : '')),
                    h('div', null, h('span', null, '예상 금액'), h('b', null, `약 ${fmt(m.krw)}원`)),
                    h('div', null, h('span', null, '깡트럭 환산'), h('b', null, `${m.truck.toFixed(2)} 깡트럭`))),
                h('div', { class: 'sl-dr-actions' },
                    h('button', { type: 'button', onclick: () => { const n = core.buyAll(); showToast(`${n}개 스킨을 보유 표시했습니다.`, 'success'); } }, icon('fa-check-double'), ' 모두 보유표시'),
                    h('button', { type: 'button', onclick: () => openShare(list) }, icon('fa-camera'), ' 캡처용')),
            ] : [h('div', { class: 'sl-empty' }, icon('fa-shopping-cart'), h('p', null, '찜한 스킨이 없어요'), h('small', null, '카드의 ', icon('fa-heart'), ' 버튼으로 찜해보세요'))]));
        }
    }
    function openCollection(tab) {
        mode = 'coll';
        collTab = tab;
        show('내 컬렉션');
        renderCollection();
        body.scrollTop = 0;
    }

    /** Collection changed (here, on a card, or in another tab): repaint what's open. */
    function refresh() {
        if (mode === 'skin') keepFocus(renderSkin);
        else if (mode === 'coll') keepFocus(renderCollection);
    }

    return { openSkin, openCollection, refresh };
}
