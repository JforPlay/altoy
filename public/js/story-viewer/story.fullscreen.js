/**
 * `is-wide` (the player covers the navbar) is the part that works everywhere. The Fullscreen API only adds hiding the
 * browser's own bars, and iPhone Safari has it for videos alone.
 * The document goes full screen, not the player: the transcript, toasts and search live outside the player.
 */
export function setupFullscreen(viewer) {
    const root = viewer.elements.storyViewerView;
    const btn = viewer.elements.fullscreenBtn;
    if (!root || !btn) return { toggle() {}, exit() {}, isOn: () => false };

    const isOn = () => root.classList.contains('is-wide');
    const set = (on) => {
        root.classList.toggle('is-wide', on);
        btn.setAttribute('aria-pressed', String(on));
    };
    const exit = () => {
        set(false);
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
    const toggle = () => {
        if (isOn()) { exit(); return; }
        set(true);
        // A refusal keeps the navbar covered, which is all an iPhone gets.
        document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
    };

    root.classList.toggle('no-fullscreen-api', !document.fullscreenEnabled);
    btn.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
    document.addEventListener('fullscreenchange', () => {
        // Esc and the phone's back gesture end it without telling us; a story closed while the request was pending
        // must not leave the list in full screen.
        if (!document.fullscreenElement || !isOn()) exit();
    });
    return { toggle, exit, isOn };
}
