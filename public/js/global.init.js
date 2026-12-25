import { getBasePath, initUtils, showToast } from './utils.js';

initUtils();

document.getElementById('copyright-year').textContent = new Date().getFullYear();

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register(`${getBasePath()}/sw.js`)
            .catch(err => console.warn('SW registration failed:', err));
    });

    // A page with no controller at boot is a first install or a hard reload: the build on screen is already
    // current, so no toast.
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController) return;
        // Explicit break: with the button beside it the text wraps mid-word otherwise.
        const toast = showToast('장난감이 업데이트 되었습니다\n- 새로고침 필요', 'info', 0);
        const btn = document.createElement('button');
        btn.className = 'btn btn-primary btn-sm';
        btn.textContent = '새로고침';
        btn.addEventListener('click', () => location.reload());
        toast.append(btn);
    }, { once: true });
}
