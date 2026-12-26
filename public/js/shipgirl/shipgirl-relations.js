import {
    requireElements, loadPageData, fetchJSONWithCache, resolveUrl, setupDropdown,
    getUrlParam, setUrlParams, showElement, hideElement, showToast, normalizeRomanNumerals,
} from '../utils.js';
import {
    ALL_ON, SOURCES, SOURCE_COLOR, SOURCE_LABEL, parseGraph, resolveDeepLink, loadMatchingEvidence,
} from './shipgirl-relations.model.js';
import { createRelmapView } from './shipgirl-relations.canvas.js';
import { panelHtml } from './shipgirl-relations.panel.js';

document.addEventListener('DOMContentLoaded', init);

async function init() {
    const el = {
        wrap: document.getElementById('relmap-wrap'),
        canvas: document.getElementById('relmap-canvas'),
        status: document.getElementById('relmap-status'),
        tip: document.getElementById('relmap-tip'),
        panel: document.getElementById('relmap-panel'),
        search: document.getElementById('relmap-search'),
        searchDropdown: document.getElementById('relmap-search-dropdown'),
        chips: document.getElementById('relmap-chips'),
        min: document.getElementById('relmap-min'),
        minValue: document.getElementById('relmap-min-value'),
        count: document.getElementById('relmap-count'),
        fit: document.getElementById('relmap-fit'),
    };
    if (!requireElements(el, 'ShipgirlRelations')) return;

    const model = await loadPageData(
        async () => parseGraph(await fetchJSONWithCache(resolveUrl('data/relmap/relmap_graph.json'))),
        el.status,
        { loadingMessage: '관계도를 불러오는 중...', errorMessage: '관계도 데이터를 불러오지 못했습니다.', contextLabel: 'ShipgirlRelations' },
    );
    if (model === null) return;

    const state = {
        on: { ...ALL_ON }, minScore: 0, showClasses: true, focus: null,
        evidence: null, evidenceState: 'idle', folded: false,
    };
    const isSheet = matchMedia('(max-width: 700px)'); // the panel is a bottom sheet (shipgirl-relations.css)
    const audio = new Audio();
    const view = createRelmapView({
        wrap: el.wrap, canvas: el.canvas, tip: el.tip, model,
        onSelect: (n) => select(n, false),
        onNation: (nat) => view.flyToNation(nat),
    });

    let evidencePromise = null;
    function ensureEvidence() {
        const url = resolveUrl('data/relmap/relmap_evidence.json');
        evidencePromise ??= loadMatchingEvidence((force) => fetchJSONWithCache(url, { forceRefresh: force }), model.id)
            .then((ev) => { state.evidence = ev; state.evidenceState = 'ready'; })
            .catch((err) => {
                console.warn('ShipgirlRelations: evidence load failed', err);
                state.evidenceState = 'error';
                evidencePromise = null;
            })
            .finally(renderPanel);
        if (state.evidenceState !== 'ready') state.evidenceState = 'loading';
        return evidencePromise;
    }

    function select(n, fly = true) {
        state.focus = n;
        view.setFocus(n);
        setUrlParams({ gid: n ? n.gid : null });
        if (!n) { hideElement(el.panel); audio.pause(); return; }
        if (state.evidenceState !== 'ready') ensureEvidence();
        renderPanel();
        el.panel.scrollTop = 0;
        showElement(el.panel);
        if (fly) view.flyToNode(n, coveredHeight());
        else view.reveal(n, coveredHeight());
    }
    /** px of the map's lower edge under the phone sheet; its open height is fixed because evidence still fills it. */
    function coveredHeight() {
        if (!isSheet.matches) return 0;
        return state.folded ? el.panel.offsetHeight : window.innerHeight * 0.45;
    }
    function setFolded(folded) {
        state.folded = folded;
        el.panel.classList.toggle('is-folded', folded);
        el.panel.querySelector('.relmap-fold').setAttribute('aria-expanded', String(!folded));
        if (!folded) view.reveal(state.focus, coveredHeight());
    }
    function renderPanel() {
        const n = state.focus;
        if (!n) return;
        const links = n.adj.filter((l) => l.vis).sort((a, b) => b.s - a.s);
        const hadFocus = el.panel.contains(document.activeElement);
        el.panel.innerHTML = panelHtml({
            node: n, model, links, evidence: state.evidence, evidenceState: state.evidenceState,
            on: state.on, showClasses: state.showClasses, folded: state.folded, href: resolveUrl,
        });
        if (hadFocus) el.panel.querySelector('.relmap-close').focus({ preventScroll: true });
    }
    el.panel.addEventListener('click', (e) => {
        const playBtn = e.target.closest('.relmap-play');
        if (playBtn) {
            audio.src = playBtn.dataset.audio;
            // AbortError: another line was picked before this one started.
            audio.play().catch((err) => { if (err.name !== 'AbortError') showToast('음성을 재생하지 못했습니다.', 'error'); });
            return;
        }
        if (e.target.closest('.relmap-close')) { select(null); return; }
        if (e.target.closest('a')) return;
        if (e.target.closest('.relmap-fold') || (state.folded && e.target.closest('.relmap-head'))) { setFolded(!state.folded); return; }
        const rowEl = e.target.closest('.relmap-row');
        if (rowEl) select(model.nodes[Number(rowEl.dataset.i)]);
    });

    let swipeY = null;
    el.panel.addEventListener('pointerdown', (e) => {
        swipeY = isSheet.matches && e.target.closest('.relmap-head') ? e.clientY : null;
    });
    el.panel.addEventListener('pointermove', (e) => {
        if (swipeY === null || Math.abs(e.clientY - swipeY) < 24) return;
        setFolded(e.clientY > swipeY);
        swipeY = null;
    });
    el.panel.addEventListener('pointerup', () => { swipeY = null; });

    function applyFilter() {
        const visible = view.setFilter(state.on, state.minScore, state.showClasses);
        el.count.textContent = `함순이 ${model.nodes.length.toLocaleString()}명 · 연결 ${visible.toLocaleString()}개`;
        renderPanel();
    }
    renderChips(el.chips, state, applyFilter);
    el.min.addEventListener('input', () => {
        state.minScore = Number(el.min.value);
        el.minValue.textContent = el.min.value;
        applyFilter();
    });
    el.fit.addEventListener('click', () => { select(null); view.fitAll(); });

    // No select-while-typing: "Z1" is also the start of "Z13".
    const key = (s) => normalizeRomanNumerals(String(s).trim()).toLowerCase();
    const rank = (name, k) => (name === k ? 0 : name.startsWith(k) ? 1 : 2);
    setupDropdown({
        input: el.search,
        dropdown: el.searchDropdown,
        items: model.nodes,
        getLabel: (n) => n.name,
        filterItems: (q, items) => {
            const k = key(q);
            if (!k) return items;
            return items.filter((n) => key(n.name).includes(k))
                .sort((a, b) => rank(key(a.name), k) - rank(key(b.name), k));
        },
        onSelect: (n) => { el.search.value = ''; el.search.blur(); select(n); },
        maxResults: 30,
    });

    applyFilter();
    const deepLinked = resolveDeepLink(model, getUrlParam('gid'));
    if (deepLinked) select(deepLinked);
}

function renderChips(container, state, onChange) {
    for (const key of [...SOURCES, 'class']) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'chip active';
        chip.setAttribute('aria-pressed', 'true');
        const swatch = document.createElement('span');
        swatch.className = 'relmap-swatch';
        swatch.style.background = SOURCE_COLOR[key];
        chip.append(swatch, SOURCE_LABEL[key]);
        chip.addEventListener('click', () => {
            const on = key === 'class' ? (state.showClasses = !state.showClasses) : (state.on[key] = !state.on[key]);
            chip.classList.toggle('active', on);
            chip.setAttribute('aria-pressed', String(on));
            onChange();
        });
        container.appendChild(chip);
    }
}
