/**
 * Tests for scripts/scaffold-remaster-notes.mjs: it lays out an empty `[]` slot
 * for every 선택 복각 banner and reward so notes can be typed straight in, and it
 * never loses text already written. main() is CLI-guarded and never runs on import.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scaffoldRemasterNotes, formatRemasterNotes } from '../../scripts/scaffold-remaster-notes.mjs';

const DATA = {
    banners: [
        { id: 9, name: '창공에 울리는 소리', rewards: [{ kind: 'ship', id: 1, name: '렉싱턴II' }] },
        {
            id: 6, name: '높은 탑의 장미', rewards: [
                { kind: 'ship', id: 20516, name: '라이온' },
                { kind: 'equipSkin', id: 300, name: '바다 쿠션탄' },
                { kind: 'equip', id: 24400, name: '시제형 406mm 3연장포 Mk.II' }
            ]
        }
    ]
};

test('a [] slot per banner and per 함순이 / 장비 (no slots for skins etc.), banners by id', () => {
    const stale = { timelineRows: ['510'], banners: { 6: { items: { 'equipSkin:300': { name: '바다 쿠션탄', lines: [] } } } } };
    const out = scaffoldRemasterNotes(stale, DATA);
    assert.deepEqual(out.timelineRows, ['510']);
    assert.deepEqual(Object.keys(out.banners), ['6', '9']);
    assert.deepEqual(out.banners[6], {
        name: '높은 탑의 장미',
        lines: [],
        items: {
            'ship:20516': { name: '라이온', lines: [] },
            'equip:24400': { name: '시제형 406mm 3연장포 Mk.II', lines: [] }
        }
    });
});

test('written lines survive; stale name labels are refreshed', () => {
    const notes = {
        timelineRows: [],
        banners: { 6: { name: '옛 이름', lines: ['배너 메모'], items: {
            'ship:20516': { name: '?', lines: ['탄막 좋음'] },
            'equipSkin:300': { name: '바다 쿠션탄', lines: ['스킨 메모'] }
        } } }
    };
    const out = scaffoldRemasterNotes(notes, DATA);
    assert.deepEqual(out.banners[6].items['equipSkin:300'].lines, ['스킨 메모'], 'a written skin note is kept');
    assert.equal(out.banners[6].name, '높은 탑의 장미');
    assert.deepEqual(out.banners[6].lines, ['배너 메모']);
    assert.deepEqual(out.banners[6].items['ship:20516'], { name: '라이온', lines: ['탄막 좋음'] });
});

test('orphans: empty ones are dropped, ones holding text are kept for the integrity test to flag', () => {
    const notes = {
        timelineRows: [],
        banners: {
            6: { items: { 'ship:777': { name: 'gone', lines: [] }, 'ship:888': { name: 'gone2', lines: ['keep me'] } } },
            42: { name: 'removed', lines: [], items: {} },
            43: { name: 'removed2', lines: ['keep me too'], items: {} }
        }
    };
    const out = scaffoldRemasterNotes(notes, DATA);
    assert.equal(out.banners[6].items['ship:777'], undefined);
    assert.deepEqual(out.banners[6].items['ship:888'].lines, ['keep me']);
    assert.equal(out.banners[42], undefined);
    assert.deepEqual(out.banners[43].lines, ['keep me too']);
});

test('hand-edit slips are carried over, never wiped (the integrity test flags them)', () => {
    const notes = {
        timelineRows: [],
        banners: { 6: { line: ['오타 메모'], items: { 'ship:20516': ['옛 형식 메모'], 'equip:24400': { name: 'x', lines: [], memo: '오타' } } } }
    };
    const out = scaffoldRemasterNotes(notes, DATA);
    assert.deepEqual(out.banners[6].line, ['오타 메모']);
    assert.deepEqual(out.banners[6].items['ship:20516'].lines, ['옛 형식 메모']);
    assert.equal(out.banners[6].items['equip:24400'].memo, '오타');
    assert.deepEqual(JSON.parse(formatRemasterNotes(out)), out);
});

test('format: valid JSON, one line per item, round-trips', () => {
    const notes = scaffoldRemasterNotes({ timelineRows: ['510', '521'], banners: {} }, DATA);
    const text = formatRemasterNotes(notes);
    assert.deepEqual(JSON.parse(text), notes);
    assert.ok(text.includes('"ship:20516": { "name": "라이온", "lines": [] }'), 'item on one line');
    assert.ok(text.endsWith('}\n'));
    const filled = { timelineRows: ['510', '521'], banners: { 6: { name: 'x', lines: ['a', 'b'], items: {} } } };
    assert.ok(formatRemasterNotes(filled).includes('"lines": ["a", "b"]'), 'hand-typed spacing, so re-runs make no diff');
    assert.ok(formatRemasterNotes(filled).includes('"timelineRows": ["510", "521"]'));
});
