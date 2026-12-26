import { debounce, fetchJSONWithCache, getStorageItem, setStorageItem, syncedStorage, loadPageData,
    requireElements, resolveUrl, shipgirlInfoUrl, normalizeRomanNumerals, renderInBatches, showToast } from '../utils.js';
import { loadReleaseDates } from './skin.data.js';
import { baseGid } from './skin.gid.js';
import { SORTS, OWN_OPTIONS, enrich, createFacets, filterAndCount, money, groupBy, stateFromParams, paramsFromState,
    parseCollection, serializeCollection, toggleOwned as ownToggle, toggleWanted as wantToggle, buyAll as buyAllWanted } from './skin.list.model.js';
import { h, icon, fmt, gemImg, TAG_SHORT, galleryCard, shopCard, listRow, listHead, syncActs } from './skin.list.cards.js';
import { createRail } from './skin.list.rail.js';
import { createQuick, quickLabel } from './skin.list.quick.js';

const COLLECTION_KEY = 'skinCollection';
const VIEW_KEY = 'skinListView';
const VIEWS = [['gallery', 'fa-th-large', '갤러리'], ['card', 'fa-th', '카드'], ['list', 'fa-list', '목록']];
const SECTION_NOTES = { '판매중': '한정 신상 · 복각', '기타': '콜라보 · 배포 · 상설화' };

function createStore(skins, facets, state) {
    const byId = new Map(skins.map((s) => [s.id, s]));
    const listeners = new Set();
    const collListeners = new Set();
    let last = null;
    const storage = syncedStorage(COLLECTION_KEY, {
        parse: parseCollection,
        onRemoteChange: (next) => { coll.owned = next.owned; coll.wanted = next.wanted; notifyColl(); },
    });
    const coll = storage.load();

    const emit = () => { last = filterAndCount(skins, facets, state, coll); listeners.forEach((cb) => cb(last)); };
    function notifyColl() {
        collListeners.forEach((cb) => cb());
        if (state.own !== 'all') emit();
    }
    const changed = () => { storage.save(serializeCollection(coll)); notifyColl(); };

    return {
        skins, byId, facets, state, coll,
        facet: (key) => facets.find((f) => f.key === key),
        get last() { return last; },
        onChange: (cb) => listeners.add(cb),
        onCollection: (cb) => collListeners.add(cb),
        emit,

        toggle(key, value) { const set = state.sel[key]; if (set.has(value)) set.delete(value); else set.add(value); emit(); },
        addFilters(key, values) { values.forEach((v) => state.sel[key].add(v)); emit(); },
        clearFacet(key) { state.sel[key].clear(); emit(); },
        clearFilters({ query = false } = {}) {
            for (const k in state.sel) state.sel[k].clear();
            state.own = 'all';
            state.ex = false;
            if (query) state.q = '';
            emit();
        },
        setQuery(q) { state.q = q; emit(); },
        setSort(v) { state.sort = v; emit(); },
        setOwn(v) { state.own = v; emit(); },
        setEx(v) { state.ex = !!v; emit(); },
        activeList: () => facets.flatMap((f) => [...state.sel[f.key]].map((value) => ({ key: f.key, label: f.label, value }))),

        isOwned: (id) => coll.owned.has(id),
        isWanted: (id) => coll.wanted.has(id),
        toggleOwned(id) { ownToggle(coll, id); changed(); },
        toggleWanted(id) { if (wantToggle(coll, id)) changed(); },
        buyAll() { const n = buyAllWanted(coll); if (n) changed(); return n; },
        ownedSkins: () => [...coll.owned].map((id) => byId.get(id)).filter(Boolean),
        wantedSkins: () => [...coll.wanted].map((id) => byId.get(id)).filter(Boolean),
        money,
        groupBy,

        detailUrl(s) {
            const c = encodeURIComponent(normalizeRomanNumerals(s.char));
            return resolveUrl(`skin/skin-detail-viewer/?character=${c}&skin=${encodeURIComponent(s.fullName)}&gid=${s.gid}`);
        },

        shipUrl(s) {
            const gid = baseGid(skins.filter((o) => o.char === s.char).map((o) => o.id));
            return shipgirlInfoUrl(normalizeRomanNumerals(s.char), gid);
        },
    };
}

document.addEventListener('DOMContentLoaded', async () => {
    const dom = {
        root: document.getElementById('skin-list'),
        status: document.getElementById('sl-status'),
        drawer: document.getElementById('sl-drawer'),
        paintModal: document.getElementById('sl-paint-modal'),
        shareModal: document.getElementById('sl-share-modal'),
    };
    if (!requireElements(dom, 'Skin list')) return;

    const data = await loadPageData(
        () => Promise.all([
            fetchJSONWithCache('data/skin/skin_voiceline_data_subset.json'),
            fetchJSONWithCache('data/skin/skin_labels.json'),
            loadReleaseDates(),
        ]),
        dom.status,
        { contextLabel: 'Skin list', loadingMessage: '데이터 불러오는 중...' },
    );
    if (!data) return;
    const [rawSkins, labelJson, dates] = data;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const labels = labelJson?.entries || {};
    const skins = rawSkins.map((r, i) => enrich(r, i, labels, dates || {}, today));
    const facets = createFacets(skins);
    const core = createStore(skins, facets, stateFromParams(new URLSearchParams(location.search), facets));
    dom.status.remove();
    mountPage(dom.root, core);
    core.emit();
});

function mountPage(root, core) {
    const mobileMq = matchMedia('(max-width: 900px)');
    let view = getStorageItem(VIEW_KEY, 'gallery');
    if (!VIEWS.some(([v]) => v === view)) view = 'gallery';

    let drawerReady = null;
    const withDrawer = (use) => (drawerReady ||= import('./skin.list.drawer.js').then((m) => m.createDrawer(core, root)))
        .then(use, (error) => {
            console.error('Skin drawer failed to load', error);
            drawerReady = null;
            showToast('상세 화면을 불러오지 못했습니다. 다시 눌러 주세요.', 'error');
        });
    const openSkin = (s) => withDrawer((d) => d.openSkin(s));
    const openCollection = (tab) => withDrawer((d) => d.openCollection(tab));

    const clearAll = () => core.clearFilters();
    const rail = createRail(core, { clearAll, closeSheet: () => setSheet(false) });
    const backdrop = h('div', { class: 'sl-backdrop', onclick: () => setSheet(false) });
    function setSheet(open) {
        if (root.classList.contains('sl-sheet-open') === open) return;
        root.classList.toggle('sl-sheet-open', open);
        main.inert = open;
        (open ? rail.sheetClose : filterBtn).focus();
    }
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setSheet(false); });

    const search = h('input', { type: 'search', class: 'sl-search', placeholder: '함순이 또는 스킨 이름', value: core.state.q, 'aria-label': '이름 검색', oninput: debounce((e) => core.setQuery(e.target.value), 200) });
    const sort = h('select', { class: 'sl-select', 'aria-label': '정렬', onchange: (e) => core.setSort(e.target.value) }, SORTS.map(([v, l]) => h('option', { value: v, selected: core.state.sort === v }, l)));
    const filterBtn = h('button', { type: 'button', class: 'sl-filter-btn', onclick: () => setSheet(true) });
    const viewSeg = h('div', { class: 'sl-seg sl-view', role: 'group', 'aria-label': '보기 방식' });
    const wardrobeBtn = h('button', { type: 'button', class: 'sl-coll-btn', onclick: () => openCollection('owned') });
    const cartBtn = h('button', { type: 'button', class: 'sl-coll-btn', onclick: () => openCollection('cart') });
    const countEl = h('div', { class: 'sl-total', role: 'status' });
    const chipsRow = h('div', { class: 'sl-chiprow' });
    const quick = createQuick(core, () => renderChips());
    const quickEdit = h('button', { type: 'button', class: 'sl-qedit', title: '빠른 필터 편집', 'aria-label': '빠른 필터 편집', onclick: () => quick.open() }, icon('fa-pen'));

    function renderViewSeg() {
        viewSeg.replaceChildren(...VIEWS.map(([v, ic, l]) => h('button', {
            type: 'button', 'aria-pressed': String(view === v), title: l,
            onclick: () => { view = v; setStorageItem(VIEW_KEY, v); renderViewSeg(); renderResults(core.last.results); },
        }, icon(ic), h('span', null, ` ${l}`))));
    }
    renderViewSeg();

    const onSale = core.skins.filter((s) => s.sale === '판매중').length;
    const hero = h('header', { class: 'sl-hero' },
        h('span', { class: 'sl-mark', 'aria-hidden': 'true' }, icon('fa-images')),
        h('div', { class: 'sl-hero-txt' },
            h('h1', { class: 'sl-title' }, '스킨 모음집'),
            h('p', { class: 'sl-subtitle' }, '함순이 스킨 ', h('b', null, `${fmt(core.skins.length)}벌`), ' · 지금 판매중 ', h('b', null, `${onSale}벌`))),
        h('div', { class: 'sl-hero-acts' }, wardrobeBtn, cartBtn));

    const head = h('div', { class: 'sl-head' },
        h('div', { class: 'sl-toolbar' },
            h('label', { class: 'sl-search-wrap' }, icon('fa-search'), search),
            filterBtn,
            h('label', { class: 'sl-sort' }, h('span', null, '정렬'), sort),
            viewSeg),
        h('div', { class: 'sl-chipline' }, countEl, chipsRow, quickEdit));

    const results = h('div', { class: 'sl-results' });
    const scroller = h('div', { class: 'sl-scroll scroll-styled' }, results);
    const main = h('main', { class: 'sl-main' }, hero, head, scroller);
    root.append(h('div', { class: 'sl' }, rail.el, main), backdrop);

    function renderResults(list) {
        const make = view === 'list' ? listRow : view === 'card' ? shopCard : galleryCard;
        results.className = `sl-results sl-results--${view}`;
        if (!mobileMq.matches) scroller.scrollTop = 0;
        else if (results.getBoundingClientRect().top < 0) window.scrollTo({ top: 0 });
        if (!list.length) {
            results._batches?.disconnect();
            const q = core.state.q.trim();
            results.replaceChildren(h('div', { class: 'sl-empty' }, icon('fa-search'),
                h('p', null, q ? `'${q}'에 맞는 스킨이 없어요` : '조건에 맞는 스킨이 없어요'),
                h('button', { type: 'button', class: 'sl-empty-btn', onclick: () => { search.value = ''; core.clearFilters({ query: true }); } },
                    icon('fa-undo-alt'), q ? ' 검색어와 필터 모두 해제' : ' 필터 모두 해제')));
            return;
        }
        const items = view === 'list' && !mobileMq.matches ? [{ colhead: true }] : [];
        if (core.state.sort === 'default') {
            const size = new Map();
            for (const s of list) size.set(s.sale, (size.get(s.sale) || 0) + 1);
            let cur = null;
            for (const s of list) {
                if (s.sale !== cur) { cur = s.sale; items.push({ header: cur, n: size.get(cur) }); }
                items.push(s);
            }
        } else items.push(...list);
        const row = (it) => {
            if (it.colhead) return listHead();
            if (it.header) return h('div', { class: 'sl-sec' }, h('b', null, it.header), SECTION_NOTES[it.header] && h('span', null, SECTION_NOTES[it.header]), h('small', null, `${fmt(it.n)}벌`));
            return make(core, it, openSkin);
        };
        renderInBatches(results, items, (it) => results.append(row(it)), { root: mobileMq.matches ? null : scroller, batch: view === 'list' ? 60 : 48 });
    }
    mobileMq.addEventListener('change', () => { setSheet(false); renderResults(core.last.results); });

    function updateFade() {
        const max = chipsRow.scrollWidth - chipsRow.clientWidth;
        chipsRow.classList.toggle('is-clipped', max > 1 && chipsRow.scrollLeft < max - 1);
    }
    chipsRow.addEventListener('scroll', updateFade, { passive: true });
    window.addEventListener('resize', updateFade);

    function renderCollButtons() {
        const m = core.money(core.wantedSkins());
        wardrobeBtn.replaceChildren(icon('fa-tshirt'), h('span', null, '옷장'), h('b', null, fmt(core.coll.owned.size)));
        cartBtn.replaceChildren(...[icon('fa-shopping-cart'), h('span', null, '장바구니'), h('b', null, fmt(core.coll.wanted.size)), m.gems && h('small', null, gemImg(), fmt(m.gems))].filter(Boolean));
    }

    const activeCount = () => core.activeList().length + (core.state.own !== 'all') + core.state.ex;

    function renderChips() {
        const act = core.activeList();
        const n = activeCount();
        const chip = (label, value, onclick) => h('button', { type: 'button', class: 'sl-qchip is-on', title: '해제', onclick }, h('small', null, label), ` ${value} `, icon('fa-times'));
        const quickOff = quick.list().filter(([k, v]) => !core.state.sel[k].has(v));
        chipsRow.replaceChildren(...[
            core.state.own !== 'all' && chip('내 컬렉션', OWN_OPTIONS.find(([v]) => v === core.state.own)[1], () => core.setOwn('all')),
            core.state.ex && chip('대사', 'ex 있음', () => core.setEx(false)),
            ...act.map((a) => chip(a.label, TAG_SHORT[a.value] || a.value, () => core.toggle(a.key, a.value))),
            n > 1 && h('button', { type: 'button', class: 'sl-chip-clear', onclick: clearAll }, '모두 해제'),
            (quickOff.length || !n) && h('span', { class: 'sl-quick-label' }, n ? '' : '빠른 필터'),
            ...quickOff.map(([k, v]) => h('button', { type: 'button', class: 'sl-qchip', title: `${core.facet(k).label}: ${v}`, onclick: () => core.toggle(k, v) }, icon('fa-plus'), ` ${quickLabel(v)}`)),
        ].filter(Boolean));
        chipsRow.scrollLeft = 0;
        updateFade();
    }

    core.onChange((result) => {
        const list = result.results;
        const n = activeCount();
        rail.sync(result, n);
        filterBtn.replaceChildren(icon('fa-sliders-h'), ' 필터', n ? h('b', null, n) : '');
        countEl.replaceChildren(h('b', null, fmt(list.length)), h('span', null, '벌'));
        renderChips();

        const qs = paramsFromState(core.state).toString();
        history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}`);
        renderResults(list);
    });

    core.onCollection(() => {
        renderCollButtons();
        for (const el of results.querySelectorAll('[data-skin-id]')) {
            const s = core.byId.get(Number(el.dataset.skinId));
            if (s) syncActs(core, el.querySelector('.sl-acts'), s);
        }
        drawerReady?.then((d) => d.refresh());
    });
    renderCollButtons();
}
