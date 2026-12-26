import { windowStatus, formatUnlockTime } from './island.season-map.js';

'use strict';

export const SOURCE_TYPES = {
    star: { name: '별빛상', icon: 'auto_awesome' },
    seasonShop: { name: '개발 상점', icon: 'storefront' },
    shop: { name: '상점', icon: 'shopping_cart' },
    tech: { name: '기술', icon: 'build' },
    quest: { name: '퀘스트', icon: 'task_alt' },
    achievement: { name: '업적', icon: 'emoji_events' },
    collection: { name: '도감', icon: 'menu_book' }
};

/** `jump_page` of the invitation item: the game's screen name. KR ships 活动获取 untranslated. */
const JUMP_PAGES = {
    '별빛상': 'star',
    '개발 상점': 'seasonShop',
    '상점': 'shop',
    '기술': 'tech',
    '계획': 'quest',
    '活动获取': 'quest',
    '실적': 'achievement',
    '도감': 'collection'
};

/**
 * What `jump_page` leaves out, by character id. By hand, because the tables behind it are megabytes or are not shipped
 * (the 별빛상 pools). `price` is 개발 자금.
 */
export const SOURCE_DETAILS = {
    29903: { type: 'star', season: 1 },
    30407: { type: 'star', season: 1 },
    20603: { type: 'star', season: 1 },
    30312: { type: 'star', season: 2 },
    10205: { type: 'star', season: 2 },
    49902: { type: 'star', season: 2 },
    50201: { type: 'star', season: 3 },
    50107: { type: 'star', season: 3 },
    49906: { type: 'star', season: 3 },
    19903: { type: 'star', season: 4 },
    90107: { type: 'star', season: 4 },
    50108: { type: 'star', season: 4 },
    49905: { type: 'star', season: 5 },
    20602: { type: 'star', season: 5 },
    30505: { type: 'star', season: 5 },

    10110: { type: 'seasonShop', season: 2, price: 200000 },
    20121: { type: 'seasonShop', season: 3, price: 200000 },
    20212: { type: 'seasonShop', season: 4, price: 200000 },
    50602: { type: 'seasonShop', season: 5, price: 200000 },

    50601: { type: 'shop', price: 500000 },
    10117: { type: 'shop', price: 500000 },
    960001: { type: 'shop', price: 500000 },
    70111: { type: 'shop', price: 500000 },

    10517: { type: 'tech', note: '아일랜드 레벨 10', price: 4000 },
    70104: { type: 'tech', note: '아일랜드 레벨 20', price: 20000 },
    50204: { type: 'tech', note: '아일랜드 레벨 30', price: 100000 },
    50205: { type: 'tech', note: '아일랜드 레벨 40', price: 320000 },
    20403: { type: 'tech', note: '아일랜드 레벨 50', price: 400000 },
    40303: { type: 'tech', note: '아일랜드 레벨 50', price: 400000 },
    30311: { type: 'tech', note: '아일랜드 레벨 50', price: 400000 },

    10703: { type: 'quest', note: '아일랜드 기술', quest: 10001141 },
    31201: { type: 'quest', note: '번영과 채무', quest: 10019999 },
    30707: { type: 'quest', note: '경영 마스터', quest: 20018001 },
    990001: { type: 'quest', note: '장난꾸러기 습격Ⅲ', quest: 51002003 },
    990002: { type: 'quest', note: '데이터 로딩 중Ⅲ', quest: 51001003 },
    990003: { type: 'quest', note: '얌전한 방문객Ⅲ', quest: 51003003 },

    60802: { type: 'achievement', note: '아일랜드 레벨 60 도달' },
    // The game shows another achievement's text here (`correction` in achievements.json).
    90111: { type: 'achievement', note: '아일랜드 기술 120개 연구' },
    30129: { type: 'collection', note: 'Pt 500 달성' }
};

export function jumpPageType(char, items) {
    return JUMP_PAGES[items[char.invite_item]?.jump_page?.[0]?.[0]] || null;
}

/** Null for 작업 만쥬, which nobody has to invite. */
export function characterSource(char, items, seasons, nowMs) {
    const detail = SOURCE_DETAILS[char.id] || {};
    const type = detail.type || jumpPageType(char, items);
    if (!type) return null;

    const season = seasons?.[detail.season];
    return {
        type,
        ...SOURCE_TYPES[type],
        note: season?.name_short || detail.note || '',
        period: season ? formatUnlockTime(season.time) : '',
        status: season ? windowStatus(season.time, nowMs) : null,
        price: detail.price || 0,
        quest: detail.quest || null
    };
}

export function filterCharacters(characters, { source = 'all', query = '' } = {}) {
    const squash = text => String(text).toLowerCase().replace(/\s+/g, '');
    const needle = squash(query);
    return characters.filter(char => (source === 'all' || char.source?.type === source)
        && squash(char.name).includes(needle));
}

export function limitBreakAt(level) {
    return Math.min(Math.floor((level - 1) / 10), 4);
}

/** `growth` is the gain per level in each block of ten levels. */
export function statAt(base, growth, level) {
    return Math.floor(growth.reduce((sum, rate, i) => sum + rate * Math.min(Math.max(level - i * 10, 0), 10), base));
}

export function powerAt(char, level) {
    return (char.upgrade_power || []).slice(0, limitBreakAt(level) + 1).reduce((sum, gain) => sum + gain, char.power);
}

/** The second enhancement replaces the first, they do not add up. */
export function enhancementBonus(char, attrId, enhancement) {
    return (char.extra_max || []).find(([id]) => id === attrId)?.[1]?.[enhancement - 1] || 0;
}

export function rankOf(value, ranks) {
    return Object.values(ranks).find(({ range }) => range && value >= range[0] && value <= range[1])?.name || 'E';
}
