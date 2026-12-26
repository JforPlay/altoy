import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    QUEST_TYPES, OTHER_REWARDS, ABILITY_NAMES, plainText, questRewards, questGoal, questConditions,
    questSeries, filterQuests
} from '../../public/js/island/island.quest.model.js';
import { windowStatus } from '../../public/js/island/island.season-map.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../../public/data/island/${name}.json`, import.meta.url), 'utf8'));
const items = read('island_item_data_template');
const quests = Object.values(read('tasks'));
const byId = new Map(quests.map(quest => [String(quest.id), quest]));
const unique = (list) => [...new Set(list)].sort();

test('every id in the committed quests has a name', () => {
    const drops = quests.flatMap(quest => Array.isArray(quest.reward_show) ? quest.reward_show : []);
    const conditions = quests.flatMap(quest => quest.unlock_condition || []);
    assert.deepEqual(unique(drops.filter(([type, id]) => !(type === 41 ? items[id] : OTHER_REWARDS[type]?.[id]))
        .map(([type, id]) => `${type}:${id}`)), [], 'add these rewards to OTHER_REWARDS');
    assert.deepEqual(unique(conditions.filter(([type, id]) => type === 3 && ABILITY_NAMES[id] === undefined)
        .map(([, id]) => id)), [], 'add these abilities to ABILITY_NAMES');
    assert.deepEqual(unique(conditions.map(([type]) => type)), [2, 3, 6], 'a new condition type needs questConditions');
    assert.deepEqual(conditions.filter(([type, id]) => type === 2 && !byId.has(String(id))), []);
    assert.deepEqual(unique(quests.map(quest => quest.type)).filter(type => !QUEST_TYPES[type]), []);
});

test('no game markup is left in the texts', () => {
    const texts = quests.flatMap(quest => [quest.name, quest.series_name, quest.task_desc, quest.target_id?.name].map(plainText));
    assert.deepEqual(texts.filter(text => /<\/?[a-z]|\{namecode/i.test(text)), []);
    assert.equal(plainText('<채집 가능 특산품> \n<color=#3E7EFF><material=underline event=a args={41,4015}>냉이</material></color>'),
        '<채집 가능 특산품>\n냉이');
});

test('rewards: items, other drop types, island EXP last, and an unknown id', () => {
    const table = { 1: { name: 'gold', icon: 'islandprops/1', rarity: 1 }, 2: { name: 'exp', icon: 'islandprops/2', rarity: 1 } };
    const rewards = questRewards({ reward_show: [[41, 1, 500], [45, 100, 1], [45, 7, 1]], reward_exp: 50 }, table);
    assert.deepEqual(rewards.map(({ name, count }) => [name, count]),
        [['gold', 500], ['가을 아일랜드 개발 트로피', 1], ['가구', 1], ['exp', 50]]);
    assert.deepEqual(questRewards({ reward_show: '', reward_exp: 0 }, table), []);
});

test('goal amounts are not repeated, and only item targets show items', () => {
    const goal = (target) => questGoal({ target_id: target }, { 5: { name: 'coal', icon: 'islandprops/5', rarity: 1 } });
    assert.equal(goal({ type: 4, name: '석탄 채집', target_num: 1200, target_param: [5] }).amount, '×1,200');
    assert.equal(goal({ type: 4, name: '석탄 채집', target_num: 3, target_param: [5] }).items[0].name, 'coal');
    assert.equal(goal({ type: 1001, name: '모의 전투 점수 1050 달성', target_num: 1050, target_param: [5] }).amount, '');
    assert.equal(goal({ type: 9, name: '아일랜드 개발 등급 올리기', target_num: 8, target_param: '' }).amount, 'Lv.8');
    assert.deepEqual(goal({ type: 1, name: '패트리 찾기', target_num: 1, target_param: [5] }), { name: '패트리 찾기', amount: '', items: [] });
});

test('an ability is never read as the item with the same id', () => {
    const conditions = questConditions({ unlock_condition: [[2, 10001000], [3, 5006], [3, 30001]] }, byId, items);
    assert.deepEqual(conditions.map(c => c.quest?.name ?? c.name), ['벌판에서', '모항 상점가']);
});

test('status follows the KST window', () => {
    const window = [[[2026, 5, 21], [0, 0, 0]], [[2026, 8, 20], [12, 0, 0]]];
    const label = (iso) => windowStatus(window, Date.parse(iso)).label;
    assert.equal(label('2026-05-20T14:59:00Z'), '예정');
    assert.equal(label('2026-05-20T15:01:00Z'), '진행중');
    assert.equal(label('2026-08-20T03:01:00Z'), '종료');
    assert.equal(windowStatus('always', 0), null);
    assert.equal(windowStatus('stop', 0).label, '비활성');
});

test('filter by type and by text in the name, description or series', () => {
    assert.equal(filterQuests(quests).length, quests.length);
    assert.ok(filterQuests(quests, { type: '1' }).every(quest => quest.type === 1));
    assert.ok(filterQuests(quests, { query: ' 재회의 순간 ' }).some(quest => quest.id === 10001010));
    assert.deepEqual(filterQuests(quests, { query: 'dropDesHandle' }), []);
    assert.equal(questSeries({ series: '[가을 특산품 경영]', series_name: '한정 채집' }), '가을 특산품 경영 · 한정 채집');
});
