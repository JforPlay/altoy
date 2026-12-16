/**
 * recap.page.js
 * 한해 돌아보기 (/recap/?year=YYYY) page entry. Loads the year's frozen snapshot
 * (public/data/recap/recap_<year>.json), owns the page state (search, kind, facets,
 * density, 투표 모드, 결과) and the visitor's picks, and wires the full-illust viewer.
 *
 * - Picks: `recapPicks` = {v:1, d:{ [year]: codes[] }} via syncedStorage — Drive-synced
 *   (utils.js SYNCED_KEYS), so each year keeps the visitor's own record.
 * - The snapshot's `form` block turns 투표 모드 on; without it the button becomes
 *   내 선택 기록 (read-only, picks only) and appears only when there are picks.
 * - Plain fetchJSON, not fetchJSONWithCache: a `form` edit must reach visitors without
 *   a DATA_VERSION bump (the IndexedDB cache only clears on a bump).
 * - 투표 결과: a poll year (form block or published totals) keeps the tab. Years in RESULT_YEARS show the
 *   FINAL totals from recap_<year>_results.json (scripts/recap-results.mjs, run once after the poll closes),
 *   fetched on first open; any other poll year shows a waiting note and fetches nothing — there is no
 *   interim count, by user decision. ?view=result opens the tab directly (the tab keeps the URL in step).
 * - Modes (타임라인 / 투표 모드 / 결과) are tabs above the sticky bar, not in it: a mode is picked once,
 *   and the bar stays short for what applies to the current view.
 * - The viewer composites the full painting through skin.expression.js
 *   composeDefaultPainting, imported on first open; no manifest entry → the card image.
 *
 * Siblings: recap.model.js (pure logic, node-tested), recap.view.js (HTML builders).
 */
import { requireElements, loadPageData, fetchJSON, syncedStorage, showElement, toggleElement,
    setupModal, openModal, showToast, getStorageItem, setStorageItem } from '../utils.js';
import { RECAP_YEARS, RESULT_YEARS, pickYear, prepare, FACETS, filterItems, groupTimeline, parsePicks, cleanPicks,
    togglePick, prefillUrl, missingRequired, title } from './recap.model.js';
import * as view from './recap.view.js';

const PICKS_KEY = 'recapPicks';
const HOWTO_KEY = 'recapHowtoSeen'; // UI-only: the 사용법 popup opens by itself once per browser

document.addEventListener('DOMContentLoaded', init);

async function init() {
    const $ = (id) => document.getElementById(id);
    const el = {
        status: $('rc-status'), page: $('rc-page'), years: $('rc-years'), yr: $('rc-yr'), title: $('rc-title'),
        range: $('rc-range'), tiles: $('rc-tiles'), q: $('rc-q'), kind: $('rc-kind'), fbtn: $('rc-fbtn'),
        dens: $('rc-dens'), modes: $('rc-modes'), count: $('rc-count'), reset: $('rc-reset'), panel: $('rc-panel'),
        rail: $('rc-rail'), content: $('rc-content'), tray: $('rc-tray'), prog: $('rc-prog'), clear: $('rc-clear'),
        help: $('rc-help'), go: $('rc-go'), art: $('rc-art'), cap: $('rc-cap'), prev: $('rc-prev'), next: $('rc-next'),
    };
    if (!requireElements(el, 'Recap')) return;

    const params = new URLSearchParams(location.search);
    const year = pickYear(params.get('year'));
    const data = await loadPageData(() => fetchJSON(`data/recap/recap_${year}.json`), el.status, {
        loadingMessage: `${year}년 결산을 불러오는 중...`, contextLabel: 'Recap',
    });
    if (data === null) return;
    const p = prepare(data);
    const canVote = !!p.form;
    const hasResults = RESULT_YEARS.includes(year);
    const showRes = canVote || hasResults; // the tab waits for the final count while the poll runs
    let res = null; // poll totals, fetched on first 결과 open
    let resLoad = null;

    // ----- picks (per year, synced) -----
    const store = syncedStorage(PICKS_KEY, {
        version: 1,
        parse: parsePicks,
        onRemoteChange: (next) => { all = next; codes = cleanPicks(all[year] || [], p); afterPicks(); },
    });
    let all = store.load();
    let codes = cleanPicks(all[year] || [], p);
    function savePicks() {
        const next = { ...all };
        if (codes.length) next[year] = codes; else delete next[year];
        all = next;
        store.save(all);
    }

    const state = { q: '', kind: 'all', sel: Object.fromEntries(FACETS.map((f) => [f.key, new Set()])), vote: false, res: false };
    const readOnly = () => !canVote;
    let flat = [];
    let panelOpen = false;

    // ----- static header -----
    el.years.innerHTML = RECAP_YEARS.map((y) => `<a class="chip${y === year ? ' active' : ''}" href="?year=${y}"${y === year ? ' aria-current="page"' : ''}>${y}</a>`).join('');
    el.yr.textContent = String(year);
    el.title.textContent = p.title;
    el.range.textContent = view.rangeText(p);
    el.tiles.innerHTML = view.heroTiles(p);
    showElement(el.page);

    // ----- drawing -----
    function drawPanel(counts) {
        const active = FACETS.reduce((n, f) => n + state.sel[f.key].size, 0);
        el.fbtn.innerHTML = `필터${active ? `<span class="rc-n">${active}</span>` : ''}`;
        el.fbtn.classList.toggle('is-active', !!active);
        toggleElement(el.reset, !!active || !!state.q || state.kind !== 'all');
        if (panelOpen) el.panel.innerHTML = view.facetPanel(p, state, counts);
    }

    function draw() {
        const r = filterItems(p, state);
        drawPanel(r.counts);
        flat = [];
        let out;
        if (state.res) {
            out = hasResults ? view.results(p, res, flat) : view.resultsPending();
        } else if (state.vote) {
            const lists = p.questions.map((q) => (readOnly()
                ? q.items.filter((it) => codes.includes(it.num))
                : filterItems(p, state, q.items).items));
            out = view.ballot(p, lists, flat, readOnly());
            el.count.textContent = readOnly() ? `내 선택 ${codes.length}개` : `후보 ${out.shown}개 표시`;
            if (!out.shown) out.html += `<p class="rc-empty">${readOnly() ? '이 해에 고른 후보가 없어요.' : '조건에 맞는 후보가 없습니다.'}</p>`;
        } else {
            out = view.timeline(groupTimeline(r.items, p), p, flat);
            el.count.textContent = `함순이 ${r.items.filter((i) => i.kind === 'ship').length} · 스킨 ${r.items.filter((i) => i.kind === 'skin').length}`;
            if (!out.html) out.html = '<p class="rc-empty">조건에 맞는 함순이·스킨이 없습니다.</p>';
        }
        el.rail.innerHTML = out.rail;
        el.content.innerHTML = out.html;
        if (state.vote) refreshPicks();
        watchSections();
    }

    // In-place update so a pick doesn't re-render (and re-scroll) the page.
    function refreshPicks() {
        const perQ = (q) => codes.filter((c) => c[0] === q.key).length;
        el.content.querySelectorAll('.rc-bcard[data-num]').forEach((c) => {
            const it = p.byCode.get(c.dataset.num);
            const on = codes.includes(it.num);
            c.classList.toggle('is-on', on);
            c.classList.toggle('is-full', !readOnly() && !on && perQ(it.q) >= it.q.pick);
            c.querySelector('.rc-bcheck').setAttribute('aria-checked', String(on));
        });
        for (const q of p.questions) {
            const n = perQ(q);
            document.querySelectorAll(`[data-cnt="${q.key}"]`).forEach((e) => {
                e.textContent = e.classList.contains('rc-qc') ? `${n}/${q.pick}` : `${n} / ${q.pick} 선택`;
                e.classList.toggle('is-done', n === q.pick);
            });
        }
        const max = p.questions.reduce((n, q) => n + q.pick, 0);
        const done = p.questions.filter((q) => perQ(q) === q.pick).length;
        const req = missingRequired(codes, p).length;
        el.prog.innerHTML = `${codes.length} / ${max} 선택<small>${req ? `<b class="rc-req-left">필수 ${req}개 남음</b> · ` : ''}질문 ${done}/${p.questions.length}개 다 고름 · Drive 동기화로 다른 기기에도 남아요</small>`;
    }

    const modeBtn = (m) => el.modes.querySelector(`[data-mode="${m}"]`);
    function syncModes() {
        const showVote = canVote || codes.length > 0 || state.vote;
        const mode = state.res ? 'res' : state.vote ? 'vote' : 'timeline';
        toggleElement(modeBtn('vote'), showVote);
        toggleElement(modeBtn('res'), showRes);
        toggleElement(el.modes, showVote || showRes);
        modeBtn('vote').textContent = canVote ? '☆ 투표 모드' : '내 선택 기록';
        el.modes.querySelectorAll('[data-mode]').forEach((b) => {
            b.classList.toggle('is-active', b.dataset.mode === mode);
            b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
        });
        toggleElement(el.tray, state.vote && canVote);
        toggleElement(el.dens, mode === 'timeline'); // the ballot has one card size, the totals none
        document.body.classList.toggle('rc-voting', state.vote && canVote);
        document.body.classList.toggle('rc-results', state.res); // search / filters don't apply to totals
    }

    function afterPicks() {
        resetGo();
        syncModes();
        if (state.vote && readOnly()) draw(); else if (state.vote) refreshPicks();
        if (viewerOpen) renderCap();
    }

    function pick(it) {
        if (!it?.q || readOnly()) return;
        const r = togglePick(codes, it, p);
        if (r.refused) { showToast(`${it.q.name}: 최대 ${it.q.pick}개까지 고를 수 있어요`); return; }
        codes = r.codes;
        savePicks();
        afterPicks();
    }

    // Rail follows the scroll position.
    let io;
    function watchSections() {
        io?.disconnect();
        io = new IntersectionObserver((entries) => entries.forEach((e) => {
            if (!e.isIntersecting) return;
            el.rail.querySelectorAll('a').forEach((a) => a.classList.toggle('is-on', a.dataset.sec === e.target.id));
            el.rail.querySelector(`a[data-sec="${e.target.id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }), { rootMargin: '-35% 0px -60% 0px' });
        el.content.querySelectorAll('.rc-month, .rc-qsec').forEach((s) => io.observe(s));
    }

    // ----- full-illust viewer -----
    let vList = [];
    let vIdx = 0;
    let vGen = 0;
    let vUrl = null;
    let viewerOpen = false;
    let composer = null;
    function releaseArt() {
        vGen++;
        if (vUrl) { URL.revokeObjectURL(vUrl); vUrl = null; }
    }
    document.getElementById('rc-viewer').setAttribute('aria-label', '전체 일러스트');
    setupModal('rc-viewer', { restoreFocus: true, onClose: () => { viewerOpen = false; releaseArt(); el.art.removeAttribute('src'); } });

    /** Default-face composite of the painting (never painting.png bare); null → keep the card image. */
    function composite(it) {
        composer ||= Promise.all([import('./skin.expression.js'), import('../expression-manifest.js')]);
        return composer.then(async ([{ composeDefaultPainting }, { ensureExpressionManifest }]) => {
            const entry = (await ensureExpressionManifest())?.[it.id];
            return entry ? composeDefaultPainting(it.id, entry) : null;
        }).catch((err) => { console.warn('Recap: painting composite failed', err); return null; });
    }
    function renderCap() {
        const it = vList[vIdx];
        const pickable = state.vote && !readOnly() && it.q;
        el.cap.innerHTML = view.caption(it, vIdx + 1, vList.length, pickable ? { on: codes.includes(it.num) } : null);
    }
    async function showArt() {
        releaseArt();
        const gen = vGen;
        const it = vList[vIdx];
        renderCap();
        el.art.alt = `${title(it)} 전체 일러스트`;
        el.art.classList.add('is-loading');
        el.art.src = it.img;
        // Let rapid ←/→ settle first: each composite downloads + decodes a full painting (some 100+ MP).
        await new Promise((r) => setTimeout(r, 250));
        if (gen !== vGen) return;
        const url = await composite(it);
        if (gen !== vGen) { if (url) URL.revokeObjectURL(url); return; }
        if (url) { vUrl = url; el.art.src = url; }
        el.art.classList.remove('is-loading');
    }
    function openViewer(i) {
        vList = flat;
        vIdx = i;
        viewerOpen = true;
        openModal('rc-viewer', { restoreFocus: true, focusFirst: true });
        showArt();
    }
    const step = (d) => { vIdx = (vIdx + d + vList.length) % vList.length; showArt(); };
    el.prev.addEventListener('click', () => step(-1));
    el.next.addEventListener('click', () => step(1));
    document.addEventListener('keydown', (e) => {
        if (!viewerOpen) return;
        if (e.key === 'ArrowLeft') step(-1);
        if (e.key === 'ArrowRight') step(1);
    });
    el.cap.addEventListener('click', (e) => {
        const b = e.target.closest('[data-vpick]');
        if (b) pick(p.byCode.get(b.dataset.vpick));
    });

    // ----- controls -----
    const segment = (group, btn) => group.querySelectorAll('.btn').forEach((x) => x.classList.toggle('is-active', x === btn));
    el.kind.addEventListener('click', (e) => {
        const b = e.target.closest('.btn');
        if (!b) return;
        state.kind = b.dataset.k;
        segment(el.kind, b);
        draw();
    });
    el.dens.addEventListener('click', (e) => {
        const b = e.target.closest('.btn');
        if (!b) return;
        el.content.classList.toggle('rc-compact', b.dataset.d === 'compact');
        segment(el.dens, b);
    });
    function setPanel(open) {
        panelOpen = open;
        toggleElement(el.panel, open);
        el.fbtn.setAttribute('aria-expanded', String(open));
        drawPanel(filterItems(p, state).counts); // not draw(): a full redraw would swallow the click that closed it
    }
    el.fbtn.addEventListener('click', () => setPanel(!panelOpen));
    // A dropdown: a press outside the bar (or Escape) closes it.
    document.addEventListener('pointerdown', (e) => { if (panelOpen && !e.target.closest('.rc-bar')) setPanel(false); });
    document.addEventListener('keydown', (e) => { if (panelOpen && e.key === 'Escape') { setPanel(false); el.fbtn.focus(); } });
    el.panel.addEventListener('click', (e) => {
        const c = e.target.closest('.chip');
        if (!c) return;
        const set = state.sel[c.dataset.f];
        if (set.has(c.dataset.v)) set.delete(c.dataset.v); else set.add(c.dataset.v);
        draw();
    });
    el.reset.addEventListener('click', () => {
        FACETS.forEach((f) => state.sel[f.key].clear());
        state.q = '';
        state.kind = 'all';
        el.q.value = '';
        segment(el.kind, el.kind.querySelector('.btn'));
        draw();
    });
    el.q.addEventListener('input', () => { state.q = el.q.value; draw(); });
    el.content.addEventListener('click', (e) => {
        if (e.target.closest('[data-howto]')) { showHowto(); return; }
        const pk = e.target.closest('[data-pick]');
        if (pk) { pick(p.byCode.get(pk.dataset.pick)); return; }
        const v = e.target.closest('[data-view]');
        if (v) openViewer(Number(v.dataset.view));
    });
    el.clear.addEventListener('click', () => {
        if (!codes.length || !confirm('고른 후보를 모두 지울까요?')) return;
        codes = [];
        savePicks();
        afterPicks();
    });
    // 사용법 popup: opens by itself on the first 투표 모드 entry, then from the tray's 사용법 (always in view)
    // or the intro's 사용법 보기.
    setupModal('rc-howto', { restoreFocus: true });
    const showHowto = () => openModal('rc-howto', { restoreFocus: true, focusFirst: true });
    el.help.addEventListener('click', showHowto);

    // Required questions left empty: the first press warns and scrolls there, the second opens the form
    // (the form asks for them anyway; picking here is easier with the art in view).
    const GO_LABEL = el.go.textContent;
    let goWarned = false;
    function resetGo() { goWarned = false; el.go.textContent = GO_LABEL; }
    el.go.addEventListener('click', () => {
        const missing = missingRequired(codes, p);
        if (missing.length && !goWarned) {
            goWarned = true;
            el.go.textContent = '그래도 폼으로 가기 ↗';
            showToast(`필수 질문이 비어 있어요: ${missing.map((q) => q.name).join(', ')} — 여기서 고르거나 폼에서 골라도 돼요`);
            document.getElementById(`q-${missing[0].key}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
            return;
        }
        const lost = p.questions.filter((q) => codes.some((c) => c[0] === q.key) && !p.form.entries[q.key]).map((q) => q.name);
        if (lost.length) showToast(`폼에 없는 질문이라 빠져요: ${lost.join(', ')}`);
        window.open(prefillUrl(p.form, codes, p), '_blank', 'noopener');
    });

    // ----- modes (the 결과 totals are fetched on first open) -----
    function syncUrl() {
        const u = new URL(location.href);
        if (state.res) u.searchParams.set('view', 'result'); else u.searchParams.delete('view');
        history.replaceState(null, '', u);
    }
    async function setMode(mode) {
        if (mode === 'res' && hasResults && !res) {
            modeBtn('res').disabled = true;
            try {
                res = await (resLoad ||= fetchJSON(`data/recap/recap_${year}_results.json`));
            } catch (err) {
                resLoad = null;
                console.warn('Recap: results failed to load', err);
                showToast('결과를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
                return;
            } finally {
                modeBtn('res').disabled = false;
            }
        }
        state.vote = mode === 'vote';
        state.res = mode === 'res';
        if (state.res && panelOpen) setPanel(false);
        syncUrl();
        syncModes();
        draw();
        if (state.vote && canVote && getStorageItem(HOWTO_KEY, '') !== '1') { setStorageItem(HOWTO_KEY, '1'); showHowto(); }
    }
    el.modes.addEventListener('click', (e) => {
        const b = e.target.closest('[data-mode]');
        if (b && !b.classList.contains('is-active')) setMode(b.dataset.mode);
    });

    syncModes();
    draw();
    if (showRes && params.get('view') === 'result') setMode('res');
    if (!canVote) modeBtn('vote').title = `${year}년 투표에서 고른 후보 보기`;
}
