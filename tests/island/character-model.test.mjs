import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    SOURCE_DETAILS, jumpPageType, characterSource, filterCharacters, limitBreakAt, statAt, powerAt, enhancementBonus, rankOf
} from '../../public/js/island/island.character.model.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../../public/data/island/${name}.json`, import.meta.url), 'utf8'));
const items = read('island_item_data_template');
const characters = Object.values(read('characters'));
const seasons = read('island_season');
const byId = new Map(characters.map(char => [String(char.id), char]));
const ofType = (...types) => Object.entries(SOURCE_DETAILS).filter(([, { type }]) => types.includes(type));

test('every character who needs an invitation has a source, and it agrees with the game', () => {
    const invited = characters.filter(char => char.invite_item);
    assert.deepEqual(invited.filter(char => !SOURCE_DETAILS[char.id]).map(char => `${char.id} ${char.name}`), [],
        'add these characters to SOURCE_DETAILS (.claude/rules/island.md)');
    assert.deepEqual(Object.keys(SOURCE_DETAILS).filter(id => !byId.has(id)), []);
    assert.deepEqual(invited
        .map(char => [char.name, jumpPageType(char, items), SOURCE_DETAILS[char.id].type])
        .filter(([, game, ours]) => game && game !== ours), []);
    assert.deepEqual(invited.filter(char => items[char.invite_item].jump_page?.length && !jumpPageType(char, items))
        .map(char => items[char.invite_item].jump_page), [], 'a new jump_page needs JUMP_PAGES');
});

test('shop prices match the shop data', () => {
    const goods = Object.values(read('island_shop_goods'))
        .flatMap(good => (Array.isArray(good.items) ? good.items : []).filter(([type]) => type === 44)
            .map(([, id]) => [String(id), good.resource_consume[1], good.resource_consume[2]]));
    assert.deepEqual(ofType('shop', 'seasonShop').map(([id, { price }]) => [id, 1, price]).sort(), goods.sort());
});

test('quests, techs and achievements really grant the character', () => {
    const quests = read('tasks');
    for (const [id, { quest, note }] of ofType('quest')) {
        assert.equal(quests[quest].name, note);
        assert.ok(quests[quest].reward_show.some(([type, reward]) => (type === 44 && reward === Number(id))
            || (type === 41 && reward === byId.get(id).invite_item)), note);
    }

    const techs = Object.values(read('technology'));
    for (const [id, { note, price }] of ofType('tech')) {
        const tech = techs.find(({ tech_name, tech_desc }) => tech_name.trim() === '인증 추가' && tech_desc.startsWith(byId.get(id).name));
        assert.deepEqual([`아일랜드 레벨 ${tech.island_level}`, tech.formula_id.cost], [note, [[1, price]]]);
    }

    const stages = read('achievements').series.flatMap(series => series.stages).filter(stage => stage.award?.kind === 'invitation');
    assert.deepEqual(ofType('achievement').map(([id, { note }]) => [byId.get(id).name, note]).sort(),
        stages.map(stage => [stage.award.name, stage.correct_text ?? stage.text]).sort());
});

test('a season source is open only while its season runs', () => {
    const at = (id, iso) => characterSource(byId.get(id), items, seasons, Date.parse(iso));
    assert.deepEqual(ofType('star', 'seasonShop').filter(([, { season }]) => !Array.isArray(seasons[season]?.time)), []);
    assert.equal(at('30312', '2026-03-01T00:00:00Z').status.label, '진행중');
    assert.equal(at('30312', '2026-06-01T00:00:00Z').status.label, '종료');
    assert.equal(at('30312', '2026-06-01T00:00:00Z').note, '시즌Ⅱ');
    assert.equal(at('10517', '2026-06-01T00:00:00Z').status, null);
    assert.equal(at('1', '2026-06-01T00:00:00Z'), null);
});

test('a character missing from the table still gets the type from the game', () => {
    const char = { id: 5, invite_item: 9 };
    assert.equal(characterSource(char, { 9: { jump_page: [['별빛상', []]] } }, seasons, 0).name, '별빛상');
});

test('filter by source and by name, with or without spaces', () => {
    const list = characters.map(char => ({ ...char, source: characterSource(char, items, seasons, 0) }));
    assert.equal(filterCharacters(list).length, characters.length);
    assert.equal(filterCharacters(list, { source: 'star' }).length, ofType('star').length);
    assert.deepEqual(filterCharacters(list, { query: '윌리엄d포터' }).map(char => char.id), [10110]);
});

test('stats, limit breaks and ranks', () => {
    assert.deepEqual([1, 10, 11, 41, 50].map(limitBreakAt), [0, 0, 1, 4, 4]);
    assert.deepEqual([1, 10, 11, 50].map(level => statAt(23, [2, 2.5, 2.5, 3, 4], level)), [25, 43, 45, 163]);
    const char = { power: 100, upgrade_power: [0, 10, 10, 10, 20], extra_max: [[3, [137, 300]]] };
    assert.deepEqual([1, 11, 50].map(level => powerAt(char, level)), [100, 110, 150]);
    assert.deepEqual([0, 1, 2].map(step => enhancementBonus(char, 3, step)), [0, 137, 300]);
    const ranks = read('island_chara_att');
    assert.deepEqual([0, 25, 199, 320, 500].map(value => rankOf(value, ranks)), ['E', 'D', 'A', 'SS', 'SSS']);
});
