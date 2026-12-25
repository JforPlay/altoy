import { hideElement, showElement } from '../utils.js';

export const FACTION_NAMES = {
    1: '이글 유니온',
    2: '로열 네이비',
    3: '사쿠라 엠파이어',
    4: '메탈 블러드',
    5: '이스트 글림',
    6: '사르데냐 엠파이어',
    7: '노스 유니온',
    8: '아이리스 리브레',
    9: '비시아 성좌',
    10: '아이리스 연합',
    96: '템페스타',
    97: 'META',
};

/** onChange gets the selected values; [] = 전체 (no filtering). */
export function setupFactionFilter({ button, panel, badge = null, options, onChange, onToggle = null }) {
    panel.textContent = '';

    const makeOption = (id, value, labelText, checked) => {
        const option = document.createElement('div');
        option.className = 'filter-option';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.id = id;
        input.value = value;
        input.checked = checked;
        const label = document.createElement('label');
        label.htmlFor = id;
        label.textContent = labelText;
        option.append(input, label);
        panel.appendChild(option);
        return input;
    };

    // Option values can be arbitrary strings (KR faction names on event-story),
    // so checkbox ids are index-derived, never value-derived.
    const allBox = makeOption('faction-opt-all', 'all', '전체', true);
    const optionBoxes = options.map((o, i) => makeOption(`faction-opt-${i}`, o.value, o.label, false));

    const getSelected = () => optionBoxes.filter((cb) => cb.checked).map((cb) => cb.value);

    const setOpen = (open) => {
        if (open) showElement(panel); else hideElement(panel);
        button.setAttribute('aria-expanded', String(open));
        if (onToggle) onToggle(open);
    };

    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', (e) => {
        e.stopPropagation();
        setOpen(panel.classList.contains('hidden'));
    });

    document.addEventListener('click', (e) => {
        if (panel.classList.contains('hidden')) return;
        if (!panel.contains(e.target) && !button.contains(e.target)) setOpen(false);
    });

    panel.addEventListener('change', (e) => {
        if (e.target === allBox) {
            if (allBox.checked) optionBoxes.forEach((cb) => { cb.checked = false; });
        } else if (optionBoxes.some((cb) => cb.checked)) {
            allBox.checked = false;
        }
        if (!allBox.checked && optionBoxes.every((cb) => !cb.checked)) allBox.checked = true;

        const selected = getSelected();
        if (badge) {
            if (selected.length > 0) {
                badge.textContent = selected.length;
                showElement(badge);
            } else {
                hideElement(badge);
            }
        }
        onChange(selected);
    });

    return { getSelected, close: () => setOpen(false) };
}
