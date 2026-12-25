/**
 * tracker-search.js
 * The 육성트래커 name field: several names at once, each held as a removable chip.
 * Picking a suggestion or entering a full name pins that 함순이; partial text matches
 * every name containing it (parseTerm). A pasted list becomes chips in one go.
 */
import { escapeHtml, debounce } from '../utils.js';
import { NAME_SEPARATOR, nameKey, parseTerm, parseTerms, termHits } from './tracker-model.js';

const MAX_SUGGESTIONS = 8;

/**
 * @param {object} ctx
 * @param {object[]} ctx.roster
 * @param {() => void} ctx.onChange - the terms changed; read them with `terms()`
 * @returns {{ terms: () => object[], clear: () => void }}
 */
export function setupNameSearch({ roster, onChange }) {
    const box = document.getElementById('search-box');
    const chips = document.getElementById('search-terms');
    const input = document.getElementById('search-bar');
    const list = document.getElementById('search-dropdown');
    const byGid = new Map(roster.map((s) => [s.gid, s]));
    let picked = [];
    let hits = [];
    let active = -1;

    const typed = () => { const key = nameKey(input.value); return key ? [{ key, label: input.value.trim() }] : []; };
    const typing = debounce(onChange, 120);

    function drawChips() {
        chips.innerHTML = picked.map((t, i) => {
            const none = !roster.some((s) => termHits(t, s));
            return `<button type="button" class="tk-term ${t.gid ? '' : 'loose'} ${none ? 'none' : ''}" data-term="${i}" aria-label="${escapeHtml(t.label)} 검색에서 빼기" title="${t.gid ? '이 함순이만' : none ? '맞는 이름 없음' : '이름에 포함'}">`
                + `${t.gid ? `<img src="${escapeHtml(byGid.get(t.gid).icon)}" alt="">` : ''}${escapeHtml(t.label)}<i class="fas fa-times" aria-hidden="true"></i></button>`;
        }).join('');
        input.placeholder = picked.length ? '이름 추가' : '이름 검색, 쉼표로 여러 명';
    }

    function suggest() {
        const key = nameKey(input.value);
        hits = key ? roster.filter((s) => s.key.includes(key) && !picked.some((t) => t.gid === s.gid))
            .sort((a, b) => a.key.length - b.key.length).slice(0, MAX_SUGGESTIONS) : [];
        active = -1;
        list.innerHTML = hits.map((s, i) => `<div role="option" id="search-opt-${i}" data-i="${i}" aria-selected="false"><img src="${escapeHtml(s.icon)}" alt="">`
            + `<span>${escapeHtml(s.name)}</span><small>${escapeHtml(s.typeName)} · ${escapeHtml(s.rarity)}</small></div>`).join('');
        list.classList.toggle('open', hits.length > 0);
        input.setAttribute('aria-expanded', String(hits.length > 0));
        input.removeAttribute('aria-activedescendant');
    }
    function move(step) {
        if (!hits.length) return;
        active = active < 0 ? (step > 0 ? 0 : hits.length - 1) : (active + step + hits.length) % hits.length;
        [...list.children].forEach((el, i) => el.setAttribute('aria-selected', String(i === active)));
        input.setAttribute('aria-activedescendant', `search-opt-${active}`);
    }

    function add(terms, rest = '') {
        for (const t of terms) if (!picked.some((p) => p.key === t.key)) picked.push(t);
        input.value = rest;
        drawChips();
        suggest();
        onChange();
    }
    const pick = (s) => add([{ gid: s.gid, key: s.key, label: s.name }]);

    input.addEventListener('input', (e) => {
        // Splitting mid-composition would break the Korean IME; compositionend catches up.
        if (!e.isComposing && NAME_SEPARATOR.test(input.value)) {
            const parts = input.value.split(NAME_SEPARATOR);
            const rest = parts.pop().trimStart();
            add(parseTerms(parts.join(','), roster), rest);
            return;
        }
        suggest();
        typing();
    });
    input.addEventListener('compositionend', () => input.dispatchEvent(new Event('input')));
    input.addEventListener('paste', (e) => {
        const text = e.clipboardData?.getData('text') || '';
        if (!NAME_SEPARATOR.test(text)) return;
        e.preventDefault();
        add(parseTerms(`${input.value},${text}`, roster));
    });
    input.addEventListener('keydown', (e) => {
        if (e.isComposing) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
        else if (e.key === 'Enter') {
            e.preventDefault();
            const term = parseTerm(input.value, roster);
            if (active >= 0) pick(hits[active]);
            else if (term) add([term]);
        } else if (e.key === 'Escape') { hits = []; list.classList.remove('open'); input.setAttribute('aria-expanded', 'false'); }
        else if (e.key === 'Backspace' && !input.value && picked.length) { picked.pop(); drawChips(); onChange(); }
    });
    input.addEventListener('focus', suggest);
    input.addEventListener('blur', () => { list.classList.remove('open'); input.setAttribute('aria-expanded', 'false'); });
    // mousedown, so the field keeps focus
    list.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const opt = e.target.closest('[data-i]');
        if (opt) pick(hits[opt.dataset.i]);
    });
    chips.addEventListener('click', (e) => {
        const chip = e.target.closest('[data-term]');
        if (!chip) return;
        picked.splice(Number(chip.dataset.term), 1);
        drawChips();
        input.focus();
        onChange();
    });
    box.addEventListener('click', (e) => { if (!e.target.closest('button')) input.focus(); });

    drawChips();
    return {
        terms: () => [...picked, ...typed()],
        clear() { picked = []; input.value = ''; drawChips(); suggest(); },
    };
}
