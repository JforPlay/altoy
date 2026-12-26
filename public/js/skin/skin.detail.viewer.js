import {
    getUrlParam,
    setUrlParams,
    showElement,
    hideElement,
    toggleElement,
    normalizeRomanNumerals,
    createIcon,
    createImgElement,
    createGemIconImg,
    IMG_FALLBACKS,
    setupDropdown,
    loadPageData,
    renderStatus,
    requireElements,
    getStorageItem,
    setStorageItem,
    shipgirlInfoUrl,
} from '../utils.js';
import {
    init as initSkinData,
    ensureCharacterFuse,
    searchCharacters,
    getSkinsForCharacter,
    getSkinByName,
    getAllCharacterNames,
    getCharacterNameByGid,
    getCharacterGid,
    getReleaseDate,
    ensureReleaseDates,
    getSkinFilterData,
} from './skin.data.js';
import { ensureExpressionManifest, ensureHxManifest } from '../expression-manifest.js';
import {
    stopCurrentAudio,
    handlePlayClick,
    syncPlayingButton,
    subscribePlayback,
    seekTo,
    createVolumeControlElement,
    attachVolumeListeners,
} from './skin.audio.js';
import { initStage, renderStage, setHxManifest, clearStage } from './skin.detail.stage.js';
import { initSearchModal } from './skin.detail.search.js';
import {
    VOICE_MODE_DEFAULT,
    VOICE_MODE_ALT,
    voiceToggleLabels,
    effectiveVoiceMode,
    resolveVoiceSrc,
} from './skin.voice-alt.js';

const VOICE_OPEN_KEY = 'skinDetailVoiceOpen';

const TAB_ORDER = ['normal', 'oath', 'asmr'];
const TAB_LABELS = { normal: '대사', oath: '서약', asmr: 'ASMR' };

const EMPTY_STAGE_MESSAGE = '함순이를 고르면 일러스트가 나옵니다.';
const PLAYER_IDLE_LABEL = '재생 중인 대사가 없습니다';

/**
 * 기믹 tag → [hue slug, short label]. `.sdv-skin-tag[data-gm]` (skin.detail.viewer.console.css) takes its
 * colour from the slug. The short label is display-only, for tags too long for a one-line row. An unlisted
 * tag renders in full, in the neutral chip.
 */
const GIMMICKS = {
    '배경': ['bg'],
    '특수배경 (움짤)': ['anim', '움짤'],
    'L2D': ['l2d'],
    'L2D+': ['l2d'],
    '쁘띠모션': ['petit', '쁘띠'],
    '브금': ['bgm'],
    '듀얼': ['dual'],
    '특수 쁘띠모션': ['petit', '특수 쁘띠'],
    '입막음': ['dmg'],
    'ASMR': ['asmr'],
};

document.addEventListener('DOMContentLoaded', async () => {
    const elements = {
        charInput: document.getElementById('character-search-input'),
        charDropdown: document.getElementById('character-dropdown-content'),
        skinRail: document.getElementById('skin-rail'),
        skinTitle: document.getElementById('skin-title'),
        skinType: document.getElementById('skin-type'),
        skinMeta: document.getElementById('skin-meta'),
        stage: document.getElementById('skin-stage'),
        voiceTabs: document.getElementById('voice-tabs'),
        voiceList: document.getElementById('voice-list'),
    };
    if (!requireElements(elements, 'Skin detail')) return;

    const consoleEl = document.querySelector('.sdv-console');
    const charClear = document.getElementById('character-search-clear');
    const railCount = document.getElementById('skin-rail-count');
    const voiceDesc = document.getElementById('voice-desc');
    const voiceBank = document.getElementById('voice-bank');
    const voiceToggle = document.getElementById('voice-toggle');
    const voicePeek = document.getElementById('voice-peek');
    const playerBar = document.getElementById('player-bar');
    const skeleton = document.getElementById('loading-skeleton');
    const browseBtn = document.getElementById('skin-browse-btn');
    const charDbLink = document.getElementById('char-db-link');
    const stageDbLink = document.getElementById('stage-db-link');

    let skinRenderToken = 0;
    let isApplyingURLState = false;
    let voiceMode = VOICE_MODE_DEFAULT;
    let currentVoiceSkin = null;
    let currentCharName = '';
    let currentSkinName = '';
    let activeTab = 'normal';
    let voiceOpen = true;
    let seeking = false;
    let skinTagsByChar = null;

    initStage();

    // Status needs a node of its own: `renderStatus` replaces its container's children, and #skin-stage holds
    // the art frame `initStage` keeps a live reference to.
    const statusHost = document.createElement('div');
    statusHost.className = 'sdv-stage-status';
    elements.stage.appendChild(statusHost);

    const player = buildPlayerBar();
    subscribePlayback(onPlaybackChange);

    if (browseBtn) browseBtn.disabled = true;

    const dataLoaded = await loadPageData(
        async () => {
            if (!await initSkinData()) throw new Error('스킨 데이터를 불러오지 못했습니다.');
            return true;
        },
        statusHost,
        {
            contextLabel: 'Skin detail',
            // The combobox is wired only after a successful load, so left enabled it would be a silent no-op.
            onError: () => {
                elements.charInput.placeholder = '데이터 로딩 실패';
                elements.charInput.disabled = true;
                if (browseBtn) browseBtn.disabled = true;
            },
        },
    );
    if (!dataLoaded) return;
    elements.charInput.placeholder = '함순이를 검색/선택해주세요...';
    elements.charInput.disabled = false;
    if (browseBtn) browseBtn.disabled = false;

    setupCharacterDropdown();
    initSearchModal({
        onPick: (charName, skinName) => {
            selectCharacter(charName, false);
            selectSkin(skinName);
        },
    });

    elements.skinRail.addEventListener('click', onRailClick);
    elements.voiceTabs.addEventListener('click', onTabClick);
    elements.voiceList.addEventListener('click', handlePlayClick);
    if (voiceDesc) voiceDesc.addEventListener('click', handlePlayClick);

    elements.voiceList.setAttribute('role', 'tabpanel');

    setupVoiceCollapse();

    window.addEventListener('popstate', applyFiltersFromURL);

    const linkedName = getUrlParam('gid') ? '' : getUrlParam('character')?.trim();
    if (linkedName && !getAllCharacterNames().includes(linkedName)) await ensureCharacterFuse();
    applyFiltersFromURL();
    // Set by skin.detail.boot.js. The real content holds the space now, and an unknown name must not keep a gap.
    consoleEl?.classList.remove('is-linked');

    function setupCharacterDropdown() {
        setupDropdown({
            input: elements.charInput,
            dropdown: elements.charDropdown,
            items: getAllCharacterNames(),
            getLabel: (name) => name,
            filterItems: (query) => searchCharacters(query).map(res => res.item.name),
            onSelect: (name) => {
                selectCharacter(name);
                selectDefaultSkin(name);
            },
            onInputChange: syncCharClear,
            emptyMessage: '검색 결과가 없습니다',
        });

        // setupDropdown closes on any document click outside the input and the panel, so without
        // stopPropagation the list that focus() opens is shut again by this same click.
        charClear?.addEventListener('click', (e) => {
            e.stopPropagation();
            elements.charInput.value = '';
            syncCharClear();
            elements.charInput.focus();
        });
    }

    /** Call this wherever code sets the value: assigning `.value` fires no input event. */
    function syncCharClear() {
        if (charClear) charClear.hidden = !elements.charInput.value;
    }

    function selectCharacter(name, clearSkin = true) {
        currentCharName = name;
        syncDbLinks();
        elements.charInput.value = name;
        syncCharClear();
        if (clearSkin) {
            currentSkinName = '';
            clearSkinDetails();
        }
        renderSkinRail(name);
        updateURLWithFilters();
    }

    function syncDbLinks() {
        const name = currentCharName;
        if (name) {
            const gid = getCharacterGid(name);
            const href = shipgirlInfoUrl(name, gid);
            for (const a of [charDbLink, stageDbLink]) if (a) a.href = href;
            if (charDbLink) {
                charDbLink.querySelector('.sdv-db-name')?.replaceChildren(name);
                charDbLink.title = `${name} 함순이 DB`;
            }
        }
        if (charDbLink) toggleElement(charDbLink, Boolean(name));
    }

    function selectSkin(skinName) {
        if (!skinName) return;
        currentSkinName = skinName;
        markActiveRow();
        displaySkinDetails(skinName);
        updateURLWithFilters();
    }

    /** The index lists the default skin first. */
    function selectDefaultSkin(charName) {
        selectSkin(getSkinsForCharacter(charName)[0]);
    }

    function onRailClick(event) {
        const row = event.target.closest('.sdv-skin-row');
        if (!row || !elements.skinRail.contains(row)) return;
        selectSkin(row.dataset.skin);
    }

    function skinTagsFor(charName) {
        if (!skinTagsByChar) {
            skinTagsByChar = new Map();
            getSkinFilterData().pool.forEach((row) => {
                const key = normalizeRomanNumerals(row.charName);
                let bucket = skinTagsByChar.get(key);
                if (!bucket) {
                    bucket = new Map();
                    skinTagsByChar.set(key, bucket);
                }
                bucket.set(row.skinName, row.tagList);
            });
        }
        return skinTagsByChar.get(normalizeRomanNumerals(charName)) || new Map();
    }

    function renderSkinRail(charName) {
        const names = getSkinsForCharacter(charName);
        const tags = skinTagsFor(charName);

        elements.skinRail.replaceChildren();
        names.forEach(name => elements.skinRail.appendChild(createSkinRow(name, tags.get(name) || [])));
        renderRailCount(names.length);
        markActiveRow();
    }

    /** Emptied rather than blanked, so the sheet's `:empty { display: none }` still fires. */
    function renderRailCount(count) {
        if (!railCount) return;
        railCount.replaceChildren();
        if (count <= 0) return;
        const figure = document.createElement('strong');
        figure.textContent = String(count);
        railCount.append('스킨 ', figure, '개');
    }

    function createSkinRow(skinName, tagList) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'sdv-skin-row';
        row.dataset.skin = skinName;
        row.title = skinName;

        const name = document.createElement('span');
        name.className = 'sdv-skin-name';
        name.textContent = skinName;
        row.appendChild(name);

        if (tagList.length > 0) {
            const tags = document.createElement('span');
            tags.className = 'sdv-skin-tags';
            tagList.forEach((tag) => {
                const [slug, short] = GIMMICKS[tag] || [];
                const badge = document.createElement('span');
                badge.className = 'badge sdv-skin-tag';
                if (slug) badge.dataset.gm = slug;
                if (short) badge.title = tag;
                badge.textContent = short || tag;
                tags.appendChild(badge);
            });
            row.appendChild(tags);
        }
        return row;
    }

    function markActiveRow() {
        elements.skinRail.querySelectorAll('.sdv-skin-row').forEach((row) => {
            if (row.dataset.skin === currentSkinName) row.setAttribute('aria-current', 'true');
            else row.removeAttribute('aria-current');
        });
    }

    /**
     * The first skin pick is what starts the manifest fetch; the search shell must not request it
     * (tests/smoke/skin-detail-expression-loading.spec.mjs).
     */
    async function displaySkinDetails(skinName) {
        const renderToken = ++skinRenderToken;
        const isCurrent = () => renderToken === skinRenderToken;
        showElement(skeleton);

        // Neither rejects. Started together, used as they arrive: the text needs only the skin's own file.
        const manifestReady = ensureExpressionManifest();
        const datesReady = ensureReleaseDates();

        let skin = null;
        try {
            skin = await getSkinByName(skinName);
        } catch (error) {
            console.error('Failed to load skin details', error);
        }
        if (!isCurrent()) return;
        if (!skin) {
            hideElement(skeleton);
            clearStage();
            clearStageHeader();
            renderStatus(statusHost, '스킨 정보를 불러올 수 없습니다.', 'error');
            return;
        }

        renderStatus(statusHost, '');
        renderStageHeader(skin, skinName);
        renderVoicePanel(skin);
        datesReady.then(() => { if (isCurrent()) renderStageHeader(skin, skinName); });

        const manifest = await manifestReady;
        if (!isCurrent()) return;
        renderStage(skin, manifest, skinName);
        hideElement(skeleton);

        // A third-party host: it only adds the 검열판 toggle, so the art never waits for it.
        const hx = await ensureHxManifest();
        if (hx && isCurrent()) setHxManifest(hx);
    }

    function renderStageHeader(skin, skinName) {
        elements.skinTitle.textContent = skinName;
        if (stageDbLink) showElement(stageDbLink);

        const type = skin['스킨 타입 - 한글'] || '';
        elements.skinType.textContent = type;
        toggleElement(elements.skinType, Boolean(type));

        // 출시 stays on the date: beside 한정 a bare date reads as the END of the
        // limited run rather than the start of it.
        const parts = [];
        const release = getReleaseDate(skin['클뜯 id']);
        const sale = [skin['기간'], release && `출시 ${release}`].filter(Boolean).join(' · ');
        if (sale) parts.push(sale);
        elements.skinMeta.replaceChildren();
        if (parts.length) elements.skinMeta.append(parts.join(' · '));
        if (skin['재화']) {
            if (parts.length) elements.skinMeta.append(' · ');
            elements.skinMeta.append(
                createGemIconImg(),
                ` ${Number(skin['재화']).toLocaleString()}`
            );
        }
        toggleElement(elements.skinMeta, Boolean(elements.skinMeta.firstChild));
    }

    function clearStageHeader() {
        elements.skinTitle.textContent = '';
        elements.skinType.textContent = '';
        hideElement(elements.skinType);
        elements.skinMeta.replaceChildren();
        hideElement(elements.skinMeta);
        if (stageDbLink) hideElement(stageDbLink);
    }

    function clearSkinDetails() {
        skinRenderToken += 1;
        currentVoiceSkin = null;
        stopCurrentAudio();
        clearStage();
        clearStageHeader();
        elements.voiceTabs.replaceChildren();
        elements.voiceList.replaceChildren();
        voiceBank?.replaceChildren();
        // `.sdv-voice-desc:empty` collapses the block, so emptying it is enough.
        voiceDesc?.replaceChildren();
        hideElement(skeleton);
        renderStatus(statusHost, EMPTY_STAGE_MESSAGE, 'empty');
    }

    function renderVoicePanel(skin = currentVoiceSkin) {
        if (!skin) return;
        currentVoiceSkin = skin;

        const altKind = skin['voice_alt_kind'] || '';
        const mode = effectiveVoiceMode(altKind, voiceMode);
        const groups = collectVoiceGroups(skin);
        const available = TAB_ORDER.filter(key => groups[key].length > 0);
        if (!available.includes(activeTab)) activeTab = available[0] || 'normal';

        renderVoiceTabs(available, groups);
        renderVoiceBank(altKind);
        renderVoiceDesc(skin, mode);
        // The ASMR bank has no alternate recordings, so it always plays the
        // default one instead of rendering every row disabled under 대체 CV.
        renderVoiceList(groups[activeTab] || [], activeTab === 'asmr' ? VOICE_MODE_DEFAULT : mode, skin);
        syncPlayingButton();
    }

    function renderVoiceTabs(available, groups) {
        elements.voiceTabs.replaceChildren();
        available.forEach((key) => {
            const tab = document.createElement('button');
            tab.type = 'button';
            tab.className = 'sdv-tab';
            tab.dataset.tab = key;
            tab.id = `voice-tab-${key}`;
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-controls', 'voice-list');
            tab.setAttribute('aria-selected', String(key === activeTab));
            tab.textContent = `${TAB_LABELS[key]} ${groups[key].length}`;
            elements.voiceTabs.appendChild(tab);
        });
        elements.voiceList.setAttribute('aria-labelledby', `voice-tab-${activeTab}`);
    }

    function onTabClick(event) {
        const tab = event.target.closest('.sdv-tab');
        if (!tab || tab.dataset.tab === activeTab) return;
        activeTab = tab.dataset.tab;
        renderVoicePanel();
    }

    function renderVoiceBank(kind) {
        if (!voiceBank) return;
        voiceBank.replaceChildren();
        if (!kind) return;

        const labels = voiceToggleLabels(kind);
        voiceBank.setAttribute('role', 'group');
        voiceBank.setAttribute('aria-label', '음성 선택');

        [[VOICE_MODE_DEFAULT, labels.default], [VOICE_MODE_ALT, labels.alt]].forEach(([mode, label]) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'sdv-bank-btn';
            button.setAttribute('aria-pressed', String(voiceMode === mode));
            button.textContent = label;
            button.addEventListener('click', () => {
                if (voiceMode === mode) return;
                voiceMode = mode;
                stopCurrentAudio();
                renderVoicePanel();
            });
            voiceBank.appendChild(button);
        });
    }

    function renderVoiceList(lines, mode, skin) {
        elements.voiceList.replaceChildren();
        if (activeTab === 'asmr') {
            const illustration = createAsmrIllustration(skin);
            if (illustration) elements.voiceList.append(...illustration);
        }
        lines.forEach(line => elements.voiceList.appendChild(createVoiceRow(line, mode)));
    }

    function createVoiceRow(line, mode) {
        const row = document.createElement('div');
        row.className = 'sdv-line';

        const label = document.createElement('span');
        label.className = 'sdv-line-label';
        label.textContent = line.label;
        label.title = line.label;

        // A div, not a p: `.sdv-line-text` carries no margin reset, so a
        // paragraph's UA margins would inflate every row.
        const text = document.createElement('div');
        text.className = 'sdv-line-text';
        text.textContent = line.text;

        const src = resolveVoiceSrc(line, mode);
        const missingAlt = mode === VOICE_MODE_ALT && !src && !!line.src;
        row.append(
            label,
            text,
            createPlayButton(src, line.label, missingAlt ? '대체 음성이 없는 대사입니다' : ''),
        );
        return row;
    }

    function createPlayButton(src, label = '', missingTitle = '') {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-icon play-voice-btn';
        button.setAttribute('aria-label', src ? '대사 재생' : (missingTitle || '대사 음성 없음'));
        if (src) {
            button.dataset.src = src;
            button.dataset.label = label;
        } else {
            button.disabled = true;
            if (missingTitle) button.title = missingTitle;
        }
        button.appendChild(createIcon('fas fa-play'));
        return button;
    }

    function renderVoiceDesc(skin, mode) {
        if (!voiceDesc) return;
        voiceDesc.replaceChildren();

        const items = [];
        if (skin['설명']) items.push(createDescriptionItem('설명', skin['설명']));
        const intro = skin['자기소개'];
        if (intro && intro.voiceline) {
            const src = intro.voicelink
                ? resolveVoiceSrc({ src: intro.voicelink, altSrc: intro.voicelink_alt || '' }, mode)
                : '';
            const item = createDescriptionItem('자기소개', intro.voiceline, src);
            item.classList.add('sdv-desc-intro');
            items.push(item);
        }

        voiceDesc.append(...items);
    }

    function createDescriptionItem(titleText, bodyText, voiceSrc = '') {
        const item = document.createElement('div');
        item.className = 'sdv-desc-item';

        const title = document.createElement('strong');
        title.className = 'sdv-desc-title';
        title.textContent = titleText;

        const body = document.createElement('span');
        body.className = 'sdv-desc-text';
        body.textContent = bodyText;

        item.append(title, body);
        if (voiceSrc) item.appendChild(createPlayButton(voiceSrc, titleText));
        return item;
    }

    function createAsmrIllustration(skin) {
        const asmrPainting = skin['ASMR 일러'];
        if (!asmrPainting) return null;

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'btn btn-secondary btn-sm sdv-asmr-toggle';
        toggleBtn.setAttribute('aria-expanded', 'false');

        const toggleLabel = document.createElement('span');
        toggleLabel.textContent = 'ASMR 일러스트 보기';
        toggleBtn.append(createIcon('fas fa-image'), toggleLabel);

        const container = document.createElement('div');
        container.className = 'sdv-asmr-illust hidden';
        container.appendChild(createImgElement(asmrPainting, 'ASMR 일러스트', {
            fallback: IMG_FALLBACKS.DEFAULT,
        }));

        toggleBtn.addEventListener('click', () => {
            const isVisible = !container.classList.contains('hidden');
            toggleElement(container, !isVisible);
            toggleBtn.setAttribute('aria-expanded', String(!isVisible));
            toggleLabel.textContent = isVisible ? 'ASMR 일러스트 보기' : 'ASMR 일러스트 숨기기';
        });

        return [toggleBtn, container];
    }

    function collectVoiceGroups(skin) {
        const { normal, oath } = collectVoiceLines(skin);
        const asmrVoices = Array.isArray(skin['ASMR 음성']) ? skin['ASMR 음성'] : [];
        return {
            normal,
            // 서약 lines exist in the data for skins that cannot show them in game.
            oath: skin['ex_chat_status'] === 1 ? oath : [],
            asmr: asmrVoices.map((line, i) => ({
                label: `ASMR ${String(i + 1).padStart(2, '0')}`,
                text: line.voiceline || '',
                src: line.voicelink || '',
                altSrc: '',
            })),
        };
    }

    function collectVoiceLines(skin) {
        const normal = [];
        const oath = [];

        const addLine = (target, key, label) => {
            const val = skin[key];
            if (!val || !val.voiceline) return;
            target.push({ label, text: val.voiceline, src: val.voicelink || '', altSrc: val.voicelink_alt || '' });
        };

        const priority = ["입수시", "상세확인", "실망", "낯섦", "호감", "기쁨", "사랑", "서약"];
        priority.forEach(k => addLine(normal, k, k));

        // Gift voice lines: audio-only (game ships voice, no transcript).
        const giftKeys = ['선호 선물', '비선호 선물'];
        giftKeys.forEach(k => {
            const val = skin[k];
            if (!val) return;
            if (val.voicelink || val.voiceline) {
                normal.push({ label: k, text: val.voiceline || '', src: val.voicelink || '', altSrc: val.voicelink_alt || '' });
            }
        });

        const skipFromAuto = new Set(['설명', '자기소개', '드랍 설명', '함대 특수대사', ...giftKeys]);
        Object.keys(skin).forEach(k => {
            if (priority.includes(k)) return;
            if (k.endsWith('_ex')) {
                addLine(oath, k, k.replace('_ex', ' EX'));
            } else if (skin[k] && skin[k].voiceline && !skipFromAuto.has(k)) {
                addLine(normal, k, k);
            }
        });

        if (skin['함대 특수대사']) {
            skin['함대 특수대사'].forEach(l => {
                if (l.voiceline) {
                    normal.push({ label: '함대 특수대사', text: l.voiceline, src: l.voicelink || '', altSrc: l.voicelink_alt || '' });
                }
            });
        }

        return { normal, oath };
    }

    function setupVoiceCollapse() {
        setVoiceOpen(getStorageItem(VOICE_OPEN_KEY, '1') !== '0');
        voiceToggle?.addEventListener('click', () => setVoiceOpen(!voiceOpen));
        voicePeek?.addEventListener('click', () => setVoiceOpen(true));
    }

    function setVoiceOpen(open) {
        voiceOpen = open;
        consoleEl?.classList.toggle('voice-closed', !open);
        toggleElement(voicePeek, !open);
        voiceToggle?.setAttribute('aria-expanded', String(open));
        voiceToggle?.setAttribute('aria-label', open ? '대사 패널 접기' : '대사 패널 펼치기');
        setStorageItem(VOICE_OPEN_KEY, open ? '1' : '0');
    }

    /** Built once at boot, not per skin: the bar has to survive the drawer re-renders it reports on. */
    function buildPlayerBar() {
        if (!playerBar) return null;

        // A level meter that is still a <button>, so stopping stays reachable once the row that started it
        // has scrolled away.
        const wave = document.createElement('button');
        wave.type = 'button';
        wave.className = 'sdv-player-wave';
        wave.setAttribute('aria-label', '재생 중지');
        wave.title = '재생 중지';
        for (let i = 0; i < 4; i++) wave.appendChild(document.createElement('span'));
        wave.addEventListener('click', () => stopCurrentAudio());

        const label = document.createElement('span');
        label.className = 'sdv-player-label';
        label.textContent = PLAYER_IDLE_LABEL;

        const time = document.createElement('span');
        time.className = 'sdv-player-time';
        time.textContent = '0:00';

        const widget = createVolumeControlElement();
        const volumeIcon = widget.querySelector('.volume-icon');
        const volume = widget.querySelector('.volume-slider') || widget;
        volume.classList.add('sdv-player-volume');

        const row = document.createElement('div');
        row.className = 'sdv-player-row';
        row.append(wave, label, time, volumeIcon, volume);

        const seek = document.createElement('input');
        seek.type = 'range';
        seek.className = 'sdv-player-seek';
        seek.min = '0';
        seek.max = '0';
        // 0.25, not 0.01: arrow keys move by `step`, and hundredths take ~300 presses to cross a 3-second
        // voice line.
        seek.step = '0.25';
        seek.value = '0';
        seek.disabled = true;
        seek.setAttribute('aria-label', '재생 위치');

        // `seeking` only holds back the subscription's writes: playback continues during a drag, and a
        // timeupdate would push the thumb off the pointer.
        seek.addEventListener('input', () => seekTo(Number(seek.value)));
        seek.addEventListener('pointerdown', () => { seeking = true; });
        ['pointerup', 'pointercancel', 'change'].forEach(evt =>
            seek.addEventListener(evt, () => { seeking = false; }));

        playerBar.replaceChildren(row, seek);
        attachVolumeListeners();

        // --sdv-player-h keeps the scroll-to-top button clear of this bar (the `:has` rule in
        // skin.detail.viewer.console.css). Measured, because the height follows --spacing tokens that change
        // at the breakpoints.
        if (typeof ResizeObserver === 'function') {
            new ResizeObserver(() => {
                document.documentElement.style.setProperty('--sdv-player-h', `${playerBar.offsetHeight}px`);
            }).observe(playerBar);
        }

        return { label, seek, time, wave };
    }

    /**
     * The bar is permanently visible on purpose: appearing on first playback would make the drawer's bottom
     * edge jump and hide the volume slider until then.
     */
    function onPlaybackChange({ playing, label, currentTime, duration }) {
        if (!player) return;
        player.wave.classList.toggle('is-playing', !!playing);
        player.label.textContent = label || PLAYER_IDLE_LABEL;
        player.label.title = label || '';

        player.seek.disabled = !(duration > 0);
        player.seek.max = String(duration > 0 ? duration : 0);
        if (!seeking) player.seek.value = String(duration > 0 ? Math.min(currentTime, duration) : 0);

        const clock = duration > 0
            ? `${formatClock(currentTime)} / ${formatClock(duration)}`
            : formatClock(currentTime);
        player.time.textContent = clock;
        player.seek.setAttribute('aria-valuetext', clock);
    }

    /** mm:ss for the elapsed readout (utils' formatTime is the "1m 23s" report form). */
    function formatClock(seconds) {
        const total = Math.max(0, Math.floor(seconds || 0));
        return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
    }

    function updateURLWithFilters() {
        if (isApplyingURLState) return;
        setUrlParams({
            character: currentCharName || null,
            skin: currentSkinName || null,
        }, { clear: true });
    }

    function applyFiltersFromURL() {
        isApplyingURLState = true;
        try {
            const char = getUrlParam('character');
            const gid = getUrlParam('gid');
            const skin = getUrlParam('skin');

            let matchedName = gid ? getCharacterNameByGid(gid) : '';

            if (!matchedName && !char) {
                currentCharName = '';
                syncDbLinks();
                currentSkinName = '';
                elements.charInput.value = '';
                syncCharClear();
                elements.skinRail.replaceChildren();
                renderRailCount(0);
                clearSkinDetails();
                return;
            }

            if (!matchedName) {
                const normalizedChar = char.trim();
                const allNames = getAllCharacterNames();
                matchedName = allNames.includes(normalizedChar) ? normalizedChar : '';

                if (!matchedName) {
                    const results = searchCharacters(normalizedChar);
                    if (results.length > 0 && (results[0].score ?? 1) < 0.3) {
                        matchedName = results[0].item.name;
                    }
                }
            }

            if (!matchedName) {
                clearSkinDetails();
                return;
            }

            // A popstate onto a DIFFERENT 함순이 must drop the old stage; the same character
            // keeps its rendered skin when the new URL names none.
            selectCharacter(matchedName, matchedName !== currentCharName);

            if (!skin) {
                if (!currentSkinName) selectDefaultSkin(matchedName);
                return;
            }
            const skins = getSkinsForCharacter(matchedName);
            const normalizedSkin = normalizeRomanNumerals(skin);
            const matchedSkin = skins.includes(skin)
                ? skin
                : skins.find(skinName => normalizeRomanNumerals(skinName) === normalizedSkin);

            if (matchedSkin) {
                selectSkin(matchedSkin);
            } else {
                selectDefaultSkin(matchedName);
            }
        } finally {
            isApplyingURLState = false;
        }
    }
});
