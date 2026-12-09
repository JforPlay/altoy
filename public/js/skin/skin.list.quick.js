/**
 * skin.list.quick.js
 * The 빠른 필터 row's contents: which facet values show as one-click chips under the
 * search bar. Visitors edit the list in the #sl-quick-modal editor (Modal.astro). It is
 * a local UI preference (`skinListQuick`), not Drive-synced.
 */
import { getStorageItem, setStorageItem, setupModal, openModal, closeModal } from '../utils.js';
import { parseQuick } from './skin.list.model.js';
import { h, icon, TAG_SHORT } from './skin.list.cards.js';

const QUICK_KEY = 'skinListQuick';
const MODAL_ID = 'sl-quick-modal';

export const quickLabel = (v) => TAG_SHORT[v] || v;

/**
 * @param {object} core - the page store
 * @param {() => void} onChange - called after every edit, to repaint the chip row
 * @returns {{ list: () => Array<[string, string]>, open: () => void }}
 */
export function createQuick(core, onChange) {
    let list = parseQuick(getStorageItem(QUICK_KEY, null), core.facets);
    const opts = new Map(); // "key=value" → its toggle in the editor
    const pairId = (k, v) => `${k}=${v}`;
    const selHead = h('h3', null);
    const strip = h('div', { class: 'sl-qe-strip' });
    let built = false;

    function save(next) {
        list = next;
        setStorageItem(QUICK_KEY, JSON.stringify(list));
        sync();
        onChange();
    }
    const without = (k, v) => list.filter(([a, b]) => a !== k || b !== v);
    const toggle = (k, v) => save(list.some(([a, b]) => a === k && b === v) ? without(k, v) : [...list, [k, v]]);
    function remove(k, v, i) {
        save(without(k, v));
        // the pressed chip is gone: keep focus in the strip
        (strip.children[Math.min(i, list.length - 1)] || opts.get(pairId(k, v)))?.focus();
    }

    function sync() {
        const on = new Set(list.map(([k, v]) => pairId(k, v)));
        for (const [id, btn] of opts) btn.setAttribute('aria-pressed', String(on.has(id)));
        selHead.textContent = `선택됨 ${list.length}`;
        strip.replaceChildren(...(list.length
            ? list.map(([k, v], i) => h('button', { type: 'button', class: 'sl-qchip is-on', title: '빼기', onclick: () => remove(k, v, i) },
                h('small', null, core.facet(k).label), ` ${quickLabel(v)} `, icon('fa-times')))
            : [h('span', { class: 'sl-qe-empty' }, '비어 있어요. 아래에서 골라주세요.')]));
    }

    function build() {
        const groups = core.facets.map((f) => h('section', { class: 'sl-qe-group' },
            h('h3', null, f.label),
            h('div', { class: 'sl-qe-opts' }, f.values.map((v) => {
                const b = h('button', { type: 'button', class: 'sl-qe-opt', onclick: () => toggle(f.key, v) }, quickLabel(v));
                opts.set(pairId(f.key, v), b);
                return b;
            }))));
        document.getElementById('sl-quick-body').replaceChildren(
            h('p', { class: 'sl-qe-note' }, '검색창 아래에 놓을 필터를 고르세요. 고른 순서대로 놓여요.'),
            h('section', { class: 'sl-qe-group sl-qe-sel' }, selHead, strip),
            ...groups,
            h('div', { class: 'sl-qe-foot' },
                h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => save(parseQuick(null, core.facets)) }, icon('fa-undo-alt'), ' 기본값으로'),
                h('button', { type: 'button', class: 'btn btn-primary btn-sm', onclick: () => closeModal(MODAL_ID, { restoreFocus: true }) }, '완료')));
        setupModal(MODAL_ID, { restoreFocus: true });
        built = true;
    }

    return {
        list: () => list,
        open() {
            if (!built) build();
            sync();
            openModal(MODAL_ID, { restoreFocus: true, focusFirst: true });
        },
    };
}
