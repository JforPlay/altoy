/**
 * Classic and blocking on purpose: `is-linked` makes the sheet hold the space a linked 함순이 will fill, and only
 * a script the parser waits for runs before the first paint. The CSP blocks an inline one.
 */
if (/[?&](character|gid)=[^&]/.test(location.search)) {
    document.currentScript.parentElement.classList.add('is-linked');
}
