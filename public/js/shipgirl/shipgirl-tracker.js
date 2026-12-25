/**
 * shipgirl-tracker.js
 * 함순이 육성트래커 page entry: owns the state (progress mask, investment records, named
 * lists + saved filters, current filter/search/view), persists it, and draws the page.
 *
 * Progress and investment live in plain maps, never in the DOM, because only the cards
 * near the viewport exist (`more`). Every change to a ship goes through `changeShips`.
 *
 * Siblings: tracker-model.js (pure logic), tracker-investment.js (ladder rules),
 * tracker-cards.js (HTML), tracker-search.js, tracker-popover.js, and two loaded on first
 * use: tracker-scores.js (점수판 / 연구 목표) and tracker-sheet-io.js (시트 가져오기).
 */
import { fetchJSON, getStorageItem, setStorageItem, syncedStorage, loadPageData, requireElements, escapeHtml, debounce,
    openModal, closeModal, setupModal, toggleElement, showToast, lockBodyScroll, unlockBodyScroll } from '../utils.js';
import { parseInvestment, sumInvestment, rosterTotal, applyMaskChange, toggleStep, stepRung, AFF_LABELS, SKL_LABELS, MEMO_MAX } from './tracker-investment.js';
import { ShipgirlTrackerUtils } from './shipgirl-tracker-utils.js';
import { createStatusMenu } from './shipgirl-tracker.status-menu.js';
import { createRoster, createFacets, normalizeFilter, sameFilter, filterSize, filterAndCount, parseLists, toggleInList,
    computeScores, wallRank, WALL_METRICS, NAME_MAX } from './tracker-model.js';
import { shipHtml, panelHtml, patchShip } from './tracker-cards.js';
import { openPopover } from './tracker-popover.js';
import { setupNameSearch } from './tracker-search.js';

const SAVE_KEY = 'shipgirlTrackerProgress'; // shared with research-tracker.js and fleet-sim
const INVEST_KEY = 'shipgirlInvestment';
const LISTS_KEY = 'shipgirlTrackerLists';
const GOAL_KEY = 'shipgirlTrackerSelectedGoal';
// Device preferences: deliberately not in SYNCED_KEYS.
const FILTER_KEY = 'shipgirlTrackerFilters';
const VIEW_KEY = 'shipgirlTrackerView';
const WALL_METRIC_KEY = 'shipgirlTrackerWallMetric';
const FOLD_KEY = 'shipgirlTrackerFolds'; // { facet key | 'side': open }

// Lists every visitor has, filled from the records themselves: scope id = record field.
const BUILT_IN = {
    fav: { icon: 'fa-star', name: '즐겨찾기', how: '별을 눌러 담아 보세요.' },
    memo: { icon: 'fa-pen', name: '메모 있음', how: '메모를 눌러 적어 보세요.' },
};

const VIEWS = ['cards', 'ledger', 'wall'];
const BATCH = { cards: 24, ledger: 40, wall: 120 };
const DRAW_AHEAD = 1200; // px below the viewport kept drawn
const LONG_PRESS_MS = 500;

document.addEventListener('DOMContentLoaded', async () => {
    const $ = (id) => document.getElementById(id);
    const els = {
        root: $('tracker'), side: $('tk-side'), backdrop: $('tk-backdrop'), main: $('tk-main'), head: $('tk-head'),
        list: $('ship-list-container'), spacer: $('tk-spacer'), empty: $('tracker-empty'),
        facets: $('filter-facets'), listNav: $('list-nav'), listTabs: $('list-tabs'), savedNav: $('saved-nav'),
        chips: $('filter-chips'), panel: $('tk-panel'), panelBody: $('tk-panel-body'), panelBackdrop: $('tk-panel-backdrop'),
    };
    if (!requireElements(els, 'Shipgirl tracker')) return;

    const data = await loadPageData(async () => {
        const [ships, nations, types, attrs] = await Promise.all([
            'data/ship_group_data.json',
            'data/mapping/nationality_mapping.json',
            'data/mapping/ship_type_mapping.json',
            'data/mapping/attr_type_mapping.json',
        ].map((path) => fetchJSON(path)));
        return { ships, maps: { nations, types, attrs } };
    }, els.list, { contextLabel: 'Shipgirl tracker' });
    if (!data) return;

    const { maps } = data;
    const roster = createRoster(data.ships, maps);
    const byGid = new Map(roster.map((s) => [s.gid, s]));
    const facets = createFacets(roster, maps);
    const rarityByGid = Object.fromEntries(roster.map((s) => [s.gid, s.rarity]));
    const phone = matchMedia('(max-width: 900px)');
    const statusMenu = createStatusMenu();

    // ===== State =====

    const progressStore = syncedStorage(SAVE_KEY, {
        parse: ShipgirlTrackerUtils.parseProgress,
        onRemoteChange: (next) => { progress = next; refreshAll(); },
    });
    const investmentStore = syncedStorage(INVEST_KEY, {
        parse: parseInvestment,
        version: 1,
        onRemoteChange: (next) => { investment = next; refreshAll(); },
    });
    const listStore = syncedStorage(LISTS_KEY, {
        parse: parseLists,
        version: 1,
        onRemoteChange: (next) => { store = next; refreshAll(); },
    });
    let progress = progressStore.load();
    let investment = investmentStore.load();
    let store = listStore.load();

    const saved = readJson(FILTER_KEY);
    const state = {
        filter: normalizeFilter(saved, facets),
        scope: typeof saved?.scope === 'string' ? saved.scope : 'all',
        view: VIEWS.includes(getStorageItem(VIEW_KEY, '')) ? getStorageItem(VIEW_KEY, '') : 'cards',
        metric: WALL_METRICS[getStorageItem(WALL_METRIC_KEY, '')] ? getStorageItem(WALL_METRIC_KEY, '') : 'lv',
        stepping: true, // 요약: a press steps the ladder (false = opens the panel)
    };
    let listed = new Set();  // gids in any named list
    let results = [];        // what matches, in drawing order
    let drawn = 0;           // how many of them are in the DOM
    let ranks = new Map();   // 요약 order, frozen between sorts so tiles never move mid-sweep
    let panelGid = null;

    function readJson(key) {
        try { return JSON.parse(getStorageItem(key, 'null')); } catch { return null; }
    }
    const stateOf = (gid) => ({ mask: progress[gid] || 0, rec: investment[gid] || {}, listed: listed.has(gid) });
    const listSize = (l) => l.gids.filter((g) => byGid.has(g)).length;
    const currentList = () => store.lists.find((l) => l.id === state.scope);
    const cardOf = (gid) => els.list.querySelector(`[data-ship-id="${gid}"]`);
    const html = (gid) => shipHtml(state.view, byGid.get(gid), stateOf(gid),
        { types: maps.types, metric: WALL_METRICS[state.metric], stepping: state.stepping });

    function scopeGids(scope) {
        if (Object.hasOwn(BUILT_IN, scope)) return new Set(roster.filter((s) => investment[s.gid]?.[scope]).map((s) => s.gid));
        const list = store.lists.find((l) => l.id === scope);
        return list ? new Set(list.gids) : null;
    }
    const query = (filter = state.filter, terms = search.terms()) =>
        filterAndCount(roster, facets, { filter, ids: scopeGids(state.scope), terms }, stateOf);

    // ===== Changing ships =====

    /**
     * The one write path for progress and investment.
     * @param {string[]} gids
     * @param {(now: {mask: number, rec: object}) => {mask?: number, rec?: object}} change
     *   returns the new mask and/or a patch for the record
     */
    function changeShips(gids, change) {
        for (const gid of gids) {
            const now = stateOf(gid);
            const next = change(now);
            if (next.mask != null) {
                if (next.mask) progress[gid] = next.mask; else delete progress[gid];
            }
            if (next.rec) {
                // Sparse on purpose: empty fields and empty records are not stored.
                const rec = Object.fromEntries(Object.entries({ ...now.rec, ...next.rec }).filter(([, v]) => v));
                if (Object.keys(rec).length) investment[gid] = rec; else delete investment[gid];
            }
        }
        progressStore.save(progress);
        investmentStore.save(investment);
    }
    const setLevel = (gid, { mask, cap }) => changeOne(gid, () => ({ mask, rec: { cap } }));

    /** Change one ship and repaint it where it stands, even if it no longer matches the filter. */
    function changeOne(gid, change) {
        changeShips([gid], change);
        repaint([gid]);
        renderSide(query().counts);
        renderSummary();
    }

    function repaint(gids) {
        for (const gid of gids) {
            const el = cardOf(gid);
            if (el) patchShip(el, html(gid));
        }
        if (panelGid && gids.includes(panelGid)) renderPanel();
    }

    function saveLists() {
        listStore.save(store);
        listed = new Set(store.lists.flatMap((l) => l.gids));
    }

    /** Another tab, a bulk action or an import replaced a whole store. */
    function refreshAll() {
        listed = new Set(store.lists.flatMap((l) => l.gids));
        update({ keepPlace: true });
        renderSummary();
        if (panelGid) renderPanel();
    }

    // ===== Drawing =====

    /** Re-run the filter and redraw. `keepPlace`: leave the scroll position alone. */
    function update({ keepPlace = false } = {}) {
        if (state.scope !== 'all' && !scopeGids(state.scope)) state.scope = 'all';
        const q = query();
        const before = results;
        results = q.results;
        if (state.view === 'wall') {
            if (!ranks.size) rankWall();
            results = [...results].sort((a, b) => ranks.get(a.gid) - ranks.get(b.gid));
        }
        renderSide(q.counts);
        renderLine();
        setStorageItem(FILTER_KEY, JSON.stringify({ ...state.filter, scope: state.scope }));

        const same = keepPlace && els.list.dataset.view === state.view
            && results.length === before.length && results.every((s, i) => s === before[i]);
        renderEmpty();
        if (same) { repaint(results.slice(0, drawn).map((s) => s.gid)); return; }
        const place = keepPlace ? drawn : 0;
        if (!keepPlace) backToResults();
        els.list.dataset.view = state.view;
        els.list.replaceChildren();
        drawn = 0;
        more(Math.max(place, BATCH[state.view]));
    }

    function rankWall() {
        const metric = WALL_METRICS[state.metric];
        ranks = new Map(roster.map((s) => { const { mask, rec } = stateOf(s.gid); return [s.gid, wallRank(metric, mask, rec)]; }));
    }

    /** Append the next cards; the spacer stands in for the rest so the scrollbar never jumps. */
    function more(n = BATCH[state.view]) {
        els.list.insertAdjacentHTML('beforeend', results.slice(drawn, drawn + n).map((s) => html(s.gid)).join(''));
        drawn = Math.min(results.length, drawn + n);
        const first = els.list.firstElementChild;
        const grid = getComputedStyle(els.list);
        const columns = grid.gridTemplateColumns.split(' ').length;
        const left = Math.ceil((results.length - drawn) / columns);
        els.spacer.style.height = `${first ? left * (first.offsetHeight + (parseFloat(grid.rowGap) || 0)) : 0}px`;
        requestAnimationFrame(fill);
    }
    const fill = () => {
        if (drawn < results.length && els.spacer.getBoundingClientRect().top < window.innerHeight + DRAW_AHEAD) more();
    };

    /** After a filter change, show the first result under the sticky tools. */
    function backToResults() {
        if (!phone.matches) { els.main.scrollTop = Math.min(els.main.scrollTop, els.head.offsetHeight); return; }
        const nav = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--navbar-height')) || 64;
        const over = els.head.getBoundingClientRect().bottom - nav;
        if (over < 0) window.scrollBy({ top: over, behavior: 'instant' });
    }

    function renderEmpty() {
        toggleElement(els.empty, !results.length);
        if (results.length) return;
        const narrowed = filterSize(state.filter) || search.terms().length;
        const scoped = state.scope !== 'all';
        els.empty.innerHTML = `<p>${narrowed ? `${scoped ? '이 목록에는 ' : ''}조건에 맞는 함순이가 없습니다.`
            : '아직 비어 있습니다. 전체에서 함순이의 ' + (BUILT_IN[state.scope]?.how || '책갈피를 눌러 담아 보세요.')}</p>`
            + (scoped ? '<button type="button" class="tk-btn" data-action="scope" data-key="all">전체에서 보기</button>' : '')
            + (narrowed ? '<button type="button" class="tk-btn" data-action="clear">조건 모두 해제</button>' : '');
    }

    // ===== Sidebar, count line, summary =====

    const fa = (name) => `<i class="fas ${name}" aria-hidden="true"></i>`;

    /** Built once; `renderSide` only repaints pressed states and counts. */
    function buildFacets() {
        const folds = readJson(FOLD_KEY) || {};
        const blocks = new Map();
        for (const f of facets) blocks.set(f.title, [...(blocks.get(f.title) || []), f]);
        els.facets.innerHTML = [...blocks].map(([title, group]) => {
            const options = group.flatMap((f) => f.options.map((o) =>
                `<button type="button" class="tk-opt${f.key === 'rarities' ? ` rarity-${o.value}` : ''}" data-action="facet" data-key="${f.key}:${escapeHtml(o.value)}" aria-pressed="false" title="${escapeHtml(o.label)}">`
                + `${o.icon ? `<img src="${escapeHtml(o.icon)}" alt="" loading="lazy">` : ''}<span>${escapeHtml(o.label)}</span><small></small></button>`)).join('');
            const positions = [...new Set(group.flatMap((f) => f.options.map((o) => o.group).filter(Boolean)))];
            return `<details class="tk-facet" data-facets="${group.map((f) => f.key).join(' ')}"${folds[group[0].key] ?? group.some((f) => f.open || state.filter[f.key]) ? ' open' : ''}>`
                + `<summary data-action="fold" data-key="${group[0].key}">${escapeHtml(title)}<em></em>${fa('fa-chevron-down')}</summary>`
                + (positions.length ? `<div class="tk-groups">${positions.map((p) => `<button type="button" data-action="position" data-key="${p}">${p} 전체</button>`).join('')}</div>` : '')
                + `<div class="tk-opts${group[0].key === 'rarities' ? ' rar' : ''}">${options}</div></details>`;
        }).join('');
    }

    /** Replace a nav's HTML without dropping keyboard focus. */
    function renderNav(el, markup) {
        const { action, key } = el.contains(document.activeElement) ? document.activeElement.dataset : {};
        el.innerHTML = markup;
        if (action) el.querySelector(`[data-action="${action}"][data-key="${key}"]`)?.focus({ preventScroll: true });
    }

    function renderSide(counts) {
        for (const btn of els.facets.querySelectorAll('[data-action="facet"]')) {
            const [key, value] = splitKey(btn.dataset.key);
            const on = !!state.filter[key]?.includes(value);
            const n = counts[key].get(value) || 0;
            btn.setAttribute('aria-pressed', String(on));
            btn.classList.toggle('is-empty', !on && !n);
            btn.lastElementChild.textContent = n;
        }
        for (const block of els.facets.children) {
            const n = block.dataset.facets.split(' ').reduce((sum, key) => sum + (state.filter[key]?.length || 0), 0);
            block.querySelector('em').textContent = n || '';
        }

        const scopes = [['all', 'fa-ship', '전체', roster.length],
            ...Object.entries(BUILT_IN).map(([id, b]) => [id, b.icon, b.name, scopeGids(id).size]),
            ...store.lists.map((l) => [l.id, 'fa-bookmark', l.name, listSize(l)])];
        const entry = ([id, ic, name, n]) => `<button type="button" class="tk-nav" data-action="scope" data-key="${escapeHtml(id)}" aria-pressed="${state.scope === id}">${fa(ic)}<span>${escapeHtml(name)}</span><small>${n}</small></button>`;
        renderNav(els.listNav, scopes.map(entry).join(''));
        renderNav(els.listTabs, `${scopes.map(entry).join('')}<button type="button" class="tk-nav" data-action="new-list" data-key="tab" aria-label="새 목록">${fa('fa-plus')}</button>`);
        renderNav(els.savedNav, store.filters.map((x) => {
            const f = normalizeFilter(x.f, facets);
            return `<div class="tk-saved"><button type="button" class="tk-nav" data-action="saved" data-key="${escapeHtml(x.id)}" aria-pressed="${filterSize(f) > 0 && sameFilter(f, state.filter)}">${fa('fa-bolt')}<span>${escapeHtml(x.name)}</span><small>${query(f, []).results.length}</small></button>`
                + `<button type="button" class="x" data-action="drop-saved" data-key="${escapeHtml(x.id)}" aria-label="${escapeHtml(x.name)} 필터 삭제">${fa('fa-times')}</button></div>`;
        }).join('') || '<p class="tk-hint">필터를 고른 뒤 “이 필터 저장”을 누르면 여기에 모입니다.</p>');
    }

    /** Count, applied filters and the actions that apply to them. */
    function renderLine() {
        const n = filterSize(state.filter);
        $('shown-count').textContent = results.length.toLocaleString();
        $('show-results').textContent = `${results.length.toLocaleString()}척 보기`;
        for (const badge of [$('filter-badge'), $('rail-badge')]) {
            badge.textContent = n;
            toggleElement(badge, n > 0);
        }

        const known = store.filters.some((x) => sameFilter(normalizeFilter(x.f, facets), state.filter));
        const chips = facets.flatMap((f) => (state.filter[f.key] || []).map((v) => {
            const label = (f.chip || '') + f.options.find((o) => o.value === v).label;
            return `<button type="button" class="tk-chip" data-action="facet" data-key="${f.key}:${escapeHtml(v)}" aria-label="${escapeHtml(label)} 필터 해제">${escapeHtml(label)}${fa('fa-times')}</button>`;
        }));
        const link = (action, text) => `<button type="button" class="tk-link" data-action="${action}">${text}</button>`;
        const tool = (action, icon, text) => `<button type="button" class="tk-btn sm" data-action="${action}">${fa(icon)}${text}</button>`;
        // Each action sits beside what it acts on: the count, the applied filters, the open list.
        const searching = search.terms().length > 0;
        const scopeName = BUILT_IN[state.scope]?.name || currentList()?.name;
        // .scope only shows while the sidebar, which normally says which list is open, is folded.
        els.chips.innerHTML = (scopeName ? `<button type="button" class="tk-chip scope" data-action="scope" data-key="all" aria-label="${escapeHtml(scopeName)} 목록 닫기">${escapeHtml(scopeName)}${fa('fa-times')}</button>` : '')
            + (results.length && (n || searching) ? `${tool('list-results', 'fa-bookmark', '목록에 담기')}<span class="sep"></span>` : '')
            + chips.join('')
            + (n && !known ? tool('save-filter', 'fa-bolt', '이 필터 저장') : '')
            + (n || searching ? link('clear', '모두 해제') : '')
            + (currentList() ? `<span class="grow"></span>${tool('rename-list', 'fa-pen', '이름 변경')}${tool('drop-list', 'fa-trash', '목록 삭제')}` : '');
    }

    function renderSummary() {
        const { total, max, owned } = computeScores(roster, progress);
        const at120 = sumInvestment(investment, rarityByGid, 4);
        const all = sumInvestment(investment, rarityByGid);
        const need120 = rosterTotal(rarityByGid, 4);
        const need = rosterTotal(rarityByGid);
        const stat = (haveId, needId, have, need) => {
            const pct = need ? Math.floor(have / need * 1000) / 10 : 0; // floored: 100% means nothing is left
            $(haveId).textContent = have.toLocaleString();
            $(needId).textContent = need.toLocaleString();
            const cell = $(haveId).closest('div');
            cell.style.setProperty('--p', `${pct}%`);
            cell.classList.toggle('full', pct >= 100);
            cell.querySelector('.pct').textContent = `${pct}%`;
        };
        stat('owned-count', 'owned-total', owned, roster.length);
        stat('total-score-value', 'total-score-max', total, max);
        // Split by what each break pays for: Lv100-120 spends unit I only, the last break both.
        stat('unit1-120-invested', 'unit1-120-total', at120.u1, need120.u1);
        stat('unit1-125-invested', 'unit1-125-total', all.u1 - at120.u1, need.u1 - need120.u1);
        stat('unit2-125-invested', 'unit2-125-total', all.u2 - at120.u2, need.u2 - need120.u2);
    }

    function syncViewButtons() {
        for (const b of document.querySelectorAll('#view-group [data-key]')) b.setAttribute('aria-pressed', String(b.dataset.key === state.view));
        for (const b of document.querySelectorAll('#wall-metric-group [data-key]')) b.setAttribute('aria-pressed', String(b.dataset.key === state.metric));
        for (const b of document.querySelectorAll('#wall-mode-group [data-key]')) b.setAttribute('aria-pressed', String((b.dataset.key === 'step') === state.stepping));
        els.root.dataset.wallMetric = state.metric;
        toggleElement($('wall-metric-row'), state.view === 'wall');
        toggleElement($('wall-hint'), state.stepping);
    }

    // ===== Detail panel =====

    function renderPanel() {
        const s = byGid.get(panelGid);
        const markup = panelHtml(s, stateOf(panelGid), { types: maps.types, lists: store.lists });
        const open = els.panelBody.querySelector(`[data-ship-id="${panelGid}"]`);
        if (open) patchShip(open, markup); // leaves the memo being typed alone
        else els.panelBody.innerHTML = markup;
    }
    function openPanel(gid, focusMemo = false) {
        panelGid = gid;
        els.panelBody.replaceChildren();
        renderPanel();
        $('tk-panel-title').textContent = byGid.get(gid).name;
        els.panelBody.scrollTop = 0;
        els.panel.inert = false;
        els.panel.classList.add('open');
        els.panelBackdrop.classList.add('visible');
        els.root.inert = true;
        lockBodyScroll();
        (focusMemo ? $('tk-memo') : $('tk-panel-close')).focus();
    }
    let memoTyped = false; // untouched text may be older than what another tab saved
    function saveMemo() {
        const input = $('tk-memo');
        if (!panelGid || !input || !memoTyped) return;
        memoTyped = false;
        const memo = input.value.trim().slice(0, MEMO_MAX);
        if (memo !== (investment[panelGid]?.memo || '')) changeOne(panelGid, () => ({ rec: { memo } }));
    }
    function closePanel() {
        if (!panelGid) return;
        saveMemo();
        const gid = panelGid;
        panelGid = null;
        els.panel.classList.remove('open');
        els.panel.inert = true;
        els.panelBackdrop.classList.remove('visible');
        els.root.inert = false;
        unlockBodyScroll();
        cardOf(gid)?.querySelector('[data-action="open"], [data-action="tile"]')?.focus({ preventScroll: true });
        if (state.scope !== 'all') update({ keepPlace: true }); // it may have left the list
    }

    // ===== Phone filter sheet =====

    function setSheet(open) {
        if (els.root.classList.contains('sheet-open') === open) return;
        els.root.classList.toggle('sheet-open', open);
        els.main.inert = open;
        if (open) { lockBodyScroll(); $('tk-side-close').focus(); } else { unlockBodyScroll(); $('filter-btn').focus(); }
    }

    // ===== Desktop sidebar fold =====

    /** Open the desktop sidebar or fold it to its rail (phones: it is the sheet above, whatever this says). */
    function setSide(open) {
        // The column count changes, so hold the first card in view where it is.
        const top = $('tk-tools').getBoundingClientRect().bottom;
        const held = [...els.list.children].find((el) => el.getBoundingClientRect().bottom > top);
        const before = held?.getBoundingClientRect().top;
        const left = els.main.offsetLeft;
        els.root.classList.toggle('side-folded', !open);
        $('side-btn').setAttribute('aria-expanded', String(open));
        $('side-btn').title = open ? '패널 접기' : '패널 펼치기';
        if (held && !phone.matches && els.main.scrollTop > 0) els.main.scrollTop += held.getBoundingClientRect().top - before;
        if (drawn) more(0);
        return left - els.main.offsetLeft;
    }
    const sideOpen = () => (readJson(FOLD_KEY)?.side ?? true);

    // ===== Popovers and dialogs =====

    function askName(anchor, label, value, save) {
        openPopover(anchor, label, () => `<h4>${escapeHtml(label)}</h4>${nameForm('이름', '저장', value)}`, { submit: (name) => { save(name.slice(0, NAME_MAX)); } });
    }
    const nameForm = (placeholder, submit, value = '') =>
        `<form><input type="text" required maxlength="${NAME_MAX}" placeholder="${placeholder}" aria-label="${placeholder}" value="${escapeHtml(value)}" autocomplete="off"><button type="submit">${submit}</button></form>`;
    const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

    /** Checklist of every named list for one or many ships, plus "new list". */
    function openListMenu(anchor, gids) {
        const { action } = anchor.dataset;
        const title = gids.length > 1 ? `${gids.length.toLocaleString()}척을 담을 목록` : `${byGid.get(gids[0]).name} 담기`;
        const done = () => { saveLists(); repaint(gids); renderSide(query().counts); };
        openPopover(anchor, title, () => `<h4>${escapeHtml(title)}</h4>` + store.lists.map((l) => {
            const inside = gids.filter((g) => l.gids.includes(g)).length;
            const mark = inside === gids.length ? 'fas fa-check-square' : inside ? 'fas fa-minus-square' : 'far fa-square';
            return `<button type="button" data-pop="${escapeHtml(l.id)}" aria-pressed="${inside === gids.length}"><i class="${mark}" aria-hidden="true"></i><span>${escapeHtml(l.name)}</span><small>${listSize(l)}</small></button>`;
        }).join('') + nameForm('새 목록 이름', '만들기'), {
            click(btn) { toggleInList(store.lists.find((l) => l.id === btn.dataset.pop), gids); done(); return true; },
            submit(name) { store.lists.push({ id: newId(), name: name.slice(0, NAME_MAX), gids: [...gids] }); done(); return true; },
            close() {
                if (currentList()) update({ keepPlace: true });
                if (!anchor.isConnected && gids.length === 1) {
                    (panelGid ? els.panelBody : cardOf(gids[0]))?.querySelector(`[data-action="${action}"]`)?.focus({ preventScroll: true });
                }
            },
        });
    }

    const BULK = [
        ['get', '모두 입수 체크', '', (now) => ({ mask: now.mask | 1 })],
        ['upgrade', '모두 풀돌 체크', '', (now) => ({ mask: now.mask | 5 })],
        ['level', '모두 Lv120 체크', ' 성정 유닛 기록도 Lv120으로, 풀돌도 함께 설정됩니다. 풀돌 없이 Lv120인 함순이(META/UR/연구)는 이후 풀돌만 따로 해제해 주세요.',
            ({ mask, rec }) => { const r = applyMaskChange(mask | 2, rec.cap || 0, 'level', true); return { mask: r.mask, rec: { cap: r.cap } }; }],
        ['none', '모두 체크 해제', ' 성정 유닛 기록도 함께 초기화됩니다.', () => ({ mask: 0, rec: { cap: 0 } })],
    ];
    function openMenu(anchor) {
        const gids = results.map((s) => s.gid);
        const n = `${gids.length.toLocaleString()}척`;
        openPopover(anchor, '더보기', () => `<button type="button" data-pop="sheet">${fa('fa-table')}<span>시트 가져오기</span></button>`
            + `<h4>지금 보이는 ${n}에 한꺼번에</h4>`
            + BULK.map(([key, label]) => `<button type="button" data-pop="${key}"${gids.length ? '' : ' disabled'}${key === 'none' ? ' class="danger"' : ''}>${fa(key === 'none' ? 'fa-eraser' : 'fa-check')}<span>${label}</span></button>`).join(''), {
            click(btn) {
                if (btn.dataset.pop === 'sheet') { openSheetImport(); return; }
                const [, label, note, change] = BULK.find(([key]) => key === btn.dataset.pop);
                confirmThen(`지금 보이는 함순이 ${n}에 '${label}'를 적용할까요?${note}`, label, () => { changeShips(gids, change); refreshAll(); });
            },
        });
    }

    let onConfirm = null;
    function confirmThen(message, label, action) {
        $('modal-text').textContent = message;
        $('modal-confirm-btn').textContent = label;
        onConfirm = action;
        openModal('confirmation-modal');
        $('modal-cancel-btn').focus();
    }
    $('modal-confirm-btn').addEventListener('click', () => {
        const action = onConfirm;
        closeModal('confirmation-modal', { restoreFocus: true });
        action?.();
    });
    $('modal-cancel-btn').addEventListener('click', () => closeModal('confirmation-modal', { restoreFocus: true }));

    /** Load a feature module once; a failed load can be retried. */
    function lazy(load) {
        let ready = null;
        return () => (ready ||= load().catch((err) => {
            ready = null;
            console.error('Shipgirl tracker: feature load failed', err);
            showToast('불러오지 못했습니다. 잠시 후 다시 시도해 주세요.', 'error');
            return null;
        }));
    }
    const scoreViews = lazy(() => import('./tracker-scores.js')
        .then((m) => m.createScoreViews({ roster, maps, getScores: () => computeScores(roster, progress) })));
    const sheetImport = lazy(() => import('./tracker-sheet-io.js').then((m) => m.setupSheetImport({
        getStores: () => ({ progress, investment }),
        onApply: (next) => {
            progress = next.progress;
            investment = next.investment;
            progressStore.save(progress);
            investmentStore.save(investment);
            refreshAll();
        },
    })));
    const openScores = async () => { const v = await scoreViews(); if (v) { v.renderScores(); openModal('score-modal'); } };
    const openGoal = async () => { const v = await scoreViews(); if (v) { v.renderGoal(); openModal('goal-modal'); } };
    const openSheetImport = async () => { (await sheetImport())?.(); };

    // ===== Actions =====

    const splitKey = (key) => { const i = key.indexOf(':'); return [key.slice(0, i), key.slice(i + 1)]; };
    function setFilter(next) { state.filter = normalizeFilter(next, facets); update(); }

    function stepWall(gid, dir) {
        const metric = WALL_METRICS[state.metric];
        const { mask, rec } = stateOf(gid);
        const now = metric.read(mask, rec);
        const next = Math.min(metric.max, Math.max(0, now + dir));
        if (next === now) return;
        if (state.metric === 'lv') setLevel(gid, stepRung(mask, rec.cap || 0, dir));
        else changeOne(gid, () => ({ rec: { [state.metric]: next } }));
    }

    function pickStatus(btn, gid, field, labels, kind) {
        const host = btn.closest('[data-ship-id]');
        statusMenu.open({
            trigger: btn, kind,
            options: labels.map((label, value) => ({ value, label })),
            current: investment[gid]?.[field] || 0,
            onSelect: (value) => {
                changeOne(gid, () => ({ rec: { [field]: value } }));
                host.querySelector(`[data-action="${field}"]`)?.focus({ preventScroll: true });
            },
        });
    }

    const actions = {
        // one ship
        step: ({ gid, key }) => { const { mask, rec } = stateOf(gid); setLevel(gid, toggleStep(mask, rec.cap || 0, key)); },
        skl: ({ btn, gid }) => pickStatus(btn, gid, 'skl', SKL_LABELS, '스작'),
        aff: ({ btn, gid }) => pickStatus(btn, gid, 'aff', AFF_LABELS, '호감작'),
        ret: ({ gid }) => changeOne(gid, ({ rec }) => ({ rec: { ret: rec.ret ? 0 : 1 } })),
        spw: ({ gid }) => changeOne(gid, ({ rec }) => ({ rec: { spw: rec.spw ? 0 : 1 } })),
        fav: ({ gid }) => changeOne(gid, ({ rec }) => ({ rec: { fav: rec.fav ? 0 : 1 } })),
        list: ({ btn, gid }) => openListMenu(btn, [gid]),
        'in-list': ({ gid, key }) => {
            toggleInList(store.lists.find((l) => l.id === key), [gid]);
            saveLists();
            repaint([gid]);
            renderSide(query().counts);
        },
        open: ({ gid }) => openPanel(gid),
        memo: ({ gid }) => openPanel(gid, true),
        tile: ({ gid, event }) => {
            if (!state.stepping) return openPanel(gid);
            // A long press already stepped down; this is the click that follows it.
            if (longPressed) { longPressed = false; return undefined; }
            return stepWall(gid, event.shiftKey ? -1 : 1);
        },
        // filters and lists
        facet: ({ key }) => {
            const [facet, value] = splitKey(key);
            const now = state.filter[facet] || [];
            setFilter({ ...state.filter, [facet]: now.includes(value) ? now.filter((v) => v !== value) : [...now, value] });
        },
        position: ({ key }) => {
            const all = facets.find((f) => f.key === 'types').options.filter((o) => o.group === key).map((o) => o.value);
            const now = state.filter.types || [];
            setFilter({ ...state.filter, types: all.every((v) => now.includes(v)) ? now.filter((v) => !all.includes(v)) : [...now, ...all] });
        },
        // The click arrives before <details> flips, so the new state is the opposite of `open`.
        fold: ({ btn, key }) => setStorageItem(FOLD_KEY, JSON.stringify({ ...readJson(FOLD_KEY), [key]: !btn.parentElement.open })),
        'clear-filter': () => setFilter({}),
        clear: () => { search.clear(); setFilter({}); },
        scope: ({ key }) => { state.scope = key; update(); },
        saved: ({ key }) => {
            const f = normalizeFilter(store.filters.find((x) => x.id === key).f, facets);
            setFilter(sameFilter(f, state.filter) ? {} : f);
        },
        'save-filter': ({ btn }) => askName(btn, '이 필터 저장', '', (name) => {
            store.filters.push({ id: newId(), name, f: state.filter });
            saveLists();
            update({ keepPlace: true });
        }),
        'drop-saved': ({ key }) => {
            const x = store.filters.find((f) => f.id === key);
            confirmThen(`저장한 필터 '${x.name}'을(를) 삭제할까요?`, '필터 삭제', () => {
                store.filters = store.filters.filter((f) => f.id !== key);
                saveLists();
                update({ keepPlace: true });
            });
        },
        'new-list': ({ btn }) => askName(btn, '새 목록', '', (name) => {
            store.lists.push({ id: newId(), name, gids: [] });
            saveLists();
            update({ keepPlace: true });
        }),
        'rename-list': ({ btn }) => askName(btn, '목록 이름 변경', currentList().name, (name) => {
            currentList().name = name;
            saveLists();
            update({ keepPlace: true });
        }),
        'drop-list': () => {
            const list = currentList();
            confirmThen(`목록 '${list.name}'을(를) 삭제할까요? 함순이의 육성 기록은 그대로 남습니다.`, '목록 삭제', () => {
                store.lists = store.lists.filter((l) => l !== list);
                saveLists();
                update();
            });
        },
        'list-results': ({ btn }) => openListMenu(btn, results.map((s) => s.gid)),
        // page
        view: ({ key }) => { state.view = key; setStorageItem(VIEW_KEY, key); ranks.clear(); syncViewButtons(); update(); },
        metric: ({ key }) => { state.metric = key; setStorageItem(WALL_METRIC_KEY, key); ranks.clear(); syncViewButtons(); update(); },
        mode: ({ key }) => { state.stepping = key === 'step'; syncViewButtons(); repaint(results.slice(0, drawn).map((s) => s.gid)); },
        sort: () => { ranks.clear(); update(); },
        sheet: ({ key }) => setSheet(key === 'open'),
        side: ({ key }) => {
            const open = !sideOpen();
            setStorageItem(FOLD_KEY, JSON.stringify({ ...readJson(FOLD_KEY), side: open }));
            // The cards are laid out once, at the new width; then the whole column slides over or off the panel.
            const shift = setSide(open);
            if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
                els.main.animate([{ transform: `translateX(${shift}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
            }
            if (key) { // from a rail icon, which is gone now
                const body = $('tk-side-body');
                body.scrollTop = key === 'filters' ? $('tk-side-filters').offsetTop - body.offsetTop : 0;
                $('side-btn').focus();
            }
        },
        'close-panel': closePanel,
        scores: openScores,
        goal: openGoal,
        more: ({ btn }) => openMenu(btn),
    };
    const onAction = (event) => {
        const btn = event.target.closest('[data-action]');
        if (btn) actions[btn.dataset.action]?.({ btn, event, key: btn.dataset.key, gid: btn.closest('[data-ship-id]')?.dataset.shipId });
    };
    els.root.addEventListener('click', onAction);
    els.panel.addEventListener('click', onAction);
    els.panelBackdrop.addEventListener('click', closePanel);
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || document.querySelector('.c-modal.active')) return;
        closePanel();
        setSheet(false);
    });
    els.panelBody.addEventListener('change', (e) => { if (e.target.id === 'tk-memo') saveMemo(); });
    const saveMemoSoon = debounce(saveMemo, 400);
    els.panelBody.addEventListener('input', (e) => { if (e.target.id === 'tk-memo') { memoTyped = true; saveMemoSoon(); } });
    window.addEventListener('pagehide', saveMemo);

    // 요약: right-click or a long press steps down. A press writes real progress, so a
    // slip has to be undoable in one gesture on every kind of pointer.
    let pressTimer = null;
    let longPressed = false;
    const tileGid = (e) => (state.stepping ? e.target.closest('[data-action="tile"]')?.closest('[data-ship-id]').dataset.shipId : null);
    els.list.addEventListener('contextmenu', (e) => {
        const gid = tileGid(e);
        if (!gid) return;
        e.preventDefault();
        // On touch the browser fires this around the same time as the timer below: count it once.
        clearTimeout(pressTimer);
        if (!longPressed) stepWall(gid, -1);
        longPressed = e.pointerType === 'touch';
    });
    els.list.addEventListener('pointerdown', (e) => {
        longPressed = false;
        const gid = tileGid(e);
        if (!gid || e.pointerType === 'mouse') return;
        pressTimer = setTimeout(() => { longPressed = true; stepWall(gid, -1); }, LONG_PRESS_MS);
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) els.list.addEventListener(type, () => clearTimeout(pressTimer));

    // Desktop scrolls the main column, phones scroll the page.
    document.addEventListener('scroll', fill, { capture: true, passive: true });
    window.addEventListener('resize', debounce(() => more(0), 150));
    phone.addEventListener('change', () => { setSheet(false); setSide(sideOpen()); });

    // The goal is a bare string shared with older pages, so it stays outside syncedStorage.
    window.addEventListener('storage', (e) => {
        if (e.key === GOAL_KEY && $('goal-modal').classList.contains('active')) openGoal();
    });
    for (const id of ['score-modal', 'goal-modal', 'sheet-modal']) setupModal(id, { restoreFocus: true });
    setupModal('confirmation-modal', { restoreFocus: true, onClose: () => { onConfirm = null; } });

    // ===== First paint =====

    const search = setupNameSearch({ roster, onChange: update });
    buildFacets();
    syncViewButtons();
    setSide(sideOpen());
    $('tk-tools').inert = false;
    refreshAll();
});
