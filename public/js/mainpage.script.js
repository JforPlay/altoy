import {
    createImgElement,
    DATA_FOR_TOY_BASE,
    getBasePath,
    shipgirlInfoUrl,
    hideElement,
    getStorageItem,
    setStorageItem,
    fetchJSONWithCache,
    renderStatus
} from './utils.js';

const AUTOPLAY_MS = 5000;

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function setupCarousel({ root, track, prev, next, dots, dotClass, dotLabel, start = 0 }) {
    const slides = [...track.children];
    let current = start;
    let timer = null;

    const stop = () => { clearInterval(timer); timer = null; };
    const play = () => {
        stop();
        if (reducedMotion.matches || document.hidden || root.querySelector(':focus-visible')) return;
        if (slides.length > 1) timer = setInterval(() => show(current + 1), AUTOPLAY_MS);
    };

    const buttons = slides.map((_, index) => {
        const button = document.createElement('button');
        button.className = `${dotClass} pagination-dot`;
        button.setAttribute('aria-label', `${dotLabel} ${index + 1}`);
        button.addEventListener('click', () => { show(index); play(); });
        return button;
    });
    dots.replaceChildren(...buttons);

    function show(index) {
        current = (index + slides.length) % slides.length;
        slides.forEach((slide, i) => {
            slide.classList.toggle('active', i === current);
            slide.inert = i !== current;
        });
        buttons.forEach((button, i) => {
            button.classList.toggle('active', i === current);
            button.setAttribute('aria-current', String(i === current));
        });
        track.style.transform = `translateX(${-100 * current}%)`;
    }
    const step = (by) => { show(current + by); play(); };

    prev?.addEventListener('click', () => step(-1));
    next?.addEventListener('click', () => step(1));
    root.addEventListener('mouseenter', stop);
    root.addEventListener('mouseleave', play);
    root.addEventListener('focusin', stop);
    root.addEventListener('focusout', play);
    document.addEventListener('visibilitychange', () => (document.hidden ? stop() : play()));

    let touch = null;
    track.addEventListener('touchstart', (e) => { touch = e.changedTouches[0]; stop(); }, { passive: true });
    track.addEventListener('touchend', (e) => {
        const dx = e.changedTouches[0].screenX - touch.screenX;
        const dy = e.changedTouches[0].screenY - touch.screenY;
        if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 50) show(current + (dx < 0 ? 1 : -1));
        play();
    }, { passive: true });
    track.addEventListener('touchcancel', play, { passive: true });

    show(start);
    play();
}

function initHeroCarousel() {
    const root = document.querySelector('.hero-carousel');
    const track = root?.querySelector('.carousel-track');
    const dots = root?.querySelector('.carousel-indicators');
    if (!track?.children.length || !dots) return;
    setupCarousel({
        root, track, dots,
        prev: root.querySelector('.carousel-nav.prev'),
        next: root.querySelector('.carousel-nav.next'),
        dotClass: 'indicator',
        dotLabel: '슬라이드',
        start: Math.max(0, [...track.children].findIndex((slide) => slide.classList.contains('active')))
    });
}

const EventCarousel = (function () {
    // The upstream AzurLaneTools/AzurLaneData KR feed is stale; the WSL pipeline builds this file from
    // KR/sharecfg/activity_banner.lua.
    const API_URL = `${getBasePath()}/data/activity_banner.json`;
    // The game keeps the main-screen banner art in mainuibanner/; the old activitybanner/temp*.webp copies
    // are frozen.
    const IMAGE_BASE_URL = `${DATA_FOR_TOY_BASE}/mainuibanner/`;
    // Types the game's ActivityProxy.getBannerDisplays filters out of the
    // main-screen carousel (GAMEUI_BANNER_9..13: limit_skin, food, seasonal).
    const HIDDEN_TYPES = new Set([9, 10, 11, 12, 13]);
    const CACHE_KEY = 'eventBannersCacheV2';
    const CACHE_DURATION = 30 * 60 * 1000;

    const typeNames = {
        1: '이벤트',
        2: '상점',
        3: '공지',
        4: '시스템'
    };

    // No background rect: the themed gradient of `.event-banner img` shows through in light and dark.
    const FALLBACK_SVG = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 200"%3E%3Ctext x="400" y="100" font-family="Arial" font-size="20" fill="%23bbb" text-anchor="middle" dy=".3em"%3E%EC%9D%B4%EB%AF%B8%EC%A7%80%EB%A5%BC%20%EB%B6%88%EB%9F%AC%EC%98%AC%20%EC%88%98%20%EC%97%86%EC%8A%B5%EB%8B%88%EB%8B%A4%3C/text%3E%3C/svg%3E';

    // banner.time: [start, end], each [[year,month,day],[hour,min,sec]]
    function parseDate(dateArray) {
        if (!Array.isArray(dateArray) || dateArray.length < 2) return null;
        const [date, time] = dateArray;
        return new Date(date[0], date[1] - 1, date[2], time[0] || 0, time[1] || 0, time[2] || 0);
    }

    function isActiveBanner(banner) {
        if (!banner.time || banner.time === 'stop') return false;
        if (banner.time === 'always') return false;
        if (HIDDEN_TYPES.has(banner.type)) return false;

        if (Array.isArray(banner.time) && banner.time.length === 2) {
            const now = new Date();
            const startDate = parseDate(banner.time[0]);
            const endDate = parseDate(banner.time[1]);
            return startDate && endDate && now >= startDate && now <= endDate;
        }

        return false;
    }

    function formatDate(dateArray) {
        const date = parseDate(dateArray);
        if (!date) return '';
        return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')}`;
    }

    function createBannerElement(banner) {
        const bannerDiv = document.createElement('div');
        bannerDiv.className = 'event-banner';

        const pic = encodeURIComponent(String(banner.pic || '').trim());
        const img = createImgElement(`${IMAGE_BASE_URL}${pic}.webp`, `${typeNames[banner.type] || '이벤트'} 배너`, {
            fallback: FALLBACK_SVG
        });
        img.width = 800;
        img.height = 200;
        img.decoding = 'async';

        const overlay = document.createElement('div');
        overlay.className = 'event-banner-overlay';

        const typeSpan = document.createElement('span');
        typeSpan.className = 'badge event-banner-type';
        typeSpan.textContent = typeNames[banner.type] || '이벤트';

        const dateDiv = document.createElement('div');
        dateDiv.className = 'event-banner-date';
        if (banner.time && Array.isArray(banner.time) && banner.time.length === 2) {
            dateDiv.textContent = `${formatDate(banner.time[0])} ~ ${formatDate(banner.time[1])}`;
        } else {
            dateDiv.textContent = '상시 진행';
        }

        overlay.appendChild(typeSpan);
        overlay.appendChild(dateDiv);
        bannerDiv.appendChild(img);
        bannerDiv.appendChild(overlay);

        return bannerDiv;
    }

    function showStatus(message, type, options) {
        const track = document.querySelector('.event-carousel-track');
        const prevButton = document.querySelector('.event-carousel-nav.prev');
        const nextButton = document.querySelector('.event-carousel-nav.next');
        const indicatorsContainer = document.querySelector('.event-carousel-indicators');

        if (track) {
            renderStatus(track, message, type, options);
            track.style.transform = '';
        }

        if (prevButton) prevButton.style.display = 'none';
        if (nextButton) nextButton.style.display = 'none';
        if (indicatorsContainer) indicatorsContainer.style.display = 'none';
    }

    function getCachedData() {
        try {
            const cached = getStorageItem(CACHE_KEY, null);
            if (!cached) return null;

            const { data, timestamp } = JSON.parse(cached);
            const now = Date.now();

            if (now - timestamp > CACHE_DURATION) {
                localStorage.removeItem(CACHE_KEY);
                return null;
            }

            return data;
        } catch (e) {
            console.warn('[Event Carousel] Cache read error:', e);
            return null;
        }
    }

    function setCachedData(data) {
        try {
            setStorageItem(CACHE_KEY, JSON.stringify({
                data,
                timestamp: Date.now()
            }));
        } catch (e) {
            console.warn('[Event Carousel] Cache write error:', e);
        }
    }

    async function loadBanners() {
        const track = document.querySelector('.event-carousel-track');
        const indicatorsContainer = document.querySelector('.event-carousel-indicators');
        const prevButton = document.querySelector('.event-carousel-nav.prev');
        const nextButton = document.querySelector('.event-carousel-nav.next');
        const loadingIndicator = document.querySelector('.event-carousel-loading');

        if (!track || !indicatorsContainer) {
            console.warn('[Event Carousel] Required elements not found');
            return;
        }

        try {
            let data = getCachedData();

            if (!data) {
                const response = await fetch(API_URL);
                if (!response.ok) throw new Error('Failed to fetch banners');
                data = await response.json();
                setCachedData(data);
            }

            const banners = Object.values(data || {})
                .filter(banner => banner && banner.pic)
                .filter(banner => isActiveBanner(banner))
                .sort((a, b) => {
                    if (a.type !== b.type) return a.type - b.type;
                    return a.id - b.id;
                });

            hideElement(loadingIndicator);

            if (banners.length === 0) {
                showStatus('진행중인 이벤트가 없습니다', 'empty', { icon: 'event_busy' });
                return;
            }

            const hasMultiple = banners.length > 1;
            if (prevButton) prevButton.style.display = hasMultiple ? 'flex' : 'none';
            if (nextButton) nextButton.style.display = hasMultiple ? 'flex' : 'none';
            indicatorsContainer.style.display = hasMultiple ? '' : 'none';

            track.replaceChildren(...banners.map(createBannerElement));
            setupCarousel({
                root: document.querySelector('.event-carousel') ?? track,
                track,
                dots: indicatorsContainer,
                prev: prevButton,
                next: nextButton,
                dotClass: 'event-indicator',
                dotLabel: '이벤트'
            });
        } catch (error) {
            console.error('[Event Carousel] Error loading banners:', error);
            hideElement(loadingIndicator);
            showStatus('이벤트 배너를 불러올 수 없습니다', 'error');
        }
    }

    return { init: loadBanners };
})();

const BirthdaySection = (function () {
    const birthdayList = document.getElementById('birthdayList');
    if (!birthdayList) return { init() {} };

    const titleText = document.querySelector('.birthday-title-text');
    const moreLink = document.querySelector('.birthday-more-link');
    const dateEl = document.getElementById('birthdayDate');

    function getBirthdayDate(item) {
        const month = Number.parseInt(item?.['월'], 10);
        const day = Number.parseInt(item?.['일'], 10);
        if (!Number.isInteger(month) || !Number.isInteger(day)) return null;
        if (month < 1 || month > 12 || day < 1 || day > 31) return null;
        // Reject impossible combos (Feb 30, Apr 31, ...). Use a leap year so Feb 29 is accepted.
        const probe = new Date(2024, month - 1, day);
        if (probe.getMonth() !== month - 1 || probe.getDate() !== day) return null;
        return { month, day };
    }

    function getTodayBirthdays(data) {
        const now = new Date();
        const month = now.getMonth() + 1;
        const day = now.getDate();
        return data.filter(item => {
            const date = getBirthdayDate(item);
            return date && date.month === month && date.day === day;
        });
    }

    function getUpcomingBirthdays(data, limit = 5) {
        const now = new Date();
        now.setHours(0, 0, 0, 0);
        const year = now.getFullYear();

        return data
            .map(item => {
                const date = getBirthdayDate(item);
                if (!date) return null;
                let nextDate = new Date(year, date.month - 1, date.day);
                if (nextDate < now) nextDate = new Date(year + 1, date.month - 1, date.day);
                return { ...item, nextDate };
            })
            .filter(Boolean)
            .sort((a, b) => a.nextDate - b.nextDate)
            .slice(0, limit);
    }

    function renderBirthdayItem(item, showDate) {
        const name = item['룽섭 이름'] || item.name || 'Unknown';
        const rarity = item['레어도'];
        const icon = item.icon || '';
        const date = getBirthdayDate(item);

        const a = document.createElement('a');
        a.className = 'birthday-item';
        a.href = shipgirlInfoUrl(name, item.group_id);

        const img = document.createElement('img');
        img.className = 'birthday-item-icon';
        img.src = icon;
        img.alt = name;
        img.width = 36;
        img.height = 36;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.onerror = function () {
            this.onerror = null;
            this.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36"%3E%3Crect width="36" height="36" fill="%23ddd" rx="18"/%3E%3Ctext x="50%25" y="50%25" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-size="10" fill="%23999"%3E?%3C/text%3E%3C/svg%3E';
        };

        const nameSpan = document.createElement('span');
        nameSpan.className = 'birthday-item-name';
        nameSpan.textContent = showDate && date
            ? `${name} (${date.month}/${date.day})`
            : name;

        const raritySpan = document.createElement('span');
        raritySpan.className = 'birthday-item-rarity';
        raritySpan.textContent = rarity || '';
        if (rarity) raritySpan.setAttribute('data-rarity', rarity);

        a.appendChild(img);
        a.appendChild(nameSpan);
        a.appendChild(raritySpan);

        return a;
    }

    function renderBirthdayEmpty(messageText, type = 'empty', icon) {
        renderStatus(birthdayList, messageText, type, icon ? { icon, compact: true } : { compact: true });
    }

    async function init() {
        const now = new Date();
        const base = getBasePath();

        if (dateEl) {
            dateEl.textContent = `${now.getMonth() + 1}월 ${now.getDate()}일`;
        }

        if (moreLink) {
            moreLink.href = `${base}/shipgirl/shipgirl-birthday/?view=day&year=${now.getFullYear()}&month=${now.getMonth() + 1}&day=${now.getDate()}`;
        }

        try {
            const data = await fetchJSONWithCache('data/shipgirl/shipgirl_birthday_data.json', { maxAge: 86400000 });
            if (!Array.isArray(data)) throw new Error('Birthday data was not an array');

            const todayBirthdays = getTodayBirthdays(data);

            birthdayList.replaceChildren();

            if (todayBirthdays.length > 0) {
                const frag = document.createDocumentFragment();
                todayBirthdays.forEach(item => {
                    frag.appendChild(renderBirthdayItem(item, false));
                });
                birthdayList.appendChild(frag);
            } else {
                if (titleText) titleText.textContent = '다가오는 생일';

                const upcoming = getUpcomingBirthdays(data, 5);
                if (upcoming.length > 0) {
                    const frag = document.createDocumentFragment();
                    upcoming.forEach(item => {
                        frag.appendChild(renderBirthdayItem(item, true));
                    });
                    birthdayList.appendChild(frag);
                } else {
                    renderBirthdayEmpty('생일 데이터를 찾을 수 없습니다', 'empty', 'sentiment_dissatisfied');
                }
            }
        } catch (err) {
            console.error('[Birthday] Error loading data:', err);
            renderBirthdayEmpty('생일 데이터를 불러올 수 없습니다', 'error');
        }
    }

    return { init };
})();

function initCardAnimations() {
    const mainCards = document.querySelectorAll('.bento-grid > .bento-card');
    const externalCards = document.querySelectorAll('.external-links-section .bento-card');

    mainCards.forEach((card, index) => {
        card.style.setProperty('--card-index', index + 1);
    });

    externalCards.forEach((card, index) => {
        card.style.setProperty('--card-index', mainCards.length + index + 1);
    });
}

document.addEventListener('DOMContentLoaded', function () {
    initHeroCarousel();
    EventCarousel.init();
    BirthdaySection.init();
    initCardAnimations();
});
