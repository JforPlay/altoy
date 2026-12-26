import { debounce, fetchJSONWithCache, getUrlParam, setUrlParams, hideElement, showElement, toggleElement, makeKeyboardActivatable, loadPageData, renderStatus, DATA_FOR_TOY_BASE } from '../utils.js';
import { getExpressionData, updatePaintings, clearPaintings } from './story.painting.js';
import { resolveStoryPortrait } from './story.portrait.js';
import { ensurePaintingFrames } from './story.frames.js';
import { createTypewriter } from './story.typewriter.js';
import { loadSettings, settingsToCssVars, ensureFontLoaded, AUTO_DELAY_MS } from './story.settings.js';
import { setupReaderSettings } from './story.settings-ui.js';
import { setupFullscreen } from './story.fullscreen.js';
import { createReadLogStore } from './story.readlog.js';
import { clearLineEffects, handleLineShake, handleLineDialogShake, handleLinePaintingShake, handleLineFlashN, handleLineSoundEffect, clearFlashOverlay, handleLineFlash, playFlashoutCover } from './story.effects.js';
import { correctKrNameColor } from './story.text.js';
import { collectTranscriptLines, transcriptToPlainText, buildTranscriptFragment, extractSequenceLines } from './story.transcript.js';
import { resolveAudioCueUrl } from './story.bgm.js';
import { ensureExpressionManifest as loadExpressionManifest } from '../expression-manifest.js';
document.addEventListener('DOMContentLoaded', () => {
    window.StoryViewer = {
        config: {},
        storylineData: {},
        storylineSummaryData: {},
        shipgirlData: {},
        expressionManifest: null,
        paintingFrames: null,
        typewriter: null,
        uiHidden: false,
        settings: null,
        settingsPanel: null,
        fullscreen: null,
        readLog: null,
        currentEventId: null,
        currentMemoryId: null,
        currentStoryScript: [],
        scriptIndex: 0,
        lastPortraitUrl: null,
        nextMemory: null,
        _loadToken: 0,
        currentBgm: null,
        currentStoryDefaultBgUrl: null,
        audio: new Audio(),
        activeSfx: [],
        _sfxEpoch: 0,
        listScrollY: 0,
        _overlayOpener: null,

        activeOptionFlag: null,
        lastOptionIndex: -1,

        cachedTranscript: null,

        backgroundIndex: -1,

        BASE_URL: `${DATA_FOR_TOY_BASE}/`,

        elements: {
            eventSelectionView: document.getElementById('event-selection-view'),
            memorySelectionView: document.getElementById('memory-selection-view'),
            storyViewerView: document.getElementById('story-viewer-view'),
            eventGrid: document.getElementById('event-grid'),
            memoryGrid: document.getElementById('memory-grid'),
            searchBar: document.getElementById('search-bar'),
            backToEventBtn: document.getElementById('back-to-event-selection'),
            backToMemoryBtn: document.getElementById('back-to-memory-selection'),
            storyTitle: document.getElementById('story-title'),
            dialogueBox: document.getElementById('dialogue-box'),
            actorPortrait: document.getElementById('actor-portrait'),
            actorName: document.getElementById('actor-name'),
            dialogueText: document.getElementById('dialogue-text'),
            optionsBox: document.getElementById('options-box'),
            prevLineBtn: document.getElementById('prev-line-btn'),
            nextLineBtn: document.getElementById('next-line-btn'),
            nextStoryBtn: document.getElementById('next-story-btn'),
            returnBtn: document.getElementById('return-btn'),
            viewerContainer: document.getElementById('viewer-container'),
            errorContainer: document.getElementById('error-container'),
            memoryViewTitle: document.getElementById('memory-view-title'),
            viewScriptBtn: document.getElementById('view-script-btn'),
            groupScriptBtn: document.getElementById('group-script-btn'),
            scriptModalOverlay: document.getElementById('script-modal-overlay'),
            closeModalBtn: document.getElementById('close-modal-btn'),
            scriptModalTitle: document.getElementById('script-modal-title'),
            copyScriptBtn: document.getElementById('copy-script-btn'),
            fullScriptContent: document.getElementById('full-script-content'),
            infoScreen: document.getElementById('info-screen'),
            infoScreenText: document.getElementById('info-screen-text'),
            summaryModalOverlay: document.getElementById('summary-modal-overlay'),
            closeSummaryModalBtn: document.getElementById('close-summary-modal-btn'),
            summaryModalContent: document.getElementById('summary-modal-content'),
            audioPlayerContainer: document.getElementById('audio-player-container'),
            playPauseBtn: document.getElementById('play-pause-btn'),
            bgmBtn: document.getElementById('bgm-btn'),
            bgmNameSpan: document.getElementById('bgm-name'),
            progressIndicator: document.getElementById('progress-indicator'),
            paintingLayer: document.getElementById('painting-layer'),
            autoPlayBtn: document.getElementById('auto-play-btn'),
            settingsBtn: document.getElementById('settings-btn'),
            hideUiBtn: document.getElementById('hide-ui-btn'),
            fullscreenBtn: document.getElementById('fullscreen-btn'),
            readMark: document.getElementById('read-mark'),
            upNext: document.getElementById('up-next'),
            upNextTitle: document.getElementById('up-next-title'),
            upNextRead: document.getElementById('up-next-read'),
            upNextCount: document.getElementById('up-next-count'),
            upNextCancel: document.getElementById('up-next-cancel'),
            branchEnd: document.getElementById('branch-end'),
            branchBackBtn: document.getElementById('branch-back-btn'),
            lineStatus: document.getElementById('line-status'),
            readerSettings: document.getElementById('reader-settings'),
            storyBackground: null,
        },

        autoPlay: false,
        _autoPlayTimer: null,
        _upNextTimer: null,
        _upNextCancelled: false,
        UP_NEXT_COUNTDOWN_MS: 8000,
        failedPortraitUrls: new Set(),

        paintingsBySide: new Map(),
        stageNeed: null,     // stage px the painting layer fits across the viewer (story.painting.js fitStage)
        stageObserver: null,
        PAINTING_FADE_OUT_MS: 150, // game fadeOutPaintingTime default (dialoguestep.lua:71)

        // The caps keep runaway 'number: 999' entries from pinning the screen forever.
        SHAKE_DEFAULT_X_PX: 8,
        SHAKE_MAX_TOTAL_MS: 8000,
        FLASH_MAX_TOTAL_MS: 8000,
        // Hard cap on how long a flashout cover may defer the next line's
        // render (covers in data are ~1s; a bad dur must not lock input).
        FLASH_COVER_MAX_MS: 3000,
        _flashTransition: null,

        init(config) {
            this.config = config;
            this.audio.loop = true;
            this.typewriter = createTypewriter();
            this.applyReaderSettings(loadSettings());
            this.readLog = createReadLogStore({ onRemoteChange: () => this.refreshReadMarks() });
            loadPageData(async () => { await this.loadData(); return true; }, this.elements.eventGrid, { contextLabel: 'Story viewer' })
                .then((loaded) => {
                    // Only a page without a grid gets here after a failure: a grid shows the retry button.
                    if (!loaded) { this.showError('스토리 데이터를 불러오지 못했습니다. 새로고침해 주세요.'); return; }
                    this.populateEventGrid();
                    this.handleUrlParameters();
                    this.setupEventListeners();
                    this.settingsPanel = setupReaderSettings(this);
                    this.fullscreen = setupFullscreen(this);
                    this.setupBrowserBackButton();
                    this.updateAutoPlayButton();
                })
                .catch(error => {
                    console.error('Initialization failed:', error);
                    this.showError('페이지를 준비하지 못했습니다. 새로고침해 주세요.');
                });
        },

        async loadData() {
            const fetchPromises = this.config.dataPaths.map(path => fetchJSONWithCache(path));
            const jsonDataArray = await Promise.all(fetchPromises);

            this.config.processLoadedData(this, jsonDataArray);
        },

        /**
         * A failed load resolves null and the next activation retries; without the manifest, dialogue plays
         * without paintings.
         */
        async ensureExpressionManifest() {
            this.expressionManifest = await loadExpressionManifest();
            return this.expressionManifest;
        },

        setupEventListeners() {
            const el = this.elements;

            if (el.searchBar) {
                const debouncedSearch = debounce((value) => this.populateEventGrid(value), 300);
                el.searchBar.addEventListener('input', (e) => debouncedSearch(e.target.value));
            }
            el.backToEventBtn?.addEventListener('click', (e) => {
                e.preventDefault();
                this.switchView(el.eventSelectionView);
                this.updateUrl(null, null, true);
            });
            el.backToMemoryBtn?.addEventListener('click', (e) => {
                e.preventDefault();
                this.returnToMemorySelection();
            });

            el.storyViewerView?.addEventListener('click', (e) => {
                if (this.uiHidden) { this.setUiHidden(false); return; }
                if (this.settingsPanel?.isOpen()) { this.settingsPanel.close(); return; }
                if (e.target.closest('button, a, input, .options-box, .reader-settings, .up-next, .story-chrome')) return;
                const rect = el.viewerContainer.getBoundingClientRect();
                const choosing = el.optionsBox.children.length > 0; // a stray tap must not leave the choice
                if (!choosing && e.clientX - rect.left < rect.width / 3) { this.goBackStory(); return; }
                this.nextOrFinish();
            });
            el.hideUiBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.setUiHidden(true); });
            el.prevLineBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.goBackStory(); });
            el.nextLineBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.nextOrFinish(); });
            el.nextStoryBtn?.addEventListener('click', (e) => { e.stopPropagation(); if (this.nextMemory) this.startStory(this.nextMemory); });
            el.returnBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.returnToMemorySelection(); });
            el.autoPlayBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.toggleAutoPlay(); });
            el.branchBackBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.jumpToLastChoice(); });
            el.upNextCancel?.addEventListener('click', (e) => { e.stopPropagation(); this._upNextCancelled = true; this.cancelUpNextCountdown(); });
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) this.cancelAutoAdvance(); else this.scheduleAutoAdvance();
            });

            el.viewScriptBtn?.addEventListener('click', () => this.showFullScript());
            el.groupScriptBtn?.addEventListener('click', () => this.showGroupScript());
            el.copyScriptBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.copyTranscript(); });
            el.closeModalBtn?.addEventListener('click', () => this.hideFullScript());
            el.scriptModalOverlay?.addEventListener('click', (e) => { if (e.target === el.scriptModalOverlay) this.hideFullScript(); });
            el.closeSummaryModalBtn?.addEventListener('click', () => this.hideSummaryModal());
            el.summaryModalOverlay?.addEventListener('click', (e) => { if (e.target === el.summaryModalOverlay) this.hideSummaryModal(); });

            el.playPauseBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.audio.paused ? this.audio.play().catch(console.warn) : this.audio.pause(); });
            el.bgmBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.setBgmPopOpen(!this.isBgmPopOpen()); });
            document.addEventListener('click', (e) => {
                if (!this.isBgmPopOpen() || e.target.closest('.bgm-ctl')) return;
                this.setBgmPopOpen(false);
                if (el.storyViewerView?.contains(e.target) && !e.target.closest('button, a, input')) e.stopPropagation();
            }, true);

            this.cleanupAudioListeners();

            this.setupKeyboardNavigation();
        },

        isStoryViewActive() {
            const v = this.elements.storyViewerView;
            if (!v) return false;
            if (v.classList.contains('hidden')) return false;
            return v.getClientRects().length > 0; // offsetParent is null while the player is position: fixed
        },

        setupKeyboardNavigation() {
            if (this._keydownHandler) {
                document.removeEventListener('keydown', this._keydownHandler);
            }
            this._keydownHandler = (e) => {
                const t = e.target;
                if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
                if (e.ctrlKey || e.metaKey || e.altKey) return;
                // A control reached by keyboard (chips, card buttons, the settings
                // panel) handles its own Space/Enter; a mouse-focused one does not,
                // so Space still advances after clicking a chip.
                const onControl = t?.closest?.('button, a, [role="button"], [role="checkbox"], [role="tab"], .reader-settings');
                if (onControl && t.matches?.(':focus-visible') && ['Space', 'Enter', 'NumpadEnter'].includes(e.code)) return;

                // A page without the modal element counts as closed: `!el?.classList.contains('hidden')`
                // would read a missing modal as open and swallow every story key.
                const scriptOpen = this.elements.scriptModalOverlay
                    ? !this.elements.scriptModalOverlay.classList.contains('hidden') : false;
                const summaryOpen = this.elements.summaryModalOverlay
                    ? !this.elements.summaryModalOverlay.classList.contains('hidden') : false;
                if (scriptOpen || summaryOpen) {
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        if (scriptOpen) this.hideFullScript();
                        if (summaryOpen) this.hideSummaryModal();
                    }
                    return;
                }

                if (!this.isStoryViewActive()) return;

                const hasOptions = this.elements.optionsBox?.children.length > 0;

                if (this.settingsPanel?.isOpen() && e.key === 'Escape') { e.preventDefault(); this.settingsPanel.close(); return; }
                if (this.isBgmPopOpen() && e.key === 'Escape') { e.preventDefault(); this.setBgmPopOpen(false); this.elements.bgmBtn?.focus(); return; }
                if (this.uiHidden && (e.key === 'Escape' || e.code === 'KeyH')) { e.preventDefault(); this.setUiHidden(false); return; }
                if (this.fullscreen?.isOn() && e.key === 'Escape') { e.preventDefault(); this.fullscreen.exit(); return; }
                // e.code names the physical key, so the letters work with the Korean IME on.
                switch (e.code) {
                    case 'Space': case 'ArrowRight': case 'Enter': case 'NumpadEnter':
                        if (hasOptions) return;
                        e.preventDefault(); this.nextOrFinish(); break;
                    case 'ArrowLeft':
                        e.preventDefault(); this.goBackStory(); break;
                    case 'Escape':
                        e.preventDefault(); this.returnToMemorySelection(); break;
                    case 'KeyA':
                        e.preventDefault(); this.toggleAutoPlay(); break;
                    case 'KeyS': case 'KeyL':
                        e.preventDefault(); this.showFullScript(); break;
                    case 'KeyH':
                        e.preventDefault(); this.setUiHidden(true); break;
                    case 'KeyF':
                        e.preventDefault(); this.fullscreen?.toggle(); break;
                }
            };
            document.addEventListener('keydown', this._keydownHandler);
        },

        updateAutoPlayButton() {
            this.elements.autoPlayBtn?.setAttribute('aria-pressed', String(this.autoPlay));
        },

        toggleAutoPlay() {
            this.autoPlay = !this.autoPlay;
            this.updateAutoPlayButton();
            this.cancelAutoAdvance();
            if (this.autoPlay) this.scheduleAutoAdvance();
        },

        /**
         * The one owner of both auto-play clocks (the line wait and the up-next countdown). Everything that
         * blocks it (typing, a choice, settings, the LOG, a hidden tab) must re-call it when it clears.
         */
        scheduleAutoAdvance() {
            this.cancelAutoAdvance();
            if (!this.autoPlay || !this.isStoryViewActive() || document.hidden) return;
            if (this.settingsPanel?.isOpen() || this.typewriter?.isTyping()) return;
            if (this.elements.scriptModalOverlay && !this.elements.scriptModalOverlay.classList.contains('hidden')) return;
            if (this.elements.optionsBox?.children.length > 0) return;
            if (!this.hasReachableNextDisplayable()) {
                const cardShown = this.elements.upNext && !this.elements.upNext.classList.contains('hidden');
                if (cardShown && !this._upNextCancelled) this.startUpNextCountdown();
                return;
            }
            const delay = AUTO_DELAY_MS[this.settings?.autoSpeed] || 4000;
            this.elements.dialogueBox.classList.remove('is-counting');
            void this.elements.dialogueBox.offsetWidth;   // restart the hairline animation
            this.elements.dialogueBox.classList.add('is-counting');
            this._autoPlayTimer = setTimeout(() => {
                this._autoPlayTimer = null;
                if (!this.autoPlay || !this.isStoryViewActive()) return;
                if (this.elements.optionsBox?.children.length > 0) return;
                this.advanceStory();
            }, delay);
        },

        cancelAutoAdvance() {
            if (this._autoPlayTimer != null) { clearTimeout(this._autoPlayTimer); this._autoPlayTimer = null; }
            this.elements.dialogueBox?.classList.remove('is-counting');
            this.cancelUpNextCountdown();
        },

        startUpNextCountdown() {
            this.cancelUpNextCountdown();
            const el = this.elements;
            if (!this.autoPlay || !this.nextMemory || !el.upNext) return;
            el.upNext.classList.add('is-counting');
            el.upNextCount.textContent = `${this.UP_NEXT_COUNTDOWN_MS / 1000}초 후 자동 재생`;
            showElement(el.upNextCount);
            showElement(el.upNextCancel);
            const next = this.nextMemory;
            this._upNextTimer = setTimeout(() => {
                this._upNextTimer = null;
                if (this.isStoryViewActive() && this.nextMemory === next) this.startStory(next);
            }, this.UP_NEXT_COUNTDOWN_MS);
        },

        cancelUpNextCountdown() {
            if (this._upNextTimer != null) { clearTimeout(this._upNextTimer); this._upNextTimer = null; }
            const el = this.elements;
            el.upNext?.classList.remove('is-counting');
            if (el.upNextCount) hideElement(el.upNextCount);
            if (el.upNextCancel) hideElement(el.upNextCancel);
        },

        setupBrowserBackButton() {
            window.addEventListener('popstate', () => {
                for (const overlay of [this.elements.scriptModalOverlay, this.elements.summaryModalOverlay]) this.closeOverlay(overlay);
                this.hideUpNext();
                if (getUrlParam('eventid')) this.handleUrlParameters();
                else this.switchView(this.elements.eventSelectionView);
            });
        },

        cleanupAudioListeners() {
            if (this.audioPlayHandler) {
                this.audio.removeEventListener('play', this.audioPlayHandler);
            }
            if (this.audioPauseHandler) {
                this.audio.removeEventListener('pause', this.audioPauseHandler);
            }

            this.audioPlayHandler = () => this.updateAudioPlayerUI();
            this.audioPauseHandler = () => this.updateAudioPlayerUI();

            this.audio.addEventListener('play', this.audioPlayHandler);
            this.audio.addEventListener('pause', this.audioPauseHandler);
        },

        updateUrl(eventId, storyId, clear = false) {
            if (clear) {
                history.pushState({}, '', window.location.pathname);
                return;
            }
            setUrlParams({
                eventid: eventId || null,
                story: storyId || null
            }, { replace: false });
        },

        async handleUrlParameters() {
            const eventId = getUrlParam('eventid');
            const storyId = getUrlParam('story');

            if (eventId && this.storylineData[eventId]) {
                if (!await this.selectEvent(eventId, false)) return;
                if (storyId) {
                    const eventData = this.storylineData[eventId];
                    const memoryData = this.config.findMemory(eventData, storyId);
                    if (memoryData) {
                        this.startStory(memoryData, false);
                    } else {
                        this.showError('이 이벤트에서 해당 이야기를 찾을 수 없습니다.');
                    }
                }
            } else if (eventId) {
                this.showError('해당 이벤트를 찾을 수 없습니다.');
            }
        },

        switchView(viewToShow, scrollToTop = true) {
            const list = this.elements.eventSelectionView;
            if (list && viewToShow !== list && !list.classList.contains('hidden')) this.listScrollY = window.scrollY;
            [this.elements.eventSelectionView, this.elements.memorySelectionView, this.elements.storyViewerView].forEach(view => {
                if (view) toggleElement(view, view === viewToShow);
            });

            if (viewToShow === list) window.scrollTo(0, this.listScrollY || 0);
            else if (scrollToTop) window.scrollTo(0, 0);

            if (viewToShow !== this.elements.storyViewerView) this.leaveStory();
        },

        /** What must stop when the player closes. The child pages close it without switchView. */
        leaveStory() {
            this._loadToken += 1; // a story that is still loading must not open on the list
            clearTimeout(this._bgmDelayTimer); // nor a delayed track start there
            this.audio.pause();
            hideElement(this.elements.audioPlayerContainer);
            this.cancelAutoAdvance();
            this.stopSfx();
            this.fullscreen?.exit();
        },

        async loadChapterData(eventId) {
            if (this.storylineData[eventId]?.memory_id) {
                return this.storylineData[eventId];
            }

            if (!this.config.chapterDataPath) {
                return this.storylineData[eventId];
            }

            const chapterUrl = this.config.chapterDataPath.replace('{id}', eventId);
            const fullChapter = await fetchJSONWithCache(chapterUrl);

            this.storylineData[eventId] = { ...this.storylineData[eventId], ...fullChapter };
            return this.storylineData[eventId];
        },

        populateEventGrid(searchTerm = '') {
            if (this.config.renderEventGrid) {
                this.config.renderEventGrid(this, searchTerm);
                return;
            }

            this.elements.eventGrid.textContent = '';
            const extraFilter = this.config.filterEvent || (() => true);
            const filteredEvents = Object.entries(this.storylineData)
                .filter(([key, event]) => event.name.toLowerCase().includes((searchTerm || '').toLowerCase())
                    && extraFilter(event));

            if (filteredEvents.length === 0) renderStatus(this.elements.eventGrid, '조건에 맞는 이야기가 없습니다.', 'empty');

            filteredEvents.forEach(([key, event]) => {
                const eventId = event.id || key;
                const specialLink = this.config.getEventLink ? this.config.getEventLink(event) : null;
                const subtitle = specialLink
                    ? '대형작전 스토리 뷰어에서 확인하세요'
                    : (event.description || `Chapter: ${event.name.replace(/[^0-9]/g, '')}`);

                const card = this.createCard(
                    event.name,
                    subtitle,
                    event.icon,
                    this.config.getEventIconPath(event),
                    () => {
                        if (specialLink) {
                            window.location.href = specialLink;
                            return;
                        }
                        this.selectEvent(eventId);
                    }
                );

                if (specialLink) {
                    card.classList.add('world-story-link');
                }
                this.decorateReadCount(card, eventId, Number(event.memoryCount) || this.config.getEventMemories(event)?.length || 0);
                this.elements.eventGrid.appendChild(card);
            });
        },

        createCard(title, subtitle, icon, pathPrefix, onClick, id = null) {
            const card = document.createElement('div');
            card.className = 'grid-card';
            if (id) card.dataset.id = id;

            const thumbnail = document.createElement('div');
            thumbnail.className = 'card-thumbnail';
            if (icon) {
                const imageUrl = icon.startsWith('http') || icon.startsWith('data:image') || icon.includes('assets/')
                    ? icon
                    : `${pathPrefix}${icon}.webp`;
                thumbnail.style.backgroundImage = `url("${imageUrl}")`;
            } else {
                thumbnail.classList.add('is-placeholder');
            }

            const content = document.createElement('div');
            content.className = 'card-content';
            const titleEl = document.createElement('h3');
            titleEl.className = 'card-title';
            const open = document.createElement('button');
            open.type = 'button';
            open.className = 'card-open';
            open.textContent = title || '';
            titleEl.appendChild(open);
            const subtitleEl = document.createElement('p');
            subtitleEl.className = 'card-subtitle';
            subtitleEl.textContent = subtitle || '';
            content.append(titleEl, subtitleEl);
            card.append(thumbnail, content);

            card.addEventListener('click', onClick);
            return card;
        },

        /** False when the chapter failed to load, or another card was picked while it loaded. */
        async selectEvent(eventId, updateUrl = true) {
            this.currentEventId = eventId;
            this.cachedTranscript = null;

            let eventData;
            try {
                eventData = await this.loadChapterData(eventId);
            } catch (error) {
                console.error('Chapter load failed:', error);
                if (this.currentEventId === eventId) this.showError('이야기를 불러오지 못했습니다. 다시 눌러 주세요.');
                return false;
            }
            if (this.currentEventId !== eventId) return false;
            this.elements.memoryViewTitle.textContent = eventData.name;
            this.elements.memoryGrid.textContent = '';

            if (this.config.populateMemoryGridExtras) {
                this.config.populateMemoryGridExtras(this, this.elements.memoryGrid, eventId);
            }

            const memories = this.config.getEventMemories(eventData);
            if (memories && Array.isArray(memories)) {
                memories.forEach(memory => {
                    const card = this.createCard(
                        memory.title || memory.name,
                        memory.condition,
                        memory.icon && memory.icon.toLowerCase(),
                        `${this.BASE_URL}memoryicon/`,
                        () => this.startStory(memory),
                        memory.id
                    );
                    this.decorateReadCheckbox(card, eventId, memory.id);
                    this.elements.memoryGrid.appendChild(card);
                });
            }

            // Deeplink / index-only events carry no script, so they get no group transcript button.
            if (this.elements.groupScriptBtn) {
                const hasScripts = Array.isArray(memories) && memories.some(m => {
                    return !!this.getStory(m)?.scripts?.length;
                });
                toggleElement(this.elements.groupScriptBtn, hasScripts);
            }

            if (updateUrl) {
                this.updateUrl(this.currentEventId);
            }

            this.switchView(this.elements.memorySelectionView);
            return true;
        },

        returnToMemorySelection() {
            this.hideUpNext();
            this.cancelAutoAdvance();
            this.updateUrl(this.currentEventId);
            this.switchView(this.elements.memorySelectionView, false);

            const previouslyHighlighted = this.elements.memoryGrid.querySelector('.highlighted-card');
            if (previouslyHighlighted) previouslyHighlighted.classList.remove('highlighted-card');

            if (this.nextMemory && this.nextMemory.id) {
                const nextCard = this.elements.memoryGrid.querySelector(`.grid-card[data-id='${this.nextMemory.id}']`);
                if (nextCard) {
                    nextCard.classList.add('highlighted-card');
                    nextCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            }
        },

        findLine(step, flag) {
            const lines = this.currentStoryScript;
            for (let i = this.scriptIndex + step; i >= 0 && i < lines.length; i += step) {
                if (this.isLineDisplayable(lines[i]) && (lines[i].optionFlag ?? flag) === flag) return i;
            }
            return -1;
        },

        /**
         * A few game scripts close a brace early, so one step's fields land beside the steps and the data
         * comes out as {1: …, 2: …, flashin: …}; the game walks the numbered ones only.
         */
        getStory(memory) {
            const story = this.config.getMemoryStory(memory);
            if (!story?.scripts || Array.isArray(story.scripts)) return story;
            return { ...story, scripts: Object.entries(story.scripts).filter(([key]) => /^\d+$/.test(key)).map(([, line]) => line) };
        },

        async startStory(memory, updateUrl = true) {
            const story = this.getStory(memory);
            if (!story?.scripts) {
                this.showError('이 스토리는 볼 수 없습니다.');
                return;
            }

            const event = this.storylineData[this.currentEventId];
            const memories = this.config.getEventMemories(event);
            const index = memories.findIndex(mem => mem.id == memory.id);
            const eventName = event?.name || 'Event';

            if (updateUrl) this.updateUrl(this.currentEventId, memory.id);

            const imagesToPreload = new Set();
            if (memory.mask) imagesToPreload.add(`${this.BASE_URL}${memory.mask}.webp`);
            const firstBgLine = story.scripts.find(line => line.bgName);
            if (firstBgLine) imagesToPreload.add(`${this.BASE_URL}bg/${firstBgLine.bgName.trim().toLowerCase()}.webp`);
            imagesToPreload.forEach(src => { new Image().src = src; });

            const started = await this.beginScript({
                scripts: story.scripts,
                memoryId: memory.id,
                title: `${eventName} - ${memory.title || memory.name || 'Chapter'}`,
                mask: memory.mask,
                nextMemory: (index >= 0 && index < memories.length - 1) ? memories[index + 1] : null,
            });
            if (!started) return;
            this.switchView(this.elements.storyViewerView);
            // Line 0 rendered while the grid was still showing, so auto-play saw an
            // inactive view; arm it now (a no-op while the line is typing).
            this.scheduleAutoAdvance();
        },

        /** False when the reader left, or picked another story, while this one loaded. */
        async beginScript({ scripts, memoryId, eventId, title, mask, nextMemory }) {
            const token = ++this._loadToken;
            const [, frames] = await Promise.all([this.ensureExpressionManifest(), ensurePaintingFrames()]);
            if (token !== this._loadToken) return false;
            this.paintingFrames = frames;
            this.setUiHidden(false);
            if (this.settingsPanel?.isOpen()) this.settingsPanel.close();
            this.cancelFlashTransition();
            this.cancelAutoAdvance();
            this.currentStoryScript = scripts;
            if (eventId != null) this.currentEventId = eventId;
            this.currentMemoryId = memoryId;
            this.scriptIndex = 0;
            this.renderBandPortrait(null); // clear the <img> too, not just its cache key
            this.currentBgm = null;
            this.activeOptionFlag = null;
            this.lastOptionIndex = -1;
            this.currentStoryDefaultBgUrl = mask ? `${this.BASE_URL}${mask}.webp` : null;
            this.backgroundIndex = -1;
            this.cachedTranscript = null;
            this.nextMemory = nextMemory || null;
            this.clearPaintings();
            this.elements.storyTitle.textContent = title;
            this.renderScriptLine();
            this.refreshReadMarks(this.elements.storyViewerView);
            return true;
        },

        isLineDisplayable(line) {
            if (!line) return false;
            // A step with no text but a scene transition (chapter 9 memory 797 line 14) is part of the game's
            // step sequence and must stay reachable, or the reader is stranded one step early.
            return !!(
                line.say ||
                (line.sequence && line.sequence[0] && line.sequence[0][0]) ||
                (line.signDate && line.signDate[0]) ||
                (line.options && line.options.length > 0) ||
                line.flashin || line.flashout || line.flash
            );
        },

        advanceStory() {
            // A flashout cover is playing, so the step change is already in flight. The game takes no input
            // during it either.
            if (this._flashTransition) return;
            if (this.scriptIndex >= this.currentStoryScript.length - 1) return;

            const next = this.findLine(1, this.currentStoryScript[this.scriptIndex]?.optionFlag);
            if (next !== -1) {
                this.scriptIndex = next;
                this._playFlashOnNextRender = true;
                this.renderAfterFlashCover();
            }
            // At the end of the reachable path the line already shows its end
            // state (E2 card / branch panel) — re-rendering would retype it.
        },

        /**
         * The flashout plays BEFORE the render: the game covers the OLD scene and swaps the content behind it
         * (storyplayer.lua Play :323-360).
         */
        renderAfterFlashCover() {
            const line = this.currentStoryScript[this.scriptIndex];
            const coverMs = line ? this.playFlashoutCover(line) : 0;
            if (coverMs > 0) {
                const timer = setTimeout(() => {
                    this._flashTransition = null;
                    this.renderScriptLine();
                }, Math.min(coverMs, this.FLASH_COVER_MAX_MS));
                this._flashTransition = { timer };
            } else {
                this.renderScriptLine();
            }
        },

        /**
         * The interrupted advance never rendered, so its effect flag must not leak onto the render that
         * interrupted it.
         */
        cancelFlashTransition() {
            if (this._flashTransition) {
                clearTimeout(this._flashTransition.timer);
                this._flashTransition = null;
                this._playFlashOnNextRender = false;
            }
        },

        goBackStory() {
            if (this.scriptIndex <= 0) return;

            const prev = this.findLine(-1, this.activeOptionFlag ?? this.currentStoryScript[this.scriptIndex]?.optionFlag);
            if (prev !== -1) {
                if (this.activeOptionFlag !== null && prev <= this.lastOptionIndex) {
                    this.activeOptionFlag = null;
                    this.scriptIndex = this.lastOptionIndex;
                } else {
                    this.scriptIndex = prev;
                }
                this.renderScriptLine();
            }
        },

        renderScriptLine() {
            // No-op when the cover's own completion calls us: it nulls the handle first.
            this.cancelFlashTransition();
            this.hideUpNext();
            this.typewriter?.cancel();
            if (this.scriptIndex >= this.currentStoryScript.length) return;
            const line = this.currentStoryScript[this.scriptIndex];
            const el = this.elements;

            el.optionsBox.textContent = '';
            hideElement(el.dialogueBox);
            hideElement(el.infoScreen);
            el.infoScreenText.textContent = '';

            this.updateBackground();
            this.updateOldPhoto(line);
            // Effects and curtains play on natural forward advance only; back, jumps and resumes clear them
            // instead of replaying them.
            // `line.effects[]` is ignored: its GameObject overlays are not available as web resources.
            if (this._playFlashOnNextRender) {
                this.handleLineShake(line);
                this.handleLineDialogShake(line);
                this.handleLinePaintingShake(line);
                this.handleLineFlashN(line);
                this.handleLineSoundEffect(line);
            } else {
                this.clearLineEffects();
            }
            this.updateBgm();
            if (this._playFlashOnNextRender) {
                this._playFlashOnNextRender = false;
                this.handleLineFlash(line);
            } else {
                this._playFlashOnNextRender = false;
                this.clearFlashOverlay();
            }

            this.updatePaintings();

            const hasSequenceContent = this.renderSequenceContent(line);

            if (hasSequenceContent) {
                // Sequence overlay is rendered by renderSequenceContent
            } else if (line.say) {
                showElement(el.dialogueBox);

                if (this.config.viewerType === 'main') {
                    this.renderColoredDialogue(el.dialogueText, line.say);
                } else {
                    el.dialogueText.textContent = line.say.replace(/<.*?>/g, '');
                }

                const actorInfo = this.getActorInfo(line);

                let displayedName = actorInfo.name;
                if (this.config.viewerType === 'world' && actorInfo.name === 'Narrator') {
                    displayedName = '';
                }

                // Refresh on every line: actorName / factiontag can change while the speaker id stays the
                // same.
                this.renderActorName(displayedName, line);

                this.renderBandPortrait(resolveStoryPortrait(line, this.BASE_URL), actorInfo.name);

                el.actorName.style.color = line.nameColor ? correctKrNameColor(line.nameColor) : '';
            }

            const hasOptions = line.options && line.options.length > 0;
            const isAtFileEnd = this.scriptIndex >= this.currentStoryScript.length - 1;
            el.prevLineBtn.disabled = (this.scriptIndex <= 0);

            const nextDisplayableExists = this.hasReachableNextDisplayable();
            const isAtPathEnd = !nextDisplayableExists;

            toggleElement(el.nextLineBtn, !(hasOptions || !nextDisplayableExists));

            const isBranchDeadEnd = isAtPathEnd && !isAtFileEnd && !hasOptions;
            toggleElement(el.branchEnd, isBranchDeadEnd);
            this.showUpNext((isAtFileEnd || isAtPathEnd) && !hasOptions);
            el.dialogueBox.classList.toggle('can-continue', !(isAtPathEnd || hasOptions));

            this.updateProgressIndicator();

            if (hasOptions) {
                line.options.forEach(opt => {
                    const button = document.createElement('button');
                    button.className = 'btn option-button';
                    button.type = 'button';
                    button.textContent = opt.content.replace(/<.*?>/g, '');
                    button.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this.handleOptionSelect(opt.flag);
                    });
                    el.optionsBox.appendChild(button);
                });
            }

            if (line.say && !hasSequenceContent) this.revealLine();
            else this.scheduleAutoAdvance();
        },

        revealLine() {
            const el = this.elements;
            const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
            const s = this.settings || { reveal: 'instant', cps: 40 };
            if (s.reveal === 'type' && !reduced) {
                el.dialogueText.setAttribute('aria-busy', 'true');
                el.storyViewerView.dataset.typing = '1';
                this.typewriter.start(el.dialogueText, s.cps, () => this.onLineShown());
            } else {
                this.onLineShown();
            }
        },

        onLineShown() {
            const el = this.elements;
            el.dialogueText.setAttribute('aria-busy', 'false');
            el.storyViewerView.dataset.typing = '0';
            if (el.lineStatus) el.lineStatus.textContent = `${el.actorName.textContent} ${el.dialogueText.textContent}`.trim();
            this.scheduleAutoAdvance();
        },

        nextOrFinish() {
            if (this.typewriter?.isTyping()) { this.typewriter.finish(); return; }
            if (this.elements.optionsBox.children.length === 0) this.advanceStory();
        },

        setUiHidden(hidden) {
            this.uiHidden = hidden;
            this.elements.storyViewerView.dataset.ui = hidden ? 'hidden' : 'shown';
        },

        applyReaderSettings(s) {
            this.settings = s;
            const root = this.elements.storyViewerView;
            if (!root) return;
            for (const [name, value] of Object.entries(settingsToCssVars(s))) {
                if (value == null) root.style.removeProperty(name); else root.style.setProperty(name, value);
            }
            root.style.setProperty('--auto-ms', `${AUTO_DELAY_MS[s.autoSpeed]}ms`);
            ensureFontLoaded(s.font);
            this.audio.volume = s.volume / 100;
            this.audio.muted = s.volume === 0;
        },

        showUpNext(atEnd) {
            const el = this.elements;
            if (!atEnd || !el.upNext) return;
            el.upNextTitle.textContent = this.nextMemory
                ? (this.nextMemory.title || this.nextMemory.name || '')
                : '마지막 이야기입니다';
            toggleElement(el.nextStoryBtn, !!this.nextMemory);
            showElement(el.upNext);
            toggleElement(el.upNextRead, this.markCurrentStoryRead());
        },

        hideUpNext() {
            this._upNextCancelled = false;
            this.cancelUpNextCountdown();
            if (this.elements.upNext) hideElement(this.elements.upNext);
        },

        readScope() { return this.config.viewerType || 'story'; },

        markCurrentStoryRead() {
            const scope = this.readScope();
            if (!this.readLog || this.currentEventId == null || this.currentMemoryId == null) return false;
            if (this.readLog.isRead(scope, this.currentEventId, this.currentMemoryId)) return false;
            this.readLog.setRead(scope, this.currentEventId, this.currentMemoryId, true);
            this.refreshReadMarks();
            return true;
        },

        decorateReadCheckbox(card, eventId, memoryId) {
            const box = document.createElement('div');
            box.className = 'card-checkbox';
            box.dataset.readEvent = String(eventId);
            box.dataset.readMemory = String(memoryId);
            box.setAttribute('aria-label', '읽음 표시');
            makeKeyboardActivatable(box, (e) => {
                e.stopPropagation();
                this.readLog.toggleRead(this.readScope(), eventId, memoryId);
                this.refreshReadMarks();
            }, { role: 'checkbox' });
            card.appendChild(box);
            this.refreshReadMarks(card);
        },

        decorateReadCount(card, eventId, total) {
            if (!total) return;
            const badge = document.createElement('span');
            badge.className = 'read-count';
            badge.dataset.readEvent = String(eventId);
            badge.dataset.readTotal = String(total);
            card.appendChild(badge);
            this.refreshReadMarks(card);
        },

        refreshReadMarks(root = document) {
            if (!this.readLog) return;
            const scope = this.readScope();
            root.querySelectorAll('.card-checkbox[data-read-memory]').forEach((box) => {
                const read = this.readLog.isRead(scope, box.dataset.readEvent, box.dataset.readMemory);
                box.classList.toggle('completed', read);
                box.setAttribute('aria-checked', String(read));
                box.closest('.grid-card, [class*="-card"]')?.classList.toggle('completed-card', read);
            });
            root.querySelectorAll('.read-count[data-read-total]').forEach((badge) => {
                const n = this.readLog.countRead(scope, badge.dataset.readEvent);
                const total = Number(badge.dataset.readTotal);
                badge.textContent = n >= total ? '✓ 다 읽음' : `${n} / ${total}`;
                toggleElement(badge, n > 0);
                badge.classList.toggle('is-complete', n >= total);
            });
            if (this.elements.readMark && this.currentMemoryId != null) {
                toggleElement(this.elements.readMark, this.readLog.isRead(scope, this.currentEventId, this.currentMemoryId));
            }
        },

        jumpToLastChoice() {
            if (this.lastOptionIndex < 0) return;
            this.activeOptionFlag = null;
            this.scriptIndex = this.lastOptionIndex;
            this.renderScriptLine();
        },

        handleOptionSelect(chosenFlag) {
            this.lastOptionIndex = this.scriptIndex;
            // A few choices carry no flag: they open no branch, the story just goes on.
            this.activeOptionFlag = chosenFlag ?? null;

            const next = this.findLine(1, chosenFlag);
            if (next !== -1) {
                this.scriptIndex = next;
                this._playFlashOnNextRender = true;
                this.renderAfterFlashCover();
            } else {
                this.renderScriptLine();
            }
        },

        renderSequenceContent(line) {
            const sequences = this.extractSequenceLines(line);
            if (sequences.length === 0) return false;

            const el = this.elements;
            el.infoScreenText.textContent = '';

            sequences.forEach(sequenceLine => {
                const lineEl = document.createElement('span');
                lineEl.className = 'sequence-line';
                lineEl.textContent = sequenceLine.text;
                if (sequenceLine.scale !== 1) {
                    lineEl.style.setProperty('--sequence-scale', sequenceLine.scale);
                } else {
                    lineEl.style.removeProperty('--sequence-scale');
                }
                el.infoScreenText.appendChild(lineEl);
            });

            showElement(el.infoScreen);
            return true;
        },

        extractSequenceLines(line) { return extractSequenceLines(line); },

        /**
         * factiontag is the game's subText (dialoguestep.lua GetSubActorName). Its color is used raw because
         * the Lua applies no correction map to it; unset inherits the theme color, not the game's #FFFFFF,
         * which could sit on a light panel.
         */
        renderActorName(displayedName, line) {
            const el = this.elements.actorName;
            el.textContent = displayedName;
            if (line.factiontag) {
                const tag = document.createElement('span');
                tag.className = 'actor-faction-tag';
                tag.textContent = ` ${line.factiontag}`;
                if (line.factiontagColor) tag.style.color = line.factiontagColor;
                el.appendChild(tag);
            }
        },

        renderBandPortrait(portrait, alt) {
            const box = this.elements.actorPortrait;
            // A storyicon that 404'd stays hidden for the page: a speaker run shares
            // it, and re-arming the bust padding on every line would leave a gap.
            const url = portrait && !this.failedPortraitUrls.has(portrait.url) ? portrait.url : null;
            this.elements.dialogueBox.classList.toggle('has-portrait', !!url);
            this.elements.dialogueBox.classList.toggle('has-mini-portrait', !!url && portrait.mini);
            box.classList.toggle('is-mini', !!url && portrait.mini);
            box.classList.toggle('portrait-noise', !!url && portrait.noise);
            if (url === this.lastPortraitUrl) return;
            this.lastPortraitUrl = url;
            box.textContent = '';
            if (!url) { hideElement(box); return; }
            const img = document.createElement('img');
            img.alt = alt || '';
            img.decoding = 'async';
            img.addEventListener('error', () => {
                this.failedPortraitUrls.add(url);
                if (this.lastPortraitUrl !== url) return;
                hideElement(box);
                this.elements.dialogueBox.classList.remove('has-portrait', 'has-mini-portrait');
            }, { once: true });
            img.src = url;
            box.appendChild(img);
            showElement(box);
        },

        renderColoredDialogue(target, rawSay) {
            target.textContent = '';
            if (!rawSay || typeof rawSay !== 'string') return;

            const stripTags = (s) => s.replace(/<\/?[^>]+>/g, '');
            const colorRe = /<color=(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3})>([\s\S]*?)<\/color>/gi;

            let lastIdx = 0;
            let match;
            while ((match = colorRe.exec(rawSay)) !== null) {
                if (match.index > lastIdx) {
                    target.appendChild(document.createTextNode(
                        stripTags(rawSay.slice(lastIdx, match.index))
                    ));
                }
                const span = document.createElement('span');
                span.style.color = match[1];
                span.textContent = stripTags(match[2]);
                target.appendChild(span);
                lastIdx = match.index + match[0].length;
            }
            if (lastIdx < rawSay.length) {
                target.appendChild(document.createTextNode(
                    stripTags(rawSay.slice(lastIdx))
                ));
            }
        },

        getActorInfo(line) {
            const isKorean = (text) => /[\uAC00-\uD7AF]/.test(text || '');

            if (line.actor == null && !line.actorName) {
                return { id: 'no-actor', name: '' };
            }

            if (line.actor == null && line.actorName && isKorean(line.actorName)) {
                return { id: line.actorName, name: line.actorName };
            }

            let actorInfo = { id: null, name: '' };

            const char = this.shipgirlData[line.actor];
            if (char) actorInfo = { id: line.actor, name: char.name };

            if (line.actorName) {
                const actorNameId = parseInt(line.actorName, 10);
                if (!isNaN(actorNameId) && this.shipgirlData[actorNameId]) {
                    const overrideChar = this.shipgirlData[actorNameId];
                    actorInfo.id = actorNameId;
                    actorInfo.name = overrideChar.name;
                } else {
                    actorInfo.id = line.actorName;
                    actorInfo.name = line.actorName;
                }
            }

            if ((line.actor === 0 || line.portrait === 'zhihuiguan') && !line.actorName) {
                actorInfo = { id: 0, name: '지휘관' };
            } else if (this.config.viewerType === 'world' && line.say && !line.actor && !line.actorName) {
                actorInfo.name = (line.say.includes('·') || line.say.includes('————')) ? 'Narrator' : '지휘관';
            } else if (actorInfo.name === '') {
                actorInfo.name = 'Narrator';
            }

            // A numeric-only name is a raw ID with no translation.
            if (!isNaN(parseInt(actorInfo.name, 10))) {
                actorInfo.name = 'Narrator';
            }

            return actorInfo;
        },

        updateBackground() {
            if (!this.elements.storyBackground) {
                this.elements.storyBackground = this.elements.storyViewerView.querySelector('.story-background');
            }
            const backgroundElement = this.elements.storyBackground;

            if (this.backgroundIndex === this.scriptIndex) {
                return;
            }

            // Only THIS step's bgName / blackBg count: the game's Reset() turns the bg panels off on every
            // step and UpdateBg() turns them back on (storyplayer.lua:1085-1123). Do not scan back for the
            // last bgName: lines meant to revert to the memory's mask would keep a stale background.
            const line = this.currentStoryScript[this.scriptIndex];
            let backgroundImageUrl = null;
            let isBlackBackground = false;

            if (line) {
                if (line.blackBg === true) {
                    isBlackBackground = true;
                } else if (line.bgName) {
                    backgroundImageUrl = `url('${this.BASE_URL}bg/${line.bgName.trim().toLowerCase()}.webp')`;
                }
            }

            if (!isBlackBackground && !backgroundImageUrl && this.currentStoryDefaultBgUrl) {
                backgroundImageUrl = `url('${this.currentStoryDefaultBgUrl}')`;
            }

            this.backgroundIndex = this.scriptIndex;

            if (isBlackBackground) {
                backgroundElement.style.backgroundColor = 'black';
                backgroundElement.style.backgroundImage = 'none';
            } else {
                backgroundElement.style.backgroundColor = 'transparent';
                backgroundElement.style.backgroundImage = backgroundImageUrl || 'none';
            }
        },

        /**
         * oldPhoto (flashbacks, storyplayer.lua:1157-1169) is `true` for the default vintage tint or
         * [r,g,b,a] in 0..1.
         */
        updateOldPhoto(line) {
            const spec = line?.oldPhoto;
            let overlay = this.elements.oldPhotoOverlay;
            if (!overlay) {
                if (!spec) return;
                overlay = document.createElement('div');
                overlay.className = 'story-oldphoto-overlay';
                overlay.setAttribute('aria-hidden', 'true');
                // Inside the stage, so it tints the scene and never the band or chrome above it.
                const stage = this.elements.storyViewerView?.querySelector('.story-stage-canvas');
                (stage || this.elements.viewerContainer).appendChild(overlay);
                this.elements.oldPhotoOverlay = overlay;
            }
            if (spec) {
                if (Array.isArray(spec) && spec.length >= 3) {
                    const [r, g, b, a] = spec;
                    overlay.style.backgroundColor =
                        `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${a ?? 0.36})`;
                } else {
                    overlay.style.backgroundColor = '';
                }
                showElement(overlay);
            } else {
                hideElement(overlay);
            }
        },

        /**
         * Scans back for the last bgm/stopbgm, so back-navigation and jumps land on the right track.
         * `bgmDelay` (seconds) counts only when the switch is on the current line during forward advance, as
         * in the game (storyplayer.lua:1412).
         */
        updateBgm() {
            let resolved = null; // null = no change, false = stop, string = play
            let resolvedOnCurrentLine = false;
            for (let i = this.scriptIndex; i >= 0; i--) {
                const line = this.currentStoryScript[i];
                if (!line) continue;
                if (line.stopbgm) { resolved = false; resolvedOnCurrentLine = (i === this.scriptIndex); break; }
                if (line.bgm) {
                    // A few game scripts write `bgm = "stopbgm"` (jufengyuqingchunzhiquan3): no such bundle
                    // exists, and the in-game result is silence.
                    resolved = line.bgm === 'stopbgm' ? false : line.bgm;
                    resolvedOnCurrentLine = (i === this.scriptIndex);
                    break;
                }
            }
            if (resolved === null) return;

            const target = resolved === false ? null : resolved;
            const currentLine = this.currentStoryScript[this.scriptIndex];
            const bgmDelaySec = Number.isFinite(currentLine?.bgmDelay) ? currentLine.bgmDelay : 0;

            if (this._bgmDelayTimer) { clearTimeout(this._bgmDelayTimer); this._bgmDelayTimer = null; }

            const shouldDelay = resolvedOnCurrentLine
                && this._playFlashOnNextRender === true
                && bgmDelaySec > 0;

            if (shouldDelay) {
                this._bgmDelayTimer = setTimeout(() => {
                    this._bgmDelayTimer = null;
                    this.handleBgm(target);
                }, bgmDelaySec * 1000);
            } else {
                this.handleBgm(target);
            }
        },

        getExpressionData(actorId) { return getExpressionData(this, actorId); },
        updatePaintings() { return updatePaintings(this); },
        clearPaintings() { return clearPaintings(this); },

        hasReachableNextDisplayable() {
            const curr = this.currentStoryScript[this.scriptIndex];

            if (curr?.options?.length) {
                return true;
            }

            return this.findLine(1, curr?.optionFlag) !== -1;
        },

        clearLineEffects() { return clearLineEffects(this); },
        handleLineShake(line) { return handleLineShake(this, line); },
        handleLineDialogShake(line) { return handleLineDialogShake(this, line); },
        handleLinePaintingShake(line) { return handleLinePaintingShake(this, line); },
        handleLineFlashN(line) { return handleLineFlashN(this, line); },
        handleLineSoundEffect(line) { return handleLineSoundEffect(this, line); },
        clearFlashOverlay() { return clearFlashOverlay(this); },
        handleLineFlash(line) { return handleLineFlash(this, line); },
        playFlashoutCover(line) { return playFlashoutCover(this, line); },

        /** An SFX that never fires 'ended' is released by a timeout, so activeSfx cannot grow unbounded. */
        playSfx(audioId) {
            const epoch = this._sfxEpoch;
            resolveAudioCueUrl(audioId).then(url => {
                // FMOD `event:/...` cues and unextracted bundles resolve to null. Skip silently: a warn here
                // would spam every battle scene.
                if (url && epoch === this._sfxEpoch) this._playSfxUrl(url);
            });
        },

        /** On leaving the player: playing, delayed and still-resolving sounds. */
        stopSfx() {
            this._sfxEpoch += 1;
            this.clearLineEffects();
            for (const sfx of [...this.activeSfx]) sfx._cleanup();
        },

        _playSfxUrl(url) {
            const MAX_CONCURRENT_SFX = 3;
            const MAX_SFX_LIFETIME_MS = 15000;

            this.activeSfx = this.activeSfx.filter(sfx => !sfx.ended);

            if (this.activeSfx.length >= MAX_CONCURRENT_SFX) {
                const oldest = this.activeSfx.shift();
                if (oldest._cleanup) oldest._cleanup();
            }

            const sfx = new Audio(url);
            sfx.volume = this.audio.volume;

            let released = false;
            const cleanup = () => {
                if (released) return;
                released = true;
                try { sfx.pause(); } catch (_) { /* ignore */ }
                sfx.src = '';
                clearTimeout(timeoutId);
                this.activeSfx = this.activeSfx.filter(s => s !== sfx);
            };
            sfx._cleanup = cleanup;

            sfx.addEventListener('ended', cleanup, { once: true });
            sfx.addEventListener('error', cleanup, { once: true });
            const timeoutId = setTimeout(cleanup, MAX_SFX_LIFETIME_MS);

            this.activeSfx.push(sfx);
            sfx.play().catch(e => { console.warn("SFX playback failed.", e); cleanup(); });
        },

        handleBgm(bgmName) {
            toggleElement(this.elements.audioPlayerContainer, !!bgmName);
            if (!bgmName) this.setBgmPopOpen(false);

            if (bgmName && bgmName !== this.currentBgm) {
                const requested = bgmName;
                // Dedupe on the REQUESTED track, set before play() settles —
                // advancing lines that repeat the same BGM while it's still
                // loading must no-op, not restart the load each click.
                this.currentBgm = requested;
                // Pause before swapping src — a slow load of the new track must not
                // leave the previous one audible in the gap.
                this.audio.pause();
                resolveAudioCueUrl(requested).then(url => {
                    // A newer request (or a stop) may have claimed the dedupe key while the cue map loaded.
                    if (this.currentBgm !== requested) return;
                    if (!url) {
                        // Cue missing from audio_for_toy (a game-data typo, or a bundle newer than the last
                        // extraction): keep the dedupe key so repeats of the line don't spam.
                        console.warn(`BGM cue not in audio map: ${requested}`);
                        return;
                    }
                    this.audio.src = url;
                    this.audio.play()
                        .catch(e => {
                            // AbortError = a pending play() superseded by our own
                            // pause()/load() (track switch, BGM-stop line, view
                            // change) or the user's pause — intentional, not a failure.
                            if (e.name === 'AbortError') return;
                            // Clear the dedupe key, unless a newer request claimed it, so the next handleBgm
                            // call retries.
                            if (this.currentBgm === requested) this.currentBgm = null;
                            console.warn("Audio playback failed.", e);
                        });
                });
            } else if (!bgmName && this.currentBgm) {
                this.currentBgm = null;
                this.audio.pause();
            }

            if (this.elements.bgmNameSpan) this.elements.bgmNameSpan.textContent = bgmName || '';
            this.updateAudioPlayerUI();
        },

        setBgmPopOpen(open) {
            this.elements.audioPlayerContainer?.classList.toggle('open', open);
            this.elements.bgmBtn?.setAttribute('aria-expanded', String(open));
        },

        isBgmPopOpen() { return !!this.elements.audioPlayerContainer?.classList.contains('open'); },

        updateAudioPlayerUI() {
            const playing = !this.audio.paused;
            this.elements.playPauseBtn?.setAttribute('aria-pressed', String(playing));
            this.elements.audioPlayerContainer?.classList.toggle('playing', playing);
        },

        showError(message) {
            this.elements.errorContainer.textContent = message;
            showElement(this.elements.errorContainer);
            setTimeout(() => hideElement(this.elements.errorContainer), 5000);
        },

        updateProgressIndicator() {
            if (this.elements.progressIndicator) this.elements.progressIndicator.textContent = `${this.scriptIndex + 1} / ${this.currentStoryScript.length}`;
        },

        showFullScript() {
            if (!this.currentStoryScript || this.currentStoryScript.length === 0) return;
            this.cancelAutoAdvance();

            const key = `story:${this.currentEventId}:${this.currentMemoryId}`;
            if (this.cachedTranscript?.key !== key) {
                const sections = [{
                    title: null,
                    lines: collectTranscriptLines(this.currentStoryScript, (line) => this.getActorInfo(line).name),
                }];
                const title = this.elements.storyTitle?.textContent || '';
                this.cachedTranscript = {
                    key,
                    title,
                    frag: buildTranscriptFragment(sections),
                    text: transcriptToPlainText(title, sections),
                };
            }
            this.openTranscriptModal();
        },

        /**
         * An entry without story data (e.g. a pruned dungeon config) gets a muted marker instead of being
         * silently dropped.
         */
        showGroupScript() {
            const event = this.storylineData[this.currentEventId];
            const memories = this.config.getEventMemories(event);
            if (!Array.isArray(memories) || memories.length === 0) return;

            const key = `group:${this.currentEventId}`;
            if (this.cachedTranscript?.key !== key) {
                const sections = memories.map(memory => {
                    const scripts = this.getStory(memory)?.scripts;
                    return {
                        title: memory.title || memory.name || '',
                        lines: scripts
                            ? collectTranscriptLines(scripts, (line) => this.getActorInfo(line).name)
                            : null,
                    };
                });
                const title = `${event.name || ''} — 전체 대사`.trim();
                this.cachedTranscript = {
                    key,
                    title,
                    frag: buildTranscriptFragment(sections),
                    text: transcriptToPlainText(title, sections),
                };
            }
            this.openTranscriptModal();
        },

        openTranscriptModal() {
            const el = this.elements;
            if (el.scriptModalTitle) el.scriptModalTitle.textContent = this.cachedTranscript.title;
            this.resetCopyButton();
            el.fullScriptContent.textContent = '';
            el.fullScriptContent.appendChild(this.cachedTranscript.frag.cloneNode(true));
            el.fullScriptContent.scrollTop = 0;
            this.openOverlay(el.scriptModalOverlay);
        },
        hideFullScript() { this.closeOverlay(this.elements.scriptModalOverlay); this.scheduleAutoAdvance(); },

        /** The views behind go inert, so Tab stays in the dialog. */
        openOverlay(overlay) {
            this._overlayOpener = document.activeElement;
            showElement(overlay);
            this.setViewsInert(true);
            overlay.querySelector('.close-modal-btn')?.focus();
        },
        closeOverlay(overlay) {
            if (!overlay || overlay.classList.contains('hidden')) return;
            hideElement(overlay);
            this.setViewsInert(false);
            this._overlayOpener?.focus();
            this._overlayOpener = null;
        },
        setViewsInert(inert) {
            const { eventSelectionView, memorySelectionView, storyViewerView } = this.elements;
            for (const view of [eventSelectionView, memorySelectionView, storyViewerView]) if (view) view.inert = inert;
        },

        copyTranscript() {
            if (!this.cachedTranscript) return;
            navigator.clipboard.writeText(this.cachedTranscript.text)
                .then(() => this.flashCopyButton('복사됨!'))
                .catch(() => this.flashCopyButton('복사 실패'));
        },

        flashCopyButton(message) {
            const label = this.elements.copyScriptBtn?.querySelector('.copy-script-label');
            if (!label) return;
            if (this._copyLabelDefault == null) this._copyLabelDefault = label.textContent;
            if (this._copyResetTimer) clearTimeout(this._copyResetTimer);
            label.textContent = message;
            this._copyResetTimer = setTimeout(() => {
                this._copyResetTimer = null;
                label.textContent = this._copyLabelDefault;
            }, 1500);
        },

        resetCopyButton() {
            if (this._copyResetTimer) {
                clearTimeout(this._copyResetTimer);
                this._copyResetTimer = null;
            }
            const label = this.elements.copyScriptBtn?.querySelector('.copy-script-label');
            if (label && this._copyLabelDefault != null) label.textContent = this._copyLabelDefault;
        },

        showSummaryModal(eventId) {
            const data = this.storylineSummaryData[eventId];
            if (!data) return;

            const content = this.elements.summaryModalContent;
            content.textContent = '';

            const h2 = document.createElement('h2');
            h2.textContent = data.title || '';
            content.appendChild(h2);

            const p = document.createElement('p');
            p.textContent = data.summary || '';
            content.appendChild(p);

            if (Array.isArray(data.keychar) && data.keychar.length > 0) {
                const h3 = document.createElement('h3');
                h3.textContent = data.keychar[0];
                content.appendChild(h3);
                const ul = document.createElement('ul');
                for (let i = 1; i < data.keychar.length; i++) {
                    const li = document.createElement('li');
                    li.textContent = data.keychar[i];
                    ul.appendChild(li);
                }
                content.appendChild(ul);
            }

            this.openOverlay(this.elements.summaryModalOverlay);
        },
        hideSummaryModal() { this.closeOverlay(this.elements.summaryModalOverlay); },

    };
});
