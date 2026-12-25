/**
 * Fleet Build Simulator — the one floating panel behind a card's config chip,
 * its ⋯ menu and the toolbar's 일괄 button.
 *
 * It lives outside the cards (native popover: Esc, outside click and top layer come
 * free) because every edit re-renders the card, which would destroy a panel inside it.
 * Its controls carry the same data-action hooks, so fleet-sim.main.js handles them.
 */

import { escapeHtml } from '../utils.js';
import { getShipForSlot } from './fleet-sim.data.js';
import { hasFateSimulation } from './fleet-sim.skills.js';

/** Affinity option labels (value → Korean display) */
const AFFINITY_OPTIONS = [
    { value: 'other',    label: '기타' },
    { value: 'friendly', label: '호감' },
    { value: 'crush',    label: '기쁨' },
    { value: 'love',     label: '사랑' },
    { value: 'oath',     label: '서약' },
    { value: 'oath200',  label: '서약200' },
];

let state;
let pop = null;
/** What the panel shows while open: { kind: 'config'|'menu'|'bulk', slot }. */
let current = null;

export function setup(stateRef) {
    state = stateRef;
    pop = document.getElementById('card-pop');
    // Menu items hand over to a modal; closing first returns focus to the ⋯ button,
    // which is where the modal should restore it.
    pop.addEventListener('click', (e) => { if (e.target.closest('[role="menuitem"]')) pop.hidePopover(); });
    pop.addEventListener('toggle', (e) => { if (e.newState === 'closed') current = null; });
}

/** The card chip's text: `Lv125 · 사랑 · 개장`. */
export function configLabel(ship, cfg) {
    const affinity = AFFINITY_OPTIONS.find((o) => o.value === (cfg.affinity || 'love'));
    return [
        `Lv${cfg.level || 125}`,
        affinity ? affinity.label : '',
        ship.retrofit && cfg.retrofit !== false ? '개장' : '',
        hasFateSimulation(ship) && cfg.fate !== false ? '용골' : '',
    ].filter(Boolean).join(' · ');
}

/** Open for a card, or close when the same trigger is clicked again. */
export function toggleCardPop(event, anchor, kind, slot = null, bulk = null) {
    // The triggers carry popovertarget so an outside-click dismiss does not fire
    // on them; the toggling itself is done here.
    event.preventDefault();
    if (current && current.kind === kind && current.slot === slot) { pop.hidePopover(); return; }
    current = { kind, slot };
    pop.innerHTML = kind === 'bulk' ? _bulkHTML(bulk) : _slotHTML();
    if (!pop.matches(':popover-open')) pop.showPopover();
    current = { kind, slot };
    _place(anchor);
}

/** Repaint after a fleet render, so the stepper and toggles show the new state. */
export function refreshCardPop() {
    if (!current || current.kind !== 'config') return;
    if (!state.getSlot(current.slot)) { pop.hidePopover(); return; }
    keepFocus(pop, () => { pop.innerHTML = _slotHTML(); });
}

export function readBulk() {
    return {
        level: pop.querySelector('.bulk-level').value,
        affinity: pop.querySelector('.bulk-affinity').value,
    };
}

export const closeCardPop = () => { if (current) pop.hidePopover(); };

/**
 * Rewrite `root` without dropping the keyboard out of it: whatever control had focus
 * is found again by its data attributes, half-typed value included.
 */
export function keepFocus(root, write) {
    const el = document.activeElement;
    const attrs = root.contains(el) && el.dataset.action
        ? [...el.attributes].filter((a) => a.name.startsWith('data-'))
            .map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('')
        : '';
    const typed = el instanceof HTMLInputElement && el.type === 'number' ? el.value : null;
    write();
    const next = attrs && root.querySelector(attrs);
    if (!next) return;
    next.focus({ preventScroll: true });
    if (typed !== null) next.value = typed;
}

/** Below the trigger, right edges aligned, kept on screen. Document coordinates, so
 *  the panel scrolls with the card it belongs to. */
function _place(anchor) {
    const a = anchor.getBoundingClientRect();
    const p = pop.getBoundingClientRect();
    const left = Math.max(8, Math.min(a.right - p.width, document.documentElement.clientWidth - p.width - 8));
    const below = a.bottom + 6;
    const top = below + p.height > window.innerHeight && a.top - p.height - 6 > 0 ? a.top - p.height - 6 : below;
    pop.style.left = `${left + window.scrollX}px`;
    pop.style.top = `${top + window.scrollY}px`;
}

const _affinityOptions = (selected) => AFFINITY_OPTIONS.map((o) =>
    `<option value="${o.value}"${o.value === selected ? ' selected' : ''}>${o.label}</option>`).join('');

function _slotHTML() {
    const { kind, slot } = current;
    const cfg = state.getSlot(slot);
    const ship = cfg && getShipForSlot(cfg.gid, slot);
    if (!ship) return '';
    return `<div class="card-pop-title">${escapeHtml(ship.name || '')}</div>${kind === 'menu' ? _menuHTML(slot) : _configHTML(slot, ship, cfg)}`;
}

function _menuHTML(slot) {
    const item = (action, icon, label, cls = '') =>
        `<button type="button" role="menuitem" class="card-pop-item${cls}" data-action="${action}" data-slot="${slot}">
            <span class="material-symbols-outlined" aria-hidden="true">${icon}</span>${label}</button>`;
    return `<div role="menu">${item('equip-code', 'qr_code_2', '장비 코드')}${
        item('change-ship', 'swap_horiz', '함순이 변경')}${
        item('remove-ship', 'close', '제거', ' is-danger')}</div>`;
}

function _configHTML(slot, ship, cfg) {
    const toggle = (action, on, label, title, locked = false) => `
        <label class="retrofit-toggle" title="${title}">
            <input type="checkbox" data-action="${action}" data-slot="${slot}" ${on ? 'checked' : ''} ${locked ? 'disabled' : ''} />
            <span class="toggle-track"></span>
            <span class="toggle-label">${label}</span>
        </label>`;
    let toggles = '';
    if (ship.retrofit) {
        const on = cfg.retrofit !== false;
        // Only the 개조 form deploys in the 주력 row, so there is nothing to switch off.
        const locked = on && ship.type === ship.retrofit.rear?.type;
        toggles += toggle('toggle-retrofit', on, '개장', locked ? '주력 배치는 개장 후에만 가능합니다.' : '개장 적용', locked);
    }
    // 운명 시뮬레이션 — none vs. all five steps. Only the 33 research ships that have
    // one show it; its whole stat payload is 행운, the rest is the skill upgrades.
    if (hasFateSimulation(ship)) {
        toggles += toggle('toggle-fate', cfg.fate !== false, '용골 max', '운명 시뮬레이션 5단계(용골 max) 적용');
    }
    const step = (dir, sign, label) =>
        `<button type="button" class="btn btn-icon btn-sm stepper-btn" data-action="step-level" data-slot="${slot}" data-dir="${dir}" aria-label="${label}" title="Shift+클릭: 10씩">${sign}</button>`;
    return `
        <div class="ship-identity-controls">
            <span class="config-label">레벨</span>
            <div class="level-stepper btn-group">
                ${step(-1, '−', '레벨 내리기')}
                <span class="stepper-value" role="button" tabindex="0" data-action="edit-level" data-slot="${slot}" title="클릭하여 직접 입력">${cfg.level || 125}</span>
                ${step(1, '+', '레벨 올리기')}
            </div>
            <span class="config-label">호감도</span>
            <span class="select-wrap">
                <select class="config-select" data-action="change-affinity" data-slot="${slot}" aria-label="호감도">${_affinityOptions(cfg.affinity || 'love')}</select>
            </span>
        </div>
        ${toggles ? `<div class="card-pop-toggles">${toggles}</div>` : ''}`;
}

function _bulkHTML({ title, count }) {
    return `<div class="card-pop-title">${escapeHtml(title)} 일괄 설정</div>
        <div class="ship-identity-controls">
            <label class="config-label" for="bulk-level">레벨</label>
            <input id="bulk-level" class="bulk-level config-select" type="number" min="1" max="125" value="125" />
            <label class="config-label" for="bulk-affinity">호감도</label>
            <span class="select-wrap"><select id="bulk-affinity" class="bulk-affinity config-select">${_affinityOptions('love')}</select></span>
        </div>
        <button type="button" class="btn btn-primary btn-sm btn-block" data-action="apply-bulk"${count ? '' : ' disabled'}>${count ? `함순이 ${count}척에 적용` : '적용할 함순이가 없습니다'}</button>`;
}
