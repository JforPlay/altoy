/**
 * equip.guide.js
 * Entry module of the 뉴비 장비 가이드. The list is already in the HTML (rendered at
 * build time by equip-guide.astro); this only wires the filter bar, mirrors the
 * filter into the URL (?ship= &tag= &source=) and highlights the category in view.
 */

import { requireElements, getUrlParam, setUrlParams } from '../utils.js';
import { SHIPS, TAGS, SOURCES, pickMatches } from './equip.guide.model.js';

const words = (value) => (value || '').split(' ').filter(Boolean);

document.addEventListener('DOMContentLoaded', init);

function init() {
    const el = {
        ships: document.getElementById('egShips'),
        tags: document.getElementById('egTags'),
        source: document.getElementById('egSource'),
        count: document.getElementById('egCount'),
        reset: document.getElementById('egReset'),
        nav: document.getElementById('egNav'),
        list: document.getElementById('egList'),
        empty: document.getElementById('egEmpty'),
    };
    if (!requireElements(el, 'EquipGuide')) return;

    const categories = [...el.list.querySelectorAll('.eg-category')].map(section => ({
        section,
        link: el.nav.querySelector(`a[href="#${section.id}"]`),
        groups: [...section.querySelectorAll('.eg-group')].map(group => ({
            group,
            picks: [...group.querySelectorAll('.eg-pick')].map(card => ({
                card,
                ships: words(section.dataset.ships),
                tags: words(card.dataset.tags),
                sources: words(card.dataset.sources),
            })),
        })),
    }));

    // Unknown URL values fall back to "any" instead of an unexplained empty page.
    const known = (list, key) => (list.some(item => item.key === key) ? key : '');
    const filter = {
        ship: known(SHIPS, getUrlParam('ship')),
        tag: known(TAGS, getUrlParam('tag')),
        source: known(SOURCES, getUrlParam('source')),
    };

    function render() {
        let count = 0;
        for (const { section, link, groups } of categories) {
            let inCategory = 0;
            for (const { group, picks } of groups) {
                let inGroup = 0;
                for (const pick of picks) {
                    const visible = pickMatches(pick, filter);
                    pick.card.hidden = !visible;
                    if (visible) inGroup++;
                }
                group.hidden = inGroup === 0;
                inCategory += inGroup;
            }
            section.hidden = inCategory === 0;
            link.hidden = inCategory === 0;
            count += inCategory;
        }

        for (const btn of el.ships.children) {
            const active = btn.dataset.ship === filter.ship;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-pressed', String(active));
        }
        for (const btn of el.tags.children) {
            const active = btn.dataset.tag === filter.tag;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-pressed', String(active));
        }
        el.source.value = filter.source;
        el.source.classList.toggle('is-set', Boolean(filter.source));
        el.count.textContent = `${count}개`;
        el.reset.hidden = !(filter.ship || filter.tag || filter.source);
        el.empty.hidden = count > 0;
        el.nav.hidden = count === 0;
        highlightCurrent();
    }

    function update(changes) {
        Object.assign(filter, changes);
        setUrlParams(filter);
        render();
    }

    el.ships.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-ship]');
        if (btn) update({ ship: btn.dataset.ship });
    });
    el.tags.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-tag]');
        if (btn) update({ tag: btn.dataset.tag === filter.tag ? '' : btn.dataset.tag });
    });
    el.source.addEventListener('change', () => update({ source: el.source.value }));
    el.reset.addEventListener('click', () => {
        update({ ship: '', tag: '', source: '' });
        el.ships.firstElementChild.focus();   // the reset button just hid itself
    });

    // Current category = the last visible one whose top has reached its anchor position.
    let current = null;
    function highlightCurrent() {
        const visible = categories.filter(c => !c.section.hidden);
        const reached = visible.filter(({ section }) =>
            section.getBoundingClientRect().top <= parseFloat(getComputedStyle(section).scrollMarginTop) + 8);
        const next = reached.at(-1) || visible[0] || null;
        if (next === current) return;
        current?.link.classList.remove('active');
        current?.link.removeAttribute('aria-current');
        current = next;
        if (!next) return;
        next.link.classList.add('active');
        next.link.setAttribute('aria-current', 'true');
        // Scroll the strip only — scrollIntoView would also move the page.
        el.nav.scrollTo({ left: next.link.offsetLeft - (el.nav.clientWidth - next.link.offsetWidth) / 2 });
    }
    let queued = false;
    window.addEventListener('scroll', () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => { queued = false; highlightCurrent(); });
    }, { passive: true });

    render();

    // The browser jumps to a #category link before the web fonts reflow the page
    // above it, so line it up again once they are in (unless already filtered out).
    const linked = categories.find(c => `#${c.section.id}` === location.hash);
    if (linked) document.fonts.ready.then(() => linked.section.scrollIntoView());
}
