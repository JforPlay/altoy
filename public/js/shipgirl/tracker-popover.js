/**
 * tracker-popover.js
 * One anchored popover for the 육성트래커: list checklist, name forms and the "…" menu.
 * Closes on Escape, an outside press or a resize, and hands focus back to its anchor.
 */
let shell = null;
let current = null;

function onOutside(e) { if (!shell.contains(e.target)) closePopover(false); }
function onKey(e) {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    closePopover();
}
const onResize = () => { if (!shell.contains(document.activeElement) || document.activeElement.tagName !== 'INPUT') closePopover(false); };

/** @param {boolean} [refocus=true] return focus to the anchor */
export function closePopover(refocus = true) {
    if (!shell) return;
    const { anchor, onClose } = current;
    shell.remove();
    shell = null;
    current = null;
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    if (refocus && anchor.isConnected) anchor.focus({ preventScroll: true });
    onClose?.();
}

/**
 * @param {HTMLElement} anchor
 * @param {string} label - accessible name
 * @param {() => string} html - trusted markup (escape data before building it)
 * @param {object} on
 * @param {(btn: HTMLElement) => boolean|void} [on.click] - a [data-pop] button; return true to keep it open (re-rendered)
 * @param {(name: string) => boolean|void} [on.submit] - the form's text field, trimmed and non-empty
 * @param {() => void} [on.close]
 */
export function openPopover(anchor, label, html, { click, submit, close } = {}) {
    closePopover(false);
    const at = anchor.getBoundingClientRect();
    shell = document.createElement('div');
    shell.className = 'tk-pop';
    shell.setAttribute('role', 'dialog');
    shell.setAttribute('aria-label', label);
    current = { anchor, onClose: close };
    document.body.append(shell);

    const render = () => {
        const key = document.activeElement?.dataset?.pop;
        shell.innerHTML = html();
        shell.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - shell.offsetWidth - 8))}px`;
        shell.style.top = `${Math.max(8, Math.min(at.bottom + 5, window.innerHeight - shell.offsetHeight - 8))}px`;
        const back = key && [...shell.querySelectorAll('[data-pop]')].find((b) => b.dataset.pop === key);
        (back || shell.querySelector('[data-pop], input'))?.focus({ preventScroll: true });
    };
    const settle = (keep) => { if (keep && shell) render(); else closePopover(); };

    shell.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-pop]');
        if (btn) settle(click?.(btn));
    });
    shell.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = e.target.querySelector('input').value.trim();
        if (name) settle(submit?.(name));
    });
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    render();
}
