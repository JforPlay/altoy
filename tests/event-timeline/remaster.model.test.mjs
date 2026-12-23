/**
 * remaster.model.test.mjs
 * Pure helpers for the 선택 복각 view (public/js/event-timeline.remaster.model.js).
 * Notes and origins attach by ID or exact name — never fuzzy.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    itemKey,
    windowState,
    formatWindow,
    firstWindowLabel,
    findOrigin,
    sortBanners,
    parseEquipAliases,
    bannerMatches,
    findOrphanNotes,
    summarizeOthers,
    equipFramePath
} from '../../public/js/event-timeline.remaster.model.js';
import { normalizeRomanNumerals } from '../../public/js/utils.js';

const WINDOWS = [
    { id: 1, start: '2026-10-22T00:00', end: '2026-10-29T12:00' },
    { id: 2, start: '2026-12-17T00:00', end: '2026-12-24T12:00' }
];

test('itemKey', () => {
    assert.equal(itemKey({ kind: 'ship', id: 20516 }), 'ship:20516');
});

test('windowState: inside, after, before', () => {
    assert.deepEqual(windowState(WINDOWS, new Date(2026, 11, 20)), { window: WINDOWS[1], active: true });
    assert.deepEqual(windowState(WINDOWS, new Date(2026, 10, 1)), { window: WINDOWS[0], active: false });
    assert.equal(windowState(WINDOWS, new Date(2026, 9, 1)), null);
});

test('formatWindow / firstWindowLabel', () => {
    assert.equal(formatWindow(WINDOWS[1]), '12/17 ~ 12/24 12:00');
    assert.equal(firstWindowLabel({ firstWindow: 1 }, WINDOWS), '2026. 10. 22 추가');
    assert.equal(firstWindowLabel({ firstWindow: 2 }, WINDOWS), '2026. 12. 17 추가');
    assert.equal(firstWindowLabel({ firstWindow: null }, WINDOWS), '');
});

test('findOrigin: exact 신규 only, lowest ID, never fuzzy', () => {
    const ev = [
        { ID: '412', 이벤트명: '높은 탑의 장미', 복각여부: '복각' },
        { ID: '403', 이벤트명: '높은 탑의 장미', 복각여부: '신규' },
        { ID: '368', 이벤트명: '깨워라, 창홍의 바람', 복각여부: '신규' }
    ];
    assert.equal(findOrigin('높은 탑의 장미', ev).ID, '403');
    assert.equal(findOrigin('깨워라 창홍의 바람', ev), null);
    assert.equal(findOrigin('없는 이벤트', ev), null);
});

test('sortBanners: by id, which is oldest original first', () => {
    const input = [{ id: 9, added: '2026-12-03' }, { id: 3, added: '2026-10-08' }, { id: 2, added: '2026-10-08' }];
    assert.deepEqual(sortBanners(input).map(b => b.id), [2, 3, 9]);
    assert.deepEqual(input.map(b => b.id), [9, 3, 2], 'input not mutated');
});

test('parseEquipAliases', () => {
    const m = parseEquipAliases({ entries: { 24400: { alias: '라이온포' }, 45160: { alias: '4금자성改, 사금' }, 1: { alias: '' } } });
    assert.deepEqual(m.get('45160'), ['4금자성改', '사금']);
    assert.deepEqual(m.get('24400'), ['라이온포']);
    assert.equal(m.has('1'), false);
    assert.equal(parseEquipAliases(null).size, 0);
});

test('bannerMatches: name, ship, gear, alias, notes', () => {
    const banner = {
        name: '높은 탑의 장미',
        rewards: [
            { kind: 'ship', id: 20516, name: '라이온' },
            { kind: 'equip', id: 24400, name: '시제형 406mm 3연장포 Mk.II' }
        ]
    };
    const ctx = {
        notes: { name: '높은 탑의 장미', lines: ['메모 줄'], items: { 'ship:20516': { name: '라이온', lines: ['탄막 좋음'] } } },
        aliases: new Map([['24400', ['라이온포']]])
    };
    // Queries arrive the way the page builds them: normalizeRomanNumerals(raw).toLowerCase().
    const mk = normalizeRomanNumerals('Mk.II').toLowerCase();
    for (const q of ['', '높은 탑', '라이온', '라이온포', mk, '탄막', '메모']) {
        assert.equal(bannerMatches(banner, q, ctx), true, q);
    }
    assert.equal(bannerMatches(banner, '없는말', ctx), false);
    assert.equal(bannerMatches(banner, '라이온포', { notes: undefined, aliases: new Map() }), false);
});

test('findOrphanNotes', () => {
    const notes = {
        timelineRows: ['510', '999'],
        banners: {
            6: { items: { 'ship:20516': { lines: ['x'] }, 'equip:1': { lines: ['y'] } } },
            42: { lines: ['z'] }
        }
    };
    const data = { banners: [{ id: 6, rewards: [{ kind: 'ship', id: 20516 }] }] };
    const msgs = findOrphanNotes(notes, data, [{ ID: '510' }]);
    assert.equal(msgs.length, 3);
    for (const needle of ['999', 'equip:1', '42']) {
        assert.ok(msgs.some(m => m.includes(needle)), needle);
    }
    assert.deepEqual(findOrphanNotes({ timelineRows: ['510'], banners: {} }, data, [{ ID: '510' }]), []);
});

test('findOrphanNotes: hand-edit shape mistakes are reported, not dropped', () => {
    const data = { banners: [{ id: 6, rewards: [{ kind: 'ship', id: 20516 }] }] };
    const events = [{ ID: '510' }];
    const cases = {
        'item value is a string': { timelineRows: [], banners: { 6: { items: { 'ship:20516': '좋은 탄막' } } } },
        'item value is a bare array': { timelineRows: [], banners: { 6: { items: { 'ship:20516': ['좋은 탄막'] } } } },
        'item lines is a string': { timelineRows: [], banners: { 6: { items: { 'ship:20516': { lines: '좋은' } } } } },
        'item key typo': { timelineRows: [], banners: { 6: { items: { 'ship:20516': { line: ['좋은'] } } } } },
        'name label is not a string': { timelineRows: [], banners: { 6: { name: 6 } } },
        'lines is a string': { timelineRows: [], banners: { 6: { lines: '메모' } } },
        'lines holds a non-string': { timelineRows: [], banners: { 6: { lines: [3] } } },
        'unknown entry key (typo)': { timelineRows: [], banners: { 6: { line: ['메모'] } } },
        'timelineRows is not an array': { timelineRows: '510', banners: {} }
    };
    for (const [label, notes] of Object.entries(cases)) {
        assert.equal(findOrphanNotes(notes, data, events).length, 1, label);
    }
    const scaffold = { timelineRows: [], banners: { 6: {
        name: '높은 탑의 장미', lines: [], items: { 'ship:20516': { name: '라이온', lines: [] } } } } };
    assert.deepEqual(findOrphanNotes(scaffold, data, events), [], 'an untouched scaffold is valid');
});

test('equipFramePath: the equip viewer\'s weaponframes background per rarity', () => {
    assert.equal(equipFramePath('UR'), 'weaponframes/bg5.webp');
    assert.equal(equipFramePath('SSR'), 'weaponframes/bg4.webp');
    assert.equal(equipFramePath('SR'), 'weaponframes/bg3.webp');
    assert.equal(equipFramePath('R'), 'weaponframes/bg2.webp');
    assert.equal(equipFramePath('N'), 'weaponframes/bg1.webp');
    assert.equal(equipFramePath(undefined), null);
});

test('summarizeOthers: grouped in label order, other last', () => {
    const out = summarizeOthers([
        { kind: 'other', type: 99, id: 1, name: 'a' },
        { kind: 'ship', id: 2 },
        { kind: 'frame', id: 3, name: 'f' },
        { kind: 'equipSkin', id: 4, name: 's' },
        { kind: 'equip', id: 6, name: 'e' },
        { kind: 'equipSkin', id: 5, name: 't' }
    ]);
    assert.deepEqual(out.map(g => [g.kind, g.label, g.items.length]),
        [['equipSkin', '장비 스킨', 2], ['frame', '프레임', 1], ['other', '기타', 1]]);
});
