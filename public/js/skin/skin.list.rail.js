/**
 * skin.list.rail.js
 * The filter rail: a sidebar on desktop, the [필터] bottom sheet on phones (the sheet
 * toggle itself lives in the page entry). Sections: 내 컬렉션, 게임 정보, 외형 특성,
 * one collapsible block per facet. `sync()` repaints pressed states and live counts.
 */
import { OWN_OPTIONS } from './skin.list.model.js';
import { h, icon, fmt, SWATCHES, VALUE_ICONS, TAG_SHORT } from './skin.list.cards.js';

// The two long single-value lists render as checkbox rows, top 6 shown.
const LIST_FACETS = new Set(['type', 'faction']);
const LIST_LIMIT = 6;

/**
 * @param {object} core - page store (state, facets, toggle/clear/set*)
 * @param {{clearAll: Function, closeSheet: Function}} actions
 * @returns {{el: HTMLElement, sheetClose: HTMLElement, sync: Function}}
 */
export function createRail(core, { clearAll, closeSheet }) {
    function option(f, v, layout, i) {
        const props = { type: 'button', dataset: { facet: f.key, value: v }, onclick: () => core.toggle(f.key, v) };
        if (layout === 'swatch') {
            return h('button', { ...props, class: 'sl-swatch' },
                h('span', { class: 'sl-dot', style: `background:${SWATCHES[f.key][v]}` }), h('span', { class: 'sl-swatch-name' }, v), h('span', { class: 'sl-count' }));
        }
        if (layout === 'rar') return h('button', { ...props, class: `sl-opt sl-opt--rar rarity-${v}` }, h('b', null, v), h('span', { class: 'sl-count' }));
        const ic = VALUE_ICONS[f.key]?.[v];
        return h('button', { ...props, class: `sl-opt${layout === 'list' ? ' sl-opt--row' : ''}${layout === 'list' && i >= LIST_LIMIT ? ' is-overflow' : ''}` },
            layout === 'list' ? h('span', { class: 'sl-box' }) : ic && icon(ic),
            h('span', { class: 'sl-opt-label' }, TAG_SHORT[v] || v), h('span', { class: 'sl-count' }));
    }

    function facetSection(label, body, { key, hint } = {}) {
        return h('details', { class: 'sl-facet', open: true, dataset: key ? { facetBlock: key } : {} },
            h('summary', { class: 'sl-facet-head' },
                h('span', null, label),
                hint && h('span', { class: 'sl-hint', title: '고른 값을 모두 가진 스킨만 보여줘요' }, hint),
                h('span', { class: 'sl-facet-n' }),
                key && h('button', { type: 'button', class: 'sl-facet-clear', dataset: { clear: key }, onclick: (e) => { e.preventDefault(); core.clearFacet(key); } }, '해제'),
                h('i', { class: 'fas fa-chevron-down sl-chev', 'aria-hidden': 'true' })),
            body);
    }

    function facetBlock(f) {
        const layout = f.key === 'rarity' ? 'rar' : SWATCHES[f.key] ? 'swatch' : LIST_FACETS.has(f.key) ? 'list' : 'grid';
        const body = h('div', { class: `sl-opts sl-opts--${layout}` }, f.values.map((v, i) => option(f, v, layout, i)));
        const block = facetSection(f.label, body, { key: f.key, hint: f.multi ? '모두 포함' : null });
        if (layout === 'list' && f.values.length > LIST_LIMIT) {
            const label = `${f.values.length - LIST_LIMIT}개 더보기`;
            const more = h('button', { type: 'button', class: 'sl-more', 'aria-expanded': 'false' }, icon('fa-plus'), ` ${label}`);
            more.addEventListener('click', () => {
                const open = block.classList.toggle('is-expanded');
                more.setAttribute('aria-expanded', String(open));
                more.replaceChildren(icon(open ? 'fa-minus' : 'fa-plus'), open ? ' 접기' : ` ${label}`);
            });
            body.append(more);
        }
        return block;
    }

    const group = (ic, title, sub, facets) => h('section', { class: 'sl-group' },
        h('div', { class: 'sl-group-title' }, icon(ic), h('span', null, title), h('small', null, sub)),
        facets.map(facetBlock));

    const ownSeg = h('div', { class: 'sl-seg', role: 'group', 'aria-label': '내 컬렉션' },
        OWN_OPTIONS.map(([v, l]) => h('button', { type: 'button', dataset: { own: v }, onclick: () => core.setOwn(v) }, l)));
    const exBox = h('input', { type: 'checkbox', onchange: (e) => core.setEx(e.target.checked) });
    const ownSection = facetSection('내 컬렉션', h('div', { class: 'sl-own' }, ownSeg,
        h('label', { class: 'sl-check' }, exBox, ' ex 대사 있는 스킨만'),
        h('small', { class: 'sl-note' }, '서약 ex 대사는 대부분 기본 스킨에만 있어요')));
    const ownN = ownSection.querySelector('.sl-facet-n');

    const clearAllBtn = h('button', { type: 'button', class: 'sl-clear-all', onclick: clearAll });
    const sheetClose = h('button', { type: 'button', class: 'sl-sheet-x', 'aria-label': '필터 닫기', onclick: closeSheet }, icon('fa-times'));
    const railCount = h('span', { class: 'sl-rail-count' });
    const showBtn = h('button', { type: 'button', class: 'sl-show', onclick: closeSheet });

    const el = h('aside', { class: 'sl-rail', 'aria-label': '필터' },
        h('div', { class: 'sl-rail-head' }, h('b', null, icon('fa-sliders-h'), ' 필터'), clearAllBtn, sheetClose),
        h('div', { class: 'sl-rail-body scroll-styled' },
            h('section', { class: 'sl-group' }, ownSection),
            group('fa-gamepad', '게임 정보', '판매 · 레어도 · 태그', core.facets.filter((f) => f.group === 'game')),
            group('fa-user-tag', '외형 특성', '일러스트 기준', core.facets.filter((f) => f.group === 'look'))),
        h('div', { class: 'sl-rail-foot' }, railCount, showBtn));

    /** Repaint pressed states, live counts and the clear/show buttons. `n` = active filters. */
    function sync({ results, counts }, n) {
        for (const opt of el.querySelectorAll('[data-facet][data-value]')) {
            const { facet, value } = opt.dataset;
            const on = core.state.sel[facet].has(value);
            const c = counts[facet]?.get(value) || 0;
            opt.setAttribute('aria-pressed', String(on));
            opt.classList.toggle('is-on', on);
            opt.classList.toggle('is-empty', !on && c === 0);
            opt.querySelector('.sl-count').textContent = fmt(c);
            opt.title = `${value} · ${fmt(c)}`;
        }
        for (const b of el.querySelectorAll('[data-facet-block]')) {
            const size = core.state.sel[b.dataset.facetBlock].size;
            b.querySelector('.sl-facet-n').textContent = size || '';
            b.querySelector('[data-clear]').classList.toggle('is-visible', size > 0);
        }
        ownSeg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.own === core.state.own)));
        exBox.checked = core.state.ex;
        ownN.textContent = (core.state.own !== 'all') + core.state.ex || '';
        clearAllBtn.textContent = `필터 ${n}개 해제`;
        clearAllBtn.classList.toggle('is-visible', n > 0);
        railCount.replaceChildren(h('b', null, fmt(results.length)), ` / ${fmt(core.skins.length)} 표시 중`);
        showBtn.textContent = `결과 ${fmt(results.length)}개 보기`;
    }

    return { el, sheetClose, sync };
}
