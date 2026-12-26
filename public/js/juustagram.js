import {
    fetchJSONWithCache,
    createImgElement,
    IMG_FALLBACKS,
    dataForToyUrl,
    requireElements,
    renderStatus,
    observeLazyImages,
    setupDropdown,
} from './utils.js';

document.addEventListener('DOMContentLoaded', () => {
    const galleryView = document.getElementById('gallery-view');
    const postDisplayContainer = document.getElementById('post-display');
    const authorSearchInput = document.getElementById('author-search');
    const authorDropdown = document.getElementById('author-dropdown');
    const mentionedSearchInput = document.getElementById('mentioned-search');
    const mentionedDropdown = document.getElementById('mentioned-dropdown');
    const clearFiltersBtn = document.getElementById('clear-filters-btn');

    if (!requireElements({ galleryView, postDisplayContainer, authorSearchInput, authorDropdown,
        mentionedSearchInput, mentionedDropdown, clearFiltersBtn }, 'Juustagram')) {
        return;
    }

    let postsData = {};
    let fullPostsData = null;
    let fullPostsPromise = null;
    let shipgirlDataMap = {};
    let shipgroupTemplateMap = {};   // ship_group → "@handle" source name (local juustagram_usernames.json)
    let shipGroupAliasMap = {};
    let lazyImageObserver = null;
    let displayRequestId = 0;
    let currentPostId = null;
    const currentFilters = {
        author: '',
        mentioned: '',
    };

    const placeholderIcon = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ccircle cx='50' cy='50' r='50' fill='%23e0e0e0'/%3E%3C/svg%3E";

    const imagePreview = document.createElement('img');
    imagePreview.id = 'image-preview';
    imagePreview.alt = '';
    imagePreview.setAttribute('aria-hidden', 'true');
    document.body.appendChild(imagePreview);

    Promise.all([
        fetchJSONWithCache('data/juustagram_lite.json'),
        fetchJSONWithCache('data/ship_group_data.json'),
        fetchJSONWithCache('data/juustagram_usernames.json')
            .catch((error) => {
                console.warn('Optional Juustagram username data failed to load:', error);
                return {};
            }),
        // Some ins authors (collab cameos, offset ids such as 10993 Tsukushi, 30187 Wakatsuki) have a
        // ship_group id that is not a ship_group_data key; this maps it to the real gid.
        fetchJSONWithCache('data/ship_group_aliases.json')
            .catch((error) => {
                console.warn('Optional Juustagram ship_group alias data failed to load:', error);
                return {};
            }),
    ])
        .then(([posts, shipgirlData, templateData, aliasData]) => {
            if (!isRecord(posts)) throw new Error('Invalid Juustagram lite data');
            if (!isRecord(shipgirlData)) throw new Error('Invalid shipgirl data');

            postsData = posts;
            shipgirlDataMap = shipgirlData;
            shipgroupTemplateMap = isRecord(templateData) ? templateData : {};
            shipGroupAliasMap = isRecord(aliasData) ? aliasData : {};

            fullPostsPromise = loadFullPosts();

            initializeFilters();
            populateGallery();
        })
        .catch(error => {
            console.error('Error fetching data:', error);
            renderStatus(galleryView, '데이터를 불러오는 데 실패했습니다. 모든 .json 파일이 있는지 확인해주세요.', 'error');
            renderStatus(postDisplayContainer, '게시물을 표시할 수 없습니다.', 'error');
        });

    async function loadFullPosts() {
        try {
            const data = await fetchJSONWithCache('data/juustagram_data.json');
            if (!isRecord(data)) throw new Error('Invalid Juustagram full data');
            fullPostsData = data;
            return fullPostsData;
        } catch (error) {
            console.warn('Background loading of full data failed:', error);
        }
        return null;
    }

    function ensureFullPosts() {
        if (fullPostsData) return Promise.resolve(fullPostsData);
        if (!fullPostsPromise) fullPostsPromise = loadFullPosts();
        return fullPostsPromise;
    }

    function isRecord(value) {
        return value !== null && typeof value === 'object' && !Array.isArray(value);
    }

    function clearElement(element) {
        element.replaceChildren();
    }

    function setPostBusy(isBusy) {
        postDisplayContainer.setAttribute('aria-busy', String(isBusy));
    }

    function createAvatar(src, alt, className) {
        return createImgElement(src || placeholderIcon, alt, {
            className,
            eager: true,
            fallback: placeholderIcon,
        });
    }

    /** Post picture: the data_for_toy mirror when the pipeline fetched it, else the game CDN URL. */
    function postPictureUrl(post) {
        if (post.picture) return dataForToyUrl(post.picture);
        return typeof post.picture_persist === 'string' ? post.picture_persist.trim() : '';
    }

    function createSafeImage(src, alt, options = {}) {
        const fallback = options.fallback || IMG_FALLBACKS.CARD;
        return createImgElement(src || fallback, alt, {
            ...options,
            fallback,
        });
    }

    function appendTextElement(parent, tagName, className, text) {
        const element = document.createElement(tagName);
        if (className) element.className = className;
        element.textContent = text ?? '';
        parent.appendChild(element);
        return element;
    }

    function getShipgirlData(id) {
        const shipData = shipgirlDataMap[id] || shipgirlDataMap[shipGroupAliasMap[id]];
        const handle = shipgroupTemplateMap[id];

        if (shipData) {
            const name = String(shipData.name || `ID ${id}`).trim();
            return {
                name,
                icon: shipData.icon || placeholderIcon,
                username: handle ? `@${handle}` : '',
            };
        }

        if (typeof id === 'string' && id.startsWith('Unknown')) {
            return { name: id, icon: placeholderIcon, username: '' };
        }

        return { name: `Unknown ID: ${id}`, icon: placeholderIcon, username: '' };
    }

    function initializeFilters() {
        const allPosts = Object.values(postsData).filter(isRecord);

        const allAuthors = [...new Set(
            allPosts.map(p => getShipgirlData(p.ship_group).name).filter(Boolean)
        )].sort();

        const allMentioned = [...new Set(
            allPosts.flatMap(p => (Array.isArray(p.shipgirl_names) ? p.shipgirl_names : [])
                .map(id => getShipgirlData(id).name)
                .filter(Boolean))
        )].sort();

        const authorControl = setupDropdown({
            input: authorSearchInput,
            dropdown: authorDropdown,
            items: allAuthors,
            onSelect: (author) => {
                currentFilters.author = author;
                authorSearchInput.value = author;
                populateGallery();
            },
            onInputChange: (value) => clearFilterIfBlank('author', value),
        });

        const mentionedControl = setupDropdown({
            input: mentionedSearchInput,
            dropdown: mentionedDropdown,
            items: allMentioned,
            onSelect: (name) => {
                currentFilters.mentioned = name;
                mentionedSearchInput.value = name;
                populateGallery();
            },
            onInputChange: (value) => clearFilterIfBlank('mentioned', value),
        });

        clearFiltersBtn.addEventListener('click', () => {
            currentFilters.author = '';
            currentFilters.mentioned = '';
            authorSearchInput.value = '';
            mentionedSearchInput.value = '';
            // setItems re-renders each list unfiltered against the now-empty input.
            authorControl?.setItems(allAuthors);
            mentionedControl?.setItems(allMentioned);
            populateGallery();
            authorSearchInput.focus();
        });
    }

    function clearFilterIfBlank(key, value) {
        if (value.trim() !== '' || !currentFilters[key]) return;
        currentFilters[key] = '';
        populateGallery();
    }

    function populateGallery() {
        if (lazyImageObserver) {
            lazyImageObserver.disconnect();
            lazyImageObserver = null;
        }

        clearElement(galleryView);

        let postEntries = Object.entries(postsData)
            .filter(([, post]) => isRecord(post))
            .reverse();

        if (currentFilters.author) {
            postEntries = postEntries.filter(([, post]) =>
                getShipgirlData(post.ship_group).name === currentFilters.author
            );
        }

        if (currentFilters.mentioned) {
            postEntries = postEntries.filter(([, post]) => {
                const mentionedNames = (Array.isArray(post.shipgirl_names) ? post.shipgirl_names : [])
                    .map(id => getShipgirlData(id).name);
                return mentionedNames.includes(currentFilters.mentioned);
            });
        }

        const visiblePostEntries = postEntries.filter(([, post]) => postPictureUrl(post) !== '');

        if (visiblePostEntries.length === 0) {
            renderStatus(galleryView, '필터와 일치하는 게시물이 없습니다.', 'empty');
            renderStatus(postDisplayContainer, '표시할 게시물이 없습니다.', 'empty');
            return;
        }

        const fragment = document.createDocumentFragment();
        visiblePostEntries.forEach(([, post], index) => {
            const authorData = getShipgirlData(post.ship_group);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'gallery-thumbnail';
            button.dataset.postId = String(post.id);
            button.setAttribute('aria-label', `${authorData.name} 게시물 보기`);
            button.setAttribute('aria-pressed', 'false');

            const src = post.thumb ? dataForToyUrl(post.thumb) : postPictureUrl(post);
            const img = createGalleryImage(src, `Post by ${authorData.name}`, index < 12);
            button.appendChild(img);
            fragment.appendChild(button);
        });
        galleryView.appendChild(fragment);

        lazyImageObserver = observeLazyImages(galleryView, { rootMargin: '200px' });

        const visiblePostIds = visiblePostEntries.map(([, post]) => String(post.id));
        const targetPostId = currentPostId && visiblePostIds.includes(currentPostId)
            ? currentPostId
            : visiblePostIds[0];

        if (targetPostId !== undefined) {
            void displayPost(targetPostId);
        }
    }

    function createGalleryImage(src, alt, eager) {
        const img = document.createElement('img');
        img.alt = alt;
        img.loading = eager ? 'eager' : 'lazy';
        img.onerror = () => {
            if (img.src !== IMG_FALLBACKS.CARD) img.src = IMG_FALLBACKS.CARD;
        };

        if (eager) {
            img.src = src;
        } else {
            img.dataset.src = src;
            img.classList.add('lazy');
        }

        return img;
    }

    async function displayPost(postId) {
        const postIdString = String(postId);
        currentPostId = postIdString;
        highlightSelectedThumbnail(postIdString);

        const requestId = ++displayRequestId;
        setPostBusy(true);

        let source = fullPostsData;
        if (!source) {
            renderStatus(postDisplayContainer, '상세 내용 로딩 중...', 'loading');
            source = await ensureFullPosts();
            if (requestId !== displayRequestId) return;
        }

        if (!source) {
            setPostBusy(false);
            renderStatus(postDisplayContainer, '상세 내용을 불러오는데 실패했습니다.', 'error');
            return;
        }

        const post = source[postIdString];

        if (!post) {
            setPostBusy(false);
            renderStatus(postDisplayContainer, `게시물 ID '${postIdString}'를 찾을 수 없습니다.`, 'error');
            return;
        }

        postDisplayContainer.replaceChildren(createPostDetail(post));
        setPostBusy(false);
    }

    function createPostDetail(post) {
        const fragment = document.createDocumentFragment();
        const postContent = document.createElement('div');
        postContent.className = 'post-content scroll-styled';

        const authorData = getShipgirlData(post.ship_group);
        const header = document.createElement('div');
        header.className = 'post-header';

        const authorInfo = document.createElement('div');
        authorInfo.className = 'post-author';
        authorInfo.appendChild(createAvatar(authorData.icon, authorData.name, 'author-icon'));

        const authorText = document.createElement('div');
        appendTextElement(authorText, 'span', 'author-korean-name', authorData.name);
        appendTextElement(authorText, 'span', 'author-username', post.name || authorData.username);
        authorInfo.appendChild(authorText);
        header.appendChild(authorInfo);

        const image = createSafeImage(postPictureUrl(post), `Post image by ${authorData.name}`, {
            className: 'post-image',
            eager: true,
            fallback: IMG_FALLBACKS.DETAIL,
        });

        const message = document.createElement('p');
        message.className = 'post-message';
        message.textContent = post.message || '';

        postContent.appendChild(header);
        postContent.appendChild(image);
        postContent.appendChild(message);
        postContent.appendChild(createCommentsSection(post));
        fragment.appendChild(postContent);

        const replySection = createCommanderReplySection(post);
        if (replySection) fragment.appendChild(replySection);

        return fragment;
    }

    function createCommentsSection(post) {
        const commentsSection = document.createElement('div');
        commentsSection.className = 'comments-section';
        let hasComments = false;

        const groupKeys = Object.keys(post)
            .filter(key => /^reply_group\d+$/.test(key))
            .sort((a, b) => Number(a.replace('reply_group', '')) - Number(b.replace('reply_group', '')));

        groupKeys.forEach((groupKey) => {
            const group = post[groupKey];
            if (!isRecord(group)) return;

            const threadContainer = document.createElement('div');
            threadContainer.className = 'comment-thread';
            let isFirstInThread = true;

            Object.values(group).forEach((commentData) => {
                if (!isRecord(commentData)) return;
                const [authorId, text] = Object.entries(commentData)[0] || [];
                if (authorId === undefined) return;

                const author = getShipgirlData(authorId);
                const commentDiv = document.createElement('div');
                commentDiv.className = isFirstInThread ? 'comment' : 'comment reply';
                commentDiv.appendChild(createAvatar(author.icon, author.name, 'comment-icon'));

                const commentBody = document.createElement('div');
                commentBody.className = 'comment-body';
                appendTextElement(commentBody, 'span', 'comment-author-name', author.name);
                appendTextElement(commentBody, 'span', 'comment-username', `${author.username}:`);
                appendTextElement(commentBody, 'span', 'comment-text', text);
                commentDiv.appendChild(commentBody);

                threadContainer.appendChild(commentDiv);
                isFirstInThread = false;
                hasComments = true;
            });

            if (threadContainer.hasChildNodes()) {
                commentsSection.appendChild(threadContainer);
            }
        });

        if (hasComments) {
            const commentsHeader = document.createElement('h3');
            commentsHeader.textContent = '댓글';
            commentsSection.prepend(commentsHeader);
        }

        return commentsSection;
    }

    function createCommanderReplySection(post) {
        if (!post.op_option1 || post.op_option1 === 'Translation Source Missing') {
            return null;
        }

        const commanderReplySection = document.createElement('footer');
        commanderReplySection.className = 'commander-reply-section';

        const optionsContainer = document.createElement('div');
        optionsContainer.className = 'commander-options';

        const replyContainer = document.createElement('div');
        replyContainer.className = 'shipgirl-reply';
        replyContainer.tabIndex = -1;

        const createReplyHandler = (optionText, replyText, replierId) => {
            return () => {
                const replierData = getShipgirlData(replierId);
                replyContainer.replaceChildren(
                    createReplyLine('지휘관:', optionText),
                    createReplyLine(`${replierData.name}:`, replyText)
                );
                optionsContainer.hidden = true;
                commanderReplySection.appendChild(replyContainer);
                replyContainer.focus({ preventScroll: true });
            };
        };

        optionsContainer.appendChild(createReplyButton(
            post.op_option1,
            createReplyHandler(post.op_option1, post.op_reply1, post.reply1_shipgirl)
        ));

        if (post.op_option2 && post.op_option2 !== 'Translation Source Missing') {
            optionsContainer.appendChild(createReplyButton(
                post.op_option2,
                createReplyHandler(post.op_option2, post.op_reply2, post.reply2_shipgirl)
            ));
        }

        commanderReplySection.appendChild(optionsContainer);
        return commanderReplySection;
    }

    function createReplyButton(text, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = text;
        button.addEventListener('click', onClick);
        return button;
    }

    function createReplyLine(label, text) {
        const line = document.createElement('div');
        line.className = 'reply-line';

        const strong = document.createElement('strong');
        strong.textContent = label;
        line.appendChild(strong);
        line.appendChild(document.createTextNode(` ${text || ''}`));
        return line;
    }

    function highlightSelectedThumbnail(postId) {
        galleryView.querySelectorAll('.gallery-thumbnail').forEach(button => {
            const isSelected = button.dataset.postId === String(postId);
            button.classList.toggle('selected', isSelected);
            button.setAttribute('aria-pressed', String(isSelected));
        });
    }

    galleryView.addEventListener('click', (event) => {
        const button = event.target.closest('.gallery-thumbnail');
        if (!button || !galleryView.contains(button)) return;

        void displayPost(button.dataset.postId);
    });

    galleryView.addEventListener('mouseover', (event) => {
        const img = event.target.closest('.gallery-thumbnail img');
        if (!img || !galleryView.contains(img)) return;

        imagePreview.src = img.currentSrc || img.src || img.dataset.src || '';
        imagePreview.style.display = 'block';
    });

    galleryView.addEventListener('mouseout', (event) => {
        const img = event.target.closest('.gallery-thumbnail img');
        if (!img || !galleryView.contains(img)) return;

        imagePreview.style.display = 'none';
    });

    galleryView.addEventListener('mousemove', (event) => {
        const preview = imagePreview;
        if (preview.style.display !== 'block') return;

        const offsetX = 20;
        const offsetY = 20;

        let newX = event.clientX + offsetX;
        let newY = event.clientY + offsetY;

        if (newX + preview.offsetWidth > window.innerWidth) {
            newX = event.clientX - preview.offsetWidth - offsetX;
        }
        if (newY + preview.offsetHeight > window.innerHeight) {
            newY = event.clientY - preview.offsetHeight - offsetY;
        }

        preview.style.left = `${newX}px`;
        preview.style.top = `${newY}px`;
    });
});
