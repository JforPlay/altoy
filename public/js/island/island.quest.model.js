import { formatUnlockTime, isWithinAnyWindow, krWindowToMs } from './island.season-map.js';

'use strict';

/** Game order and icons; `type` is the key. */
export const QUEST_TYPES = {
    1: { name: '메인 퀘스트', icon: 'campaign' },
    2: { name: '서브 퀘스트', icon: 'task' },
    3: { name: '일일 퀘스트', icon: 'today' },
    4: { name: '주간 퀘스트', icon: 'date_range' },
    5: { name: '이벤트 서브 퀘스트', icon: 'event' },
    6: { name: '이벤트 일일 퀘스트', icon: 'event_available' },
    7: { name: '이벤트 주간 퀘스트', icon: 'event_repeat' },
    8: { name: '시즌 퀘스트', icon: 'calendar_month' },
    9: { name: '히든 퀘스트', icon: 'mystery' }
};

export function questType(type) {
    return QUEST_TYPES[type] || { name: `타입 ${type}`, icon: 'task' };
}

const DROP_ISLAND_ITEM = 41;
const EXP_ITEM_ID = 2;

const starTicket = { name: '별빛 티켓', icon: 'props/170000', rarity: 4 };
const speedup1 = { name: '가속권 (1분)', icon: 'island/islandprops/item_speedup_ticket1', rarity: 2 };
const speedup10 = { name: '가속권 (10분)', icon: 'island/islandprops/item_speedup_ticket2', rarity: 3 };
const invite = (id, name) => ({ name, icon: `island/islandinvitation/invite_${id}`, rarity: 4 });
const furniture = (id, name, rarity) => ({ name, icon: `island/islandfurnitureicon/furniture_${id}`, rarity });
const outfit = (id, name = '지휘관 의상') => ({ name, icon: `island/islanddressicon/dress_${id}`, rarity: 4 });

/**
 * Rewards that are not island items, by drop type and id: tasks.json holds only the ids. Copied by hand from the KR
 * config (`island_furniture_template`, `island_dress_template`, ...). `tests/island/quest-model.test.mjs` names what is
 * missing after a data refresh.
 */
export const OTHER_REWARDS = {
    8: { 170000: starTicket, 170002: starTicket, 170004: starTicket, 170006: starTicket, 170008: starTicket },
    43: { 2012: { name: '목재 가공 해금', icon: null, rarity: 1 } },
    44: {
        10703: invite(10703, '새러토가'),
        30707: invite(30707, '다이호'),
        990001: invite(990001, '네비게이터'),
        990002: invite(990002, 'TB'),
        990003: invite(990003, '스캐빈저')
    },
    45: {
        100: furniture(100, '가을 아일랜드 개발 트로피', 4),
        101: furniture(101, '봄 아일랜드 개발 트로피', 4),
        102: furniture(102, '여름 아일랜드 개발 트로피', 4),
        103: furniture(103, '가을 아일랜드 개발 트로피 II', 4),
        104: furniture(104, '겨울 아일랜드 개발 트로피', 4),
        10405: furniture(10405, '곰곰 정류장', 2),
        30001: furniture(30001, '따뜻한 빛의 석등 (소)', 2),
        30003: furniture(30003, '토끼토끼 라이트', 2)
    },
    46: {
        1010015: outfit(1010015, '아크 윙'),
        1020010: outfit(1020010, '별에게 꽃을'),
        // KR ships a description sentence as the name of these two.
        1020014: outfit(1020014),
        1030014: outfit(1030014),
        1060013: outfit(1060013, '코어 접속자')
    },
    50: { 10002: speedup1, 10004: speedup1, 20002: speedup10, 20003: speedup10, 20004: speedup10 },
    52: {
        4017: { name: '엘리트 모의사', icon: 'island/islandprops/card_4017', rarity: 1 },
        4018: { name: '에이스 모의사', icon: 'island/islandprops/card_4018', rarity: 1 }
    }
};

const REWARD_KINDS = { 43: '기능 해금', 44: '초대장', 45: '가구', 46: '지휘관 의상', 50: '가속권', 52: '인증 카드' };

/**
 * `island_ability_template.unlock_text`. These ids also exist as ITEM ids with another meaning, so never look one up
 * in the item table. null = no text in the game: 30001 is on every daily and weekly quest.
 */
export const ABILITY_NAMES = {
    2001: '비옥한 농지',
    2002: '한가로운 목장',
    2005: '향기로운 과수원',
    2006: '초록색 모밭',
    2009: '백곰 음료',
    2010: '쥬쥬 간편식',
    2011: '오징어 구이',
    2012: '목재 가공',
    2013: '공장 기계',
    2014: '전자 부품 가공',
    2015: '수공 작업대',
    2016: '쥬카페',
    2017: '츄츄 가두리',
    5006: '모항 상점가',
    30001: null
};

/** Drops the game's rich-text tags. The texts also use `<채집 가능 특산품>` as a plain heading, which stays. */
export function plainText(text) {
    return String(text ?? '').replace(/<\/?(?:color|material)\b[^>]*>/g, '').replace(/ *\n/g, '\n').trim();
}

function itemView(item) {
    return {
        name: item.name,
        icon: item.icon ? `island/islandprops/${item.icon.split('/').pop()}` : null,
        rarity: item.rarity
    };
}

/** `[{ name, icon, rarity, count }]`; `icon` is a data_for_toy path without the extension, or null. */
export function questRewards(quest, items) {
    const drops = Array.isArray(quest.reward_show) ? [...quest.reward_show] : [];
    if (quest.reward_exp) drops.push([DROP_ISLAND_ITEM, EXP_ITEM_ID, quest.reward_exp]);
    return drops.map(([type, id, count]) => {
        const known = type === DROP_ISLAND_ITEM
            ? items[id] && itemView(items[id])
            : OTHER_REWARDS[type]?.[id];
        return { ...(known || { name: REWARD_KINDS[type] || '기타 보상', icon: null, rarity: 1 }), count };
    });
}

/** Target types whose `target_param` is item ids: hand in, obtain, produce, put on sale. For others it is not. */
const ITEM_TARGETS = new Set([4, 5, 26, 27]);
const TARGET_ISLAND_LEVEL = 9;

function goalAmount({ type, name, target_num: amount }) {
    if (type === TARGET_ISLAND_LEVEL) return `Lv.${amount}`;
    // "모의 전투 점수 1050 달성" already says it.
    if (!(amount > 1) || new RegExp(`(?<!\\d)${amount}(?!\\d)`).test(name)) return '';
    return `×${amount.toLocaleString()}`;
}

export function questGoal(quest, items) {
    const target = quest.target_id;
    if (!target?.name) return null;
    const ids = ITEM_TARGETS.has(target.type) ? [target.target_param].flat() : [];
    return {
        name: plainText(target.name),
        amount: goalAmount(target),
        items: ids.filter(id => items[id]).map(id => itemView(items[id]))
    };
}

/** The game requires every entry (`IslandFutureTask.IsMatchUnlockConditions`). */
export function questConditions(quest, questsById, items) {
    const conditions = Array.isArray(quest.unlock_condition) ? quest.unlock_condition : [];
    return conditions.flatMap(([type, value]) => {
        if (type === 2) {
            const needed = questsById.get(String(value));
            return needed ? [{ kind: 'quest', quest: needed }] : [];
        }
        if (type === 3) return ABILITY_NAMES[value] ? [{ kind: 'ability', name: ABILITY_NAMES[value] }] : [];
        if (type === 6) return [{ kind: 'anyItem', items: value.filter(id => items[id]).map(id => itemView(items[id])) }];
        return [];
    });
}

/** The state worth a badge, or null for a quest that is always there. */
export function questStatus(unlockTime, nowMs) {
    if (unlockTime === 'stop') return { label: '비활성', isLive: false };
    if (!Array.isArray(unlockTime)) return null;
    if (isWithinAnyWindow(unlockTime, nowMs)) return { label: '진행중', isLive: true };
    return { label: nowMs < krWindowToMs(unlockTime[0]) ? '예정' : '종료', isLive: false };
}

export function questPeriod(unlockTime) {
    return Array.isArray(unlockTime) ? formatUnlockTime(unlockTime) : '';
}

/** "[가을 특산품 경영]" + "한정 채집" → "가을 특산품 경영 · 한정 채집" */
export function questSeries(quest) {
    return [quest.series, quest.series_name]
        .map(text => plainText(text).replace(/^\[(.*)\]$/, '$1'))
        .filter(Boolean)
        .join(' · ');
}

export function filterQuests(quests, { type = 'all', query = '' } = {}) {
    const needle = query.trim().toLowerCase();
    return quests.filter(quest => (type === 'all' || String(quest.type) === type)
        && (!needle || `${quest.name} ${plainText(quest.task_desc)} ${questSeries(quest)}`.toLowerCase().includes(needle)));
}
