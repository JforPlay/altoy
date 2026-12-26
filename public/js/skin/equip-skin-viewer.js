import {
    debounce, getUrlParam, setUrlParams,
    showElement, hideElement, showToast, createSearchIndex, ensureFuse,
    createImgElement, IMG_FALLBACKS, setupFpsDisplay, renderStatus
} from '../utils.js';
import { EquipSkinData } from './equip-skin.data.js';
import { EquipSkinPreview } from './equip-skin.preview.js';

document.addEventListener('DOMContentLoaded', async () => {
    const data = new EquipSkinData();

    const themeSearch = document.getElementById('theme-search');
    const themeList = document.getElementById('theme-list');
    const themeTotalCount = document.getElementById('theme-total-count');
    const skinGridContainer = document.getElementById('skin-grid-container');
    const skinInfo = document.getElementById('skin-info');
    const skinIcon = document.getElementById('skin-icon');
    const skinName = document.getElementById('skin-name');
    const skinDesc = document.getElementById('skin-desc');
    const skinTypeChips = document.getElementById('skin-type-chips');
    const skinSpritePreview = document.getElementById('skin-sprite-preview');
    const fireButton = document.getElementById('fire-button');
    const loopButton = document.getElementById('loop-button');
    const pauseButton = document.getElementById('pause-button');
    const simContainer = document.getElementById('simulation-container');
    const playerArea = document.getElementById('player-area');
    const speedButtons = Array.from(document.querySelectorAll('.speed-btn'));

    let activeThemeId = null;
    let activeSkinId = null;
    let currentSpeed = 1;
    let themeSearchIndex = null;
    let selectSkinToken = 0;

    const preview = new EquipSkinPreview(simContainer, data);
    preview.onError = (error) => {
        console.error('Equipment skin preview failed:', error);
        updateLoopButton(false);
        showToast('미리보기 재생 실패', 'error');
    };

    themeList.setAttribute('aria-busy', 'true');
    skinGridContainer.setAttribute('aria-busy', 'true');
    try {
        await data.loadData();
    } catch (e) {
        showToast('데이터 로드 실패', 'error');
        console.error('Failed to load skin data:', e);
        renderPlaceholder(skinGridContainer, '데이터를 불러오지 못했습니다. 잠시 후 다시 시도하세요.');
        preview.destroy();
        return;
    } finally {
        themeList.setAttribute('aria-busy', 'false');
        skinGridContainer.setAttribute('aria-busy', 'false');
    }

    preview.init();

    // Not awaited: a slow CDN must not hold back the page, and the search has a plain fallback.
    ensureFuse().then(() => {
        themeSearchIndex = createSearchIndex(
            data.themeList.map(t => ({ id: t.id, name: t.name })),
            { keys: ['name'], threshold: 0.4 }
        );
    });

    function renderPlaceholder(container, message) {
        const card = document.createElement('div');
        card.className = 'card placeholder-card';
        const text = document.createElement('p');
        text.textContent = message;
        card.appendChild(text);
        container.replaceChildren(card);
    }

    function setPressed(button, isPressed, activeClass = 'is-active') {
        button.classList.toggle(activeClass, isPressed);
        button.setAttribute('aria-pressed', String(isPressed));
    }

    function updateLoopButton(isLooping = preview.isLooping) {
        setPressed(loopButton, isLooping);
    }

    function updatePauseButton() {
        const icon = pauseButton.querySelector('.material-symbols-outlined');
        setPressed(pauseButton, preview.isPaused);
        pauseButton.setAttribute('aria-label', preview.isPaused ? '재생' : '일시정지');
        if (icon) {
            icon.textContent = preview.isPaused ? 'play_arrow' : 'pause';
        }
    }

    function updateSpeedButtons() {
        for (const button of speedButtons) {
            const isActive = Number(button.dataset.speed) === currentSpeed;
            setPressed(button, isActive);
        }
    }

    function updateThemeActiveState() {
        themeList.querySelectorAll('.esv-theme-item').forEach(el => {
            const isActive = Number(el.dataset.themeId) === activeThemeId;
            setPressed(el, isActive, 'active');
        });
    }

    function updateSkinActiveState() {
        skinGridContainer.querySelectorAll('.esv-skin-card').forEach(el => {
            const isActive = Number(el.dataset.skinId) === activeSkinId;
            setPressed(el, isActive, 'active');
        });
    }

    function renderThemeList(themes) {
        if (!themes.length) {
            renderStatus(themeList, '검색 결과가 없습니다.', 'empty', { compact: true });
            return;
        }

        const fragment = document.createDocumentFragment();
        for (const theme of themes) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'esv-theme-item';
            button.dataset.themeId = theme.id;
            button.setAttribute('aria-pressed', String(theme.id === activeThemeId));

            const name = document.createElement('span');
            name.className = 'theme-name';
            name.textContent = theme.name;

            const count = document.createElement('span');
            count.className = 'theme-count';
            count.textContent = String(theme.ids ? theme.ids.length : 0);

            button.append(name, count);
            fragment.appendChild(button);
        }
        themeList.replaceChildren(fragment);
        updateThemeActiveState();
    }

    renderThemeList(data.themeList);
    if (themeTotalCount) {
        themeTotalCount.textContent = `${data.themeList.length}개`;
    }
    updateLoopButton();
    updatePauseButton();
    updateSpeedButtons();

    themeSearch.addEventListener('input', debounce(() => {
        const query = themeSearch.value.trim();
        if (!query) {
            renderThemeList(data.themeList);
            return;
        }
        const filtered = themeSearchIndex
            ? themeSearchIndex.search(query).map(r => data.getTheme(r.item.id)).filter(Boolean)
            : data.themeList.filter(theme => theme.name.toLowerCase().includes(query.toLowerCase()));
        renderThemeList(filtered);
    }, 200));

    themeList.addEventListener('click', (event) => {
        const item = event.target.closest('.esv-theme-item');
        if (!item) return;
        selectTheme(Number(item.dataset.themeId));
    });

    function selectTheme(themeId, options = {}) {
        const { updateUrl = true, clearPreview = true } = options;
        const theme = data.getTheme(themeId);
        if (!theme) return false;

        activeThemeId = themeId;
        activeSkinId = null;
        selectSkinToken++;

        updateThemeActiveState();
        const skins = data.getSkinsForTheme(themeId);
        renderSkinGrid(skins);
        hideElement(skinInfo);

        if (clearPreview) {
            preview.stopLoop();
            preview.cancelPending();
            updateLoopButton(false);
        }

        if (updateUrl) {
            setUrlParams({ theme: themeId, skin: null }, { replace: true });
        }

        return true;
    }

    function renderSkinGrid(skins) {
        if (!skins.length) {
            renderPlaceholder(skinGridContainer, '이 테마에 스킨이 없습니다.');
            return;
        }

        const grid = document.createElement('div');
        grid.className = 'esv-skin-grid card-grid';

        const fragment = document.createDocumentFragment();
        for (const skin of skins) {
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'esv-skin-card';
            card.dataset.skinId = skin.id;
            card.dataset.rarity = skin.rarity || 3;
            card.setAttribute('aria-label', `${skin.name} 미리보기`);
            card.setAttribute('aria-pressed', String(skin.id === activeSkinId));

            const iconUrl = data.getEquipIconUrl(skin.icon);
            const img = createImgElement(iconUrl, skin.name, {
                className: 'esv-skin-card-img',
                fallback: IMG_FALLBACKS.DEFAULT
            });
            card.appendChild(img);
            const nameSpan = document.createElement('span');
            nameSpan.className = 'esv-skin-card-name';
            nameSpan.textContent = skin.name;
            card.appendChild(nameSpan);
            fragment.appendChild(card);
        }
        grid.appendChild(fragment);
        skinGridContainer.replaceChildren(grid);
        updateSkinActiveState();
    }

    skinGridContainer.addEventListener('click', (event) => {
        const card = event.target.closest('.esv-skin-card');
        if (!card) return;
        selectSkin(Number(card.dataset.skinId));
    });

    async function fireSelectedSkin(skin) {
        try {
            await preview.fireSkin(skin);
        } catch (error) {
            console.error('Failed to fire equipment skin preview:', error);
            showToast('미리보기 재생 실패', 'error');
        }
    }

    async function selectSkin(skinId, options = {}) {
        const { updateUrl = true, autoFire = true } = options;
        const skin = data.getSkin(skinId);
        if (!skin) return false;

        if (activeThemeId !== skin.themeid) {
            selectTheme(skin.themeid, { updateUrl: false, clearPreview: false });
        }

        activeSkinId = skin.id;
        const currentToken = ++selectSkinToken;
        const wasLooping = preview.isLooping;
        if (wasLooping) {
            preview.stopLoop();
        }

        updateSkinActiveState();
        skinName.textContent = skin.name;
        skinDesc.textContent = skin.desc || '';
        skinIcon.setAttribute('data-fallback', IMG_FALLBACKS.DEFAULT);
        skinIcon.src = data.getEquipIconUrl(skin.icon);
        skinIcon.alt = skin.name;

        const types = skin.equip_type || [];
        skinTypeChips.replaceChildren(...types.map(typeCode => {
            const chip = document.createElement('span');
            chip.className = 'esv-type-chip';
            chip.textContent = data.getEquipTypeName(typeCode);
            return chip;
        }));

        if (skin.bullet_name) {
            skinSpritePreview.setAttribute('data-onfail', 'hide');
            skinSpritePreview.src = data.getSpriteUrl(skin.bullet_name);
            skinSpritePreview.alt = skin.bullet_name;
            skinSpritePreview.style.display = '';
            showElement(skinSpritePreview);
        } else {
            skinSpritePreview.removeAttribute('data-onfail');
            skinSpritePreview.removeAttribute('src');
            skinSpritePreview.alt = '';
            hideElement(skinSpritePreview);
        }

        showElement(skinInfo);

        if (updateUrl) {
            setUrlParams({ theme: activeThemeId, skin: skin.id }, { replace: true });
        }

        if (wasLooping) {
            preview.startLoop(skin);
            updateLoopButton(true);
        } else if (autoFire) {
            await fireSelectedSkin(skin);
        }

        return currentToken === selectSkinToken;
    }

    fireButton.addEventListener('click', async () => {
        if (!activeSkinId) {
            showToast('스킨을 선택하세요', 'info');
            return;
        }
        const skin = data.getSkin(activeSkinId);
        if (skin) await fireSelectedSkin(skin);
    });

    loopButton.addEventListener('click', () => {
        if (!activeSkinId) {
            showToast('스킨을 선택하세요', 'info');
            return;
        }
        if (preview.isLooping) {
            preview.stopLoop();
            updateLoopButton(false);
        } else {
            const skin = data.getSkin(activeSkinId);
            if (skin) {
                preview.startLoop(skin);
                updateLoopButton(true);
            }
        }
    });

    pauseButton.addEventListener('click', () => {
        if (preview.isPaused) {
            preview.resume(currentSpeed);
        } else {
            preview.pause();
        }
        updatePauseButton();
    });

    speedButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            currentSpeed = parseFloat(btn.dataset.speed);
            updateSpeedButtons();
            if (!preview.isPaused) {
                preview.setSpeed(currentSpeed);
            }
        });
    });

    async function restoreUrlState() {
        const urlTheme = Number(getUrlParam('theme'));
        const urlSkin = Number(getUrlParam('skin'));
        const skin = data.getSkin(urlSkin);
        if (skin) {
            if (skin.id === activeSkinId) return;
            await selectSkin(urlSkin, { updateUrl: false });
            return;
        }

        if (data.getTheme(urlTheme)) {
            if (urlTheme === activeThemeId) return;
            selectTheme(urlTheme, { updateUrl: false });
            return;
        }

        if (getUrlParam('theme') || getUrlParam('skin')) {
            setUrlParams({ theme: null, skin: null }, { replace: true });
        }
    }

    await restoreUrlState();
    window.addEventListener('popstate', restoreUrlState);

    window.addEventListener('resize', debounce(() => {
        preview.engine?.updateLayoutAndScale(playerArea);
    }, 150));

    setupFpsDisplay(document.getElementById('fps-display'));
});
