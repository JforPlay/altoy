/**
 * child-story.js
 * Tabbed story viewer engine for Navi, TB, and Lora child story pages.
 * The page (src/components/ChildStory.astro) says which child it is in data-child;
 * what differs between the three is the CHILDREN table below.
 *
 * Handles: memories, endings, polaroids, photos, and config-driven custom
 * categories. Delegates actual script playback to the shared StoryViewer engine
 * (story-viewer.engine.js) by patching its loadData and returnToMemorySelection.
 */
import './story-viewer.engine.js'; // first: its DOMContentLoaded handler creates window.StoryViewer
import { fetchJSON, resolveUrl, getUrlParam, setUrlParams, hideElement, showElement, toggleElement, makeKeyboardActivatable, createMaterialIcon, renderStatus, DATA_FOR_TOY_BASE } from '../utils.js';

const DAILY = { id: 'daily', defaultTitlePrefix: '일상', badgePrefix: '일상' };
const numbered = (prefix, count) => Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);
const planPhotos = (prefix) => [...numbered(prefix, 12), `${prefix}15`]; // the game has no 13 or 14

/**
 * images / photos: folders in the image CDN; photoList: file names for the photo tab;
 * categories: the tabs read out of the story data, by the prefix of their story keys.
 */
const CHILDREN = {
    tb: {
        images: 'educatepolaroid',
        photos: 'educateavatar',
        photoList: [
            ...numbered('linghangyuan1_', 6), ...numbered('linghangyuan2_', 5),
            ...numbered('linghangyuan31_', 2), ...numbered('linghangyuan32_', 2), ...numbered('linghangyuan33_', 2)
        ],
        categories: [
            { id: 'affection', storyKeyPrefix: 'linghangyuanhaogandu', defaultTitlePrefix: '호감도', badgePrefix: '호감도' },
            { ...DAILY, storyKeyPrefix: 'linghangyuantanxin' }
        ]
    },
    navi: {
        images: 'neweducateicon',
        photos: 'neweducateicon',
        photoList: planPhotos('plan_square_'),
        categories: [
            { id: 'visits', storyKeyPrefix: 'lingyangzhelaifangjishi', defaultTitlePrefix: '현실방문', badgePrefix: '방문' },
            { ...DAILY, storyKeyPrefix: 'lingyangzhexinzhixuyu' }
        ]
    },
    lora: {
        images: 'neweducateicon',
        photos: 'neweducateicon',
        photoList: planPhotos('plan_explorer_square_'),
        categories: [
            { id: 'visits', storyKeyPrefix: 'tansuozhelaifangjishi', defaultTitlePrefix: '동료방문', badgePrefix: '방문' },
            { ...DAILY, storyKeyPrefix: 'tansuozhexinzhixuyu' }
        ]
    }
};

/** Create the viewer for one child: 'tb', 'navi' or 'lora'. Start it with viewer.init(). */
function createTabStoryViewer(type) {
    const child = CHILDREN[type];
    const own = (name) => `data/story-viewer/${type}_${name}.json`;
    const config = {
        type,
        dataPaths: {
            memories: own('memory'),
            endings: own('ending'),
            polaroids: own('polaroid'),
            stories: own('story_data'),
            shipgirls: 'data/story-viewer/shipgirl_data.json',
            iconMapping: 'data/story-viewer/tb_navi_memory.json'
        },
        imageUrls: {
            base: `${DATA_FOR_TOY_BASE}/${child.images}/`,
            icon: `${DATA_FOR_TOY_BASE}/memoryicon/`,
            photo: `${DATA_FOR_TOY_BASE}/${child.photos}/`
        },
        placeholderImage: resolveUrl(`assets/img/${type}_placeholder.webp`),
        categories: child.categories,
        photoList: child.photoList
    };

    const viewer = {
        // Configuration
        config: config,

        // Data storage
        memoriesData: {},
        endingsData: {},
        polaroidsData: {},
        customCategoriesData: {}, // For visits/affection/daily/etc
        storyData: {},
        shipgirlData: {},
        iconMappingData: {},
        storyIconMap: {},

        // Converted data for story engine
        convertedStorylineData: {},

        // Current state
        boundImageErrorHandler: null,

        // DOM elements
        elements: {
            // Tab navigation
            tabBtns: document.querySelectorAll('.tab-btn'),
            tabContents: document.querySelectorAll('.tab-content'),

            // Grids
            memoriesGrid: document.getElementById('memories-grid'),
            endingsGrid: document.getElementById('endings-grid'),
            polaroidsGrid: document.getElementById('polaroids-grid'),
            photosGrid: document.getElementById('photos-grid'),

            // Views
            tabNavView: document.getElementById('tab-navigation-view'),
            storyViewerView: document.getElementById('story-viewer-view'),

            // Buttons
            backToTabs: document.getElementById('back-to-tabs'),

            // Polaroid modal
            polaroidModal: document.getElementById('polaroid-modal'),
            closePolaroidModal: document.getElementById('close-polaroid-modal'),
            polaroidImgFront: document.getElementById('polaroid-img-front'),
            polaroidImgBack: document.getElementById('polaroid-img-back'),
            flipPolaroidBtn: document.getElementById('flip-polaroid-btn'),
            polaroidInfo: document.getElementById('polaroid-info'),

            // Error container
            errorContainer: document.getElementById('error-container'),
        },

        // ===== Initialization =====
        async init() {
            this.showLoadingState();

            try {
                // Add custom category grids to elements
                this.config.categories.forEach(cat => {
                    this.elements[`${cat.id}Grid`] = document.getElementById(`${cat.id}-grid`);
                    this.customCategoriesData[cat.id] = {};
                });

                await this.loadAllData();
                this.convertDataForEngine();
                this.setupEventListeners();
                this.setupBrowserBackButton();
                // Engine first: the grids' read checkboxes need its readLog + viewerType.
                this.initStoryViewer();
                this.populateAllGrids();
                this.preloadFirstImages();
                this.handleUrlParameters();
            } catch (error) {
                console.error('Failed to initialize child story viewer:', error);
                renderStatus(this.elements.memoriesGrid, '데이터를 불러오는 데 실패했습니다.', 'error');
            }
        },

        /** Show a loading indicator while data is being fetched. */
        showLoadingState() {
            // Canonical .page-status loading state (status.css).
            renderStatus(this.elements.memoriesGrid, '데이터 로딩 중...', 'loading');
        },

        /**
         * Fetch all data sources in parallel, store them, build the icon lookup map,
         * and extract per-category story entries from the raw story data.
         */
        async loadAllData() {
            try {
                const [memoriesData, endingsData, polaroidsData, storyData, shipgirlData, iconMappingData] = await Promise.all([
                    fetchJSON(this.config.dataPaths.memories),
                    fetchJSON(this.config.dataPaths.endings),
                    fetchJSON(this.config.dataPaths.polaroids),
                    fetchJSON(this.config.dataPaths.stories),
                    fetchJSON(this.config.dataPaths.shipgirls),
                    fetchJSON(this.config.dataPaths.iconMapping)
                ]);

                this.memoriesData = memoriesData;
                this.endingsData = endingsData;
                this.polaroidsData = polaroidsData;
                this.storyData = storyData;
                this.shipgirlData = shipgirlData;
                this.iconMappingData = iconMappingData;

                // Build reverse lookup map
                this.buildStoryIconMap();

                // Extract custom categories data
                this.config.categories.forEach(cat => {
                    this.extractCategoryData(cat);
                });

            } catch (error) {
                console.error('Failed to load data:', error);
                throw error;
            }
        },

        /**
         * Build a reverse lookup from story key → {icon, title} using iconMappingData.
         * Keys are lowercased to match the lowercase story keys used in storyData.
         */
        buildStoryIconMap() {
            this.storyIconMap = {};
            for (const id in this.iconMappingData) {
                const entry = this.iconMappingData[id];
                if (entry.story) {
                    this.storyIconMap[entry.story.toLowerCase()] = {
                        icon: entry.icon || null,
                        title: entry.title || null
                    };
                }
            }
        },

        extractCategoryData(category) {
            this.customCategoriesData[category.id] = {};

            for (const key in this.storyData) {
                if (key.startsWith(category.storyKeyPrefix)) {
                    const match = key.match(new RegExp(`${category.storyKeyPrefix}(\\d+)`));
                    if (match) {
                        const id = parseInt(match[1], 10);
                        const mappingData = this.storyIconMap[key] || {};
                        const title = mappingData.title || `${category.defaultTitlePrefix} ${id}`;
                        const icon = mappingData.icon || null;

                        this.customCategoriesData[category.id][id] = {
                            id: id,
                            storyKey: key,
                            title: title,
                            icon: icon
                        };
                    }
                }
            }
        },

        /**
         * Transform raw memories, endings, and custom categories into the engine's
         * expected {id, name, child[]} structure and store in convertedStorylineData.
         */
        convertDataForEngine() {
            this.convertedStorylineData = {};

            // Memories
            this.convertedStorylineData['memory'] = {
                id: 'memory',
                name: `${this.config.type.toUpperCase()} Memories`,
                child: Object.values(this.memoriesData).map(mem => {
                    const storyKey = mem.lua || mem.performance;
                    const mappingData = this.storyIconMap[storyKey?.toLowerCase()] || {};
                    const title = mappingData.title || mem.desc || `Memory ${mem.id}`;
                    const icon = mappingData.icon || null;

                    return {
                        id: mem.id,
                        title: title,
                        condition: mem.condition || '',
                        icon: icon,
                        iconUrl: icon ? `${this.config.imageUrls.icon}${icon}.webp` : null,
                        story: this.storyData[storyKey?.toLowerCase()] || { scripts: [] }
                    };
                })
            };

            // Endings
            this.convertedStorylineData['ending'] = {
                id: 'ending',
                name: `${this.config.type.toUpperCase()} Endings`,
                child: Object.values(this.endingsData).map(end => {
                    const storyKey = end.performance;
                    const mappingData = this.storyIconMap[storyKey?.toLowerCase()] || {};
                    const title = mappingData.title || end.name || `Ending ${end.id}`;
                    const icon = mappingData.icon || null;

                    return {
                        id: end.id,
                        title: title,
                        condition: '',
                        icon: icon,
                        iconUrl: icon ? `${this.config.imageUrls.icon}${icon}.webp` : null,
                        story: this.storyData[storyKey?.toLowerCase()] || { scripts: [] }
                    };
                })
            };

            // Custom categories
            this.config.categories.forEach(cat => {
                this.convertedStorylineData[cat.id] = {
                    id: cat.id,
                    name: cat.defaultTitlePrefix,
                    child: Object.values(this.customCategoriesData[cat.id]).map(item => ({
                        id: item.id,
                        title: item.title,
                        condition: '',
                        icon: null,
                        story: this.storyData[item.storyKey] || { scripts: [] }
                    }))
                };
            });
        },

        // ===== Event Listeners =====
        setupEventListeners() {
            // Tab navigation
            this.elements.tabBtns.forEach((btn, index) => {
                btn.setAttribute('role', 'tab');
                btn.setAttribute('aria-selected', String(btn.classList.contains('active')));
                btn.addEventListener('click', () => this.switchTab(btn.dataset.tab));
                btn.addEventListener('keydown', (event) => {
                    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                    event.preventDefault();
                    const offset = event.key === 'ArrowRight' ? 1 : -1;
                    const nextIndex = (index + offset + this.elements.tabBtns.length) % this.elements.tabBtns.length;
                    const nextTab = this.elements.tabBtns[nextIndex];
                    nextTab?.focus();
                    if (nextTab?.dataset.tab) this.switchTab(nextTab.dataset.tab);
                });
            });
            this.elements.tabContents.forEach(content => {
                content.setAttribute('role', 'tabpanel');
            });

            // Back to tabs button
            this.elements.backToTabs?.addEventListener('click', (e) => {
                e.preventDefault();
                this.returnToTabs();
            });

            // Polaroid modal
            this.elements.closePolaroidModal?.addEventListener('click', () => {
                this.closePolaroidModal();
            });
            this.elements.polaroidModal?.addEventListener('click', (e) => {
                if (e.target === this.elements.polaroidModal) {
                    this.closePolaroidModal();
                }
            });
            this.elements.flipPolaroidBtn?.addEventListener('click', () => {
                this.flipPolaroid();
            });
            document.addEventListener('keydown', (event) => {
                if (event.key !== 'Escape') return;
                if (!this.elements.polaroidModal?.classList.contains('hidden')) {
                    event.preventDefault();
                    this.closePolaroidModal();
                }
            });
        },

        /**
         * Browser back/forward: play the story the restored URL names, or show the tabs.
         */
        setupBrowserBackButton() {
            window.addEventListener('popstate', () => {
                if (getUrlParam('story')) this.handleUrlParameters();
                else this.returnToTabs(false);
            });
        },

        // ===== Tab Switching =====
        switchTab(tabName) {
            this.elements.tabBtns.forEach(btn => {
                const active = btn.dataset.tab === tabName;
                btn.classList.toggle('active', active);
                btn.setAttribute('aria-selected', String(active));
            });

            this.elements.tabContents.forEach(content => {
                const active = content.id === `${tabName}-content`;
                content.classList.toggle('active', active);
            });
        },

        // ===== Grid Population =====
        populateAllGrids() {
            this.populateMemoriesGrid();
            this.populateEndingsGrid();
            this.config.categories.forEach(cat => {
                this.populateCategoryGrid(cat);
            });
            this.populatePolaroidsGrid();
            this.populatePhotosGrid();
        },

        populateMemoriesGrid() {
            // Use DocumentFragment for batch insertion (single reflow)
            const fragment = document.createDocumentFragment();
            Object.values(this.memoriesData).forEach(memory => {
                const card = this.createMemoryCard(memory);
                fragment.appendChild(card);
            });
            this.elements.memoriesGrid.replaceChildren(fragment);
        },

        populateEndingsGrid() {
            const fragment = document.createDocumentFragment();
            Object.values(this.endingsData).forEach(ending => {
                const card = this.createEndingCard(ending);
                fragment.appendChild(card);
            });
            this.elements.endingsGrid.replaceChildren(fragment);
        },

        populateCategoryGrid(category) {
            const grid = this.elements[`${category.id}Grid`];
            if (!grid) return;

            const sortedData = Object.values(this.customCategoriesData[category.id])
                .sort((a, b) => a.id - b.id);

            const fragment = document.createDocumentFragment();
            sortedData.forEach(item => {
                const card = this.createCategoryCard(category.id, item);
                fragment.appendChild(card);
            });

            grid.replaceChildren(fragment);
        },

        populatePolaroidsGrid() {
            const fragment = document.createDocumentFragment();
            Object.values(this.polaroidsData).forEach(polaroid => {
                const card = this.createPolaroidCard(polaroid);
                fragment.appendChild(card);
            });
            this.elements.polaroidsGrid.replaceChildren(fragment);
        },

        populatePhotosGrid() {
            const fragment = document.createDocumentFragment();

            this.config.photoList.forEach(filename => fragment.appendChild(this.createPhotoCard(filename)));
            this.elements.photosGrid.replaceChildren(fragment);
        },

        // ===== Card Creation =====
        createInteractiveCard(className, title, onClick) {
            const card = document.createElement('div');
            card.className = className;
            card.dataset.title = title || '';
            makeKeyboardActivatable(card, onClick);
            return card;
        },

        appendCardImage(card, imageUrl, title) {
            const img = document.createElement('img');
            img.className = 'child-card-image';
            img.src = imageUrl;
            img.alt = title || '';
            img.loading = 'lazy';
            card.appendChild(img);
            this.addImageErrorHandler(img);
        },

        appendCardContent(card, title, badgeText, description = '') {
            const content = document.createElement('div');
            content.className = 'child-card-content';

            const titleEl = document.createElement('h3');
            titleEl.className = 'child-card-title';
            titleEl.textContent = title || 'Untitled';
            content.appendChild(titleEl);

            if (description) {
                const desc = document.createElement('p');
                desc.className = 'child-card-desc';
                desc.textContent = description;
                content.appendChild(desc);
            }

            if (badgeText) {
                const badge = document.createElement('span');
                badge.className = 'badge child-card-badge';
                badge.textContent = badgeText;
                content.appendChild(badge);
            }

            card.appendChild(content);
            return content;
        },

        createMemoryCard(memory) {
            const storyKey = memory.lua || memory.performance;
            const mappingData = this.storyIconMap[storyKey?.toLowerCase()] || {};
            const title = mappingData.title || memory.desc || 'Untitled';
            const card = this.createInteractiveCard('child-card', title, () => {
                this.playStory('memory', memory.id);
            });

            this.appendCardImage(card, this.config.placeholderImage, title);
            this.appendCardContent(card, title, `메모리 #${memory.id}`);
            window.StoryViewer?.decorateReadCheckbox(card, 'memory', memory.id);
            return card;
        },

        createEndingCard(ending) {
            const mappingData = this.storyIconMap[ending.performance?.toLowerCase()] || {};
            const title = mappingData.title || ending.name || 'Untitled';
            const icon = mappingData.icon;
            const card = this.createInteractiveCard('child-card', title, () => {
                this.playStory('ending', ending.id);
            });

            let imageUrl;
            if (this.config.type === 'tb') {
                imageUrl = icon
                    ? `${this.config.imageUrls.icon}${icon}.webp`
                    : (ending.pic_preview ? `${this.config.imageUrls.base}${ending.pic_preview}.webp` : this.config.placeholderImage);
            } else {
                imageUrl = ending.pic_preview
                    ? `${this.config.imageUrls.base}${ending.pic_preview}.webp`
                    : this.config.placeholderImage;
            }

            this.appendCardImage(card, imageUrl, title);
            this.appendCardContent(card, title, `엔딩 #${ending.id}`);
            window.StoryViewer?.decorateReadCheckbox(card, 'ending', ending.id);
            return card;
        },

        createCategoryCard(categoryId, item) {
            const card = this.createInteractiveCard('child-card', item.title, () => {
                this.playStory(categoryId, item.id);
            });

            const imageUrl = item.icon
                ? `${this.config.imageUrls.icon}${item.icon}.webp`
                : this.config.placeholderImage;

            const category = this.config.categories.find(c => c.id === categoryId);
            const badgeText = category ? `${category.badgePrefix} #${item.id}` : `#${item.id}`;

            this.appendCardImage(card, imageUrl, item.title);
            this.appendCardContent(card, item.title, badgeText);
            window.StoryViewer?.decorateReadCheckbox(card, categoryId, item.id);
            return card;
        },

        createPolaroidCard(polaroid) {
            const title = polaroid.title || 'Untitled';
            const card = this.createInteractiveCard('child-card polaroid-card', title, () => {
                this.showPolaroidDetail(polaroid);
            });

            const imageUrl = polaroid.pic
                ? `${this.config.imageUrls.base}${polaroid.pic}.webp`
                : this.config.placeholderImage;

            this.appendCardImage(card, imageUrl, title);
            const content = this.appendCardContent(card, title, '', polaroid.condition || '');

            const footer = document.createElement('div');
            footer.className = 'polaroid-card-footer';
            const stage = document.createElement('span');
            stage.className = 'polaroid-stage';
            const icon = document.createElement('span');
            icon.className = 'material-symbols-outlined polaroid-stage-icon';
            icon.textContent = 'star';
            stage.append(icon, document.createTextNode(` ${polaroid.stage?.join(', ') || 'N/A'}`));
            const group = document.createElement('span');
            group.className = 'badge polaroid-group-badge';
            group.textContent = `그룹 ${polaroid.group || 1}`;
            footer.append(stage, group);
            content.appendChild(footer);

            return card;
        },

        createPhotoCard(filename) {
            const card = document.createElement('div');
            card.className = 'photo-card';

            const imageUrl = `${this.config.imageUrls.photo}${filename}.webp`;

            const img = document.createElement('img');
            img.src = imageUrl;
            img.alt = filename;
            img.loading = 'lazy';
            card.appendChild(img);
            this.addImageErrorHandler(img);

            return card;
        },

        addImageErrorHandler(img) {
            // Shared handler is created once and reused across all cards.
            // { once: true } auto-removes it after the first error, preventing memory leaks.
            if (!this.boundImageErrorHandler) {
                const placeholderImage = this.config.placeholderImage;
                this.boundImageErrorHandler = function(event) {
                    const img = event.target;
                    if (!img.dataset.errorHandled) {
                        img.dataset.errorHandled = 'true';
                        img.src = placeholderImage;
                    }
                };
            }
            img.addEventListener('error', this.boundImageErrorHandler, { once: true });
        },

        // ===== URL & State Management =====
        updateUrl(category, storyId, clear = false) {
            if (clear) {
                history.pushState({}, '', window.location.pathname);
                return;
            }
            setUrlParams({
                category: category || null,
                story: storyId || null
            }, { replace: false });
        },

        handleUrlParameters() {
            const category = getUrlParam('category');
            const storyId = getUrlParam('story');

            if (category && storyId) {
                this.playStoryById(category, parseInt(storyId, 10), false);
            }
        },

        // ===== Story Playback =====
        playStory(category, id) {
            this.playStoryById(category, id);
        },

        /**
         * Load and start the specified story by category and ID.
         * Resets the StoryViewer engine state directly — bypasses normal
         * event/memory selection so back navigation stays within this viewer.
         */
        playStoryById(category, storyId, updateUrl = true) {
            const eventData = this.convertedStorylineData[category];
            if (!eventData) {
                this.showError(`카테고리를 찾을 수 없습니다: ${category}`);
                return;
            }

            const memory = eventData.child.find(m => m.id === storyId);
            if (!memory) {
                this.showError(`스토리를 찾을 수 없습니다: ${storyId}`);
                return;
            }

            if (!memory.story || !memory.story.scripts) {
                this.showError('이 스토리는 사용할 수 없습니다.');
                return;
            }

            if (updateUrl) {
                this.updateUrl(category, storyId);
            }

            hideElement(this.elements.tabNavView);
            showElement(this.elements.storyViewerView);

            // Scroll to top when entering story viewer
            window.scrollTo(0, 0);

            if (window.StoryViewer) {
                const viewer = window.StoryViewer;
                const memories = eventData.child;
                const index = memories.findIndex(m => m.id === storyId);
                viewer.beginScript({
                    scripts: memory.story.scripts,
                    memoryId: storyId,
                    eventId: category,
                    title: `${eventData.name} - ${memory.title}`,
                    mask: memory.story.mask,
                    nextMemory: (index >= 0 && index < memories.length - 1) ? memories[index + 1] : null,
                });
            }
        },

        returnToTabs(updateUrl = true) {
            window.StoryViewer?.hideUpNext();
            window.StoryViewer?.cancelAutoAdvance();
            if (window.StoryViewer && window.StoryViewer.audio) {
                clearTimeout(window.StoryViewer._bgmDelayTimer);
                window.StoryViewer.audio.pause();
                window.StoryViewer.currentBgm = null;
            }

            if (updateUrl) {
                this.updateUrl(null, null, true);
            }

            hideElement(this.elements.storyViewerView);
            showElement(this.elements.tabNavView);
        },

        // ===== Polaroid Modal =====
        showPolaroidDetail(polaroid) {
            const frontUrl = polaroid.pic
                ? `${this.config.imageUrls.base}${polaroid.pic}.webp`
                : this.config.placeholderImage;
            const backUrl = polaroid.pic_2
                ? `${this.config.imageUrls.base}${polaroid.pic_2}.webp`
                : this.config.placeholderImage;

            delete this.elements.polaroidImgFront.dataset.errorHandled;
            delete this.elements.polaroidImgBack.dataset.errorHandled;

            this.elements.polaroidImgFront.src = frontUrl;
            this.elements.polaroidImgBack.src = backUrl;
            showElement(this.elements.polaroidImgFront);
            hideElement(this.elements.polaroidImgBack);

            // Use the shared error handler with { once: true } for auto-cleanup
            this.addImageErrorHandler(this.elements.polaroidImgFront);
            this.addImageErrorHandler(this.elements.polaroidImgBack);

            this.elements.polaroidInfo.textContent = '';
            const title = document.createElement('h3');
            title.textContent = polaroid.title || 'Untitled';

            const grid = document.createElement('div');
            grid.className = 'polaroid-info-grid card-grid card-grid--fit';

            const appendInfoItem = (iconName, label, value, full = false) => {
                const item = document.createElement('div');
                item.className = `polaroid-info-item${full ? ' polaroid-info-full' : ''}`;
                const icon = createMaterialIcon(iconName);
                const text = document.createElement('div');
                const strong = document.createElement('strong');
                strong.textContent = label;
                const p = document.createElement('p');
                p.textContent = value || 'N/A';
                text.append(strong, p);
                item.append(icon, text);
                grid.appendChild(item);
            };

            appendInfoItem('bookmark', '조건', polaroid.condition || 'N/A');
            appendInfoItem('star', '스테이지', polaroid.stage?.join(', ') || 'N/A');
            appendInfoItem('category', '그룹', polaroid.group || 'N/A');
            if (polaroid.desc) {
                appendInfoItem(
                    'description',
                    '설명',
                    Array.isArray(polaroid.desc) ? polaroid.desc.join(', ') : polaroid.desc,
                    true
                );
            }

            this.elements.polaroidInfo.append(title, grid);

            this.elements.polaroidModal?.setAttribute('aria-hidden', 'false');
            showElement(this.elements.polaroidModal);
        },

        closePolaroidModal() {
            this.elements.polaroidModal?.setAttribute('aria-hidden', 'true');
            hideElement(this.elements.polaroidModal);
        },

        flipPolaroid() {
            const isFrontVisible = !this.elements.polaroidImgFront.classList.contains('hidden');
            toggleElement(this.elements.polaroidImgFront, !isFrontVisible);
            toggleElement(this.elements.polaroidImgBack, isFrontVisible);
        },

        // ===== Story Viewer Initialization =====
        /**
         * Patch window.StoryViewer so it uses this viewer's pre-loaded data
         * instead of fetching its own. Also overrides loadData and
         * returnToMemorySelection to integrate with the tab-based UI.
         */
        initStoryViewer() {
            const viewerConfig = {
                viewerType: this.config.type,
                getEventMemories: (eventData) => eventData?.child,
                findMemory: (eventData, storyId) => {
                    const numericStoryId = parseInt(storyId, 10);
                    return eventData?.child?.find(mem => mem.id === numericStoryId);
                },
                getMemoryStory: (memoryData) => memoryData?.story,
            };

            if (window.StoryViewer) {
                // Capture by value so the overridden function doesn't capture `this`
                const convertedData = this.convertedStorylineData;
                const shipgirlData = this.shipgirlData;
                const returnToTabsFn = this.returnToTabs.bind(this);

                window.StoryViewer.loadData = async function() {
                    this.storylineData = convertedData;
                    this.shipgirlData = shipgirlData;
                };

                window.StoryViewer.returnToMemorySelection = returnToTabsFn;
                window.StoryViewer.setupBrowserBackButton = () => {}; // this viewer has its own

                window.StoryViewer.init(viewerConfig);
                window.StoryViewer.populateEventGrid = () => {};
            }
        },

        preloadFirstImages() {
            // Kick off background image load for the first story so it's ready when the user clicks.
            const firstMemory = Object.values(this.memoriesData)[0];
            if (firstMemory) {
                const storyKey = firstMemory.lua || firstMemory.performance;
                const story = this.storyData[storyKey?.toLowerCase()];
                if (story && story.scripts) {
                    // Preload first background image
                    const firstBgLine = story.scripts.find(line => line.bgName);
                    if (firstBgLine) {
                        const img = new Image();
                        img.src = `${window.StoryViewer?.BASE_URL || `${DATA_FOR_TOY_BASE}/`}bg/${firstBgLine.bgName.trim().toLowerCase()}.webp`;
                    }
                }
            }
        },

        // ===== Error Handling =====
        showError(message) {
            this.elements.errorContainer.textContent = message;
            showElement(this.elements.errorContainer);
            setTimeout(() => hideElement(this.elements.errorContainer), 5000);
        },
    };

    return viewer;
}

document.addEventListener('DOMContentLoaded', () => {
    createTabStoryViewer(document.getElementById('tab-navigation-view').dataset.child).init();
});
