/**
 * recap.model.test.mjs
 * 한해 돌아보기's DOM-free model (public/js/skin/recap.model.js) against the committed,
 * frozen 2026 snapshot: poll questions and codes, pick rules, stored-pick hygiene,
 * the Google Forms pre-fill link, search/facets and the month timeline.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    tier, RECAP_YEARS, pickYear, prepare, optionText, FACETS, filterItems, groupTimeline,
    parsePicks, cleanPicks, togglePick, prefillUrl, parseFormLink, weekday, missingRequired,
    RESULT_YEARS, rankResults, factionVotes, characterVotes, kstStamp, scaleAverage,
} from '../../public/js/skin/recap.model.js';

const DATA = JSON.parse(readFileSync(new URL('../../src/data/recap/recap_2026.json', import.meta.url), 'utf8'));
const P = prepare(DATA);
const code = (c) => P.byCode.get(c);
const emptyState = (over = {}) => ({ q: '', kind: 'all', sel: Object.fromEntries(FACETS.map((f) => [f.key, new Set()])), ...over });

test('tier: highest motion tag wins; ships have none', () => {
    assert.equal(tier({ kind: 'skin', tags: ['L2D', '듀얼'] }), '듀얼');
    assert.equal(tier({ kind: 'skin', tags: ['L2D', 'L2D+'] }), 'L2D+');
    assert.equal(tier({ kind: 'skin', tags: ['배경', 'L2D'] }), 'L2D');
    assert.equal(tier({ kind: 'skin', tags: ['쁘띠모션'] }), '쁘띠모션');
    // ship_skin_template tag 7 (WITH_SPINE_PLUS): a richer 쁘띠모션, above the plain one.
    assert.equal(tier({ kind: 'skin', tags: ['배경', '특수 쁘띠모션'] }), '특수 쁘띠모션');
    assert.equal(tier({ kind: 'skin', tags: [] }), '일반');
    assert.equal(tier({ kind: 'ship' }), null);
});

test('prepare: the frozen 2026 questions, codes and option text', () => {
    assert.deepEqual(P.questions.map((q) => `${q.key}:${q.items.length}`),
        ['U:9', 'S:46', 'M:13', 'C:10', 'L:38', 'P:45', 'N:38', 'F:21', 'K:11']);
    assert.equal(code('U01').name, '윌리엄 D 포터');
    assert.equal(optionText(code('L02')), 'L02 렉싱턴Ⅱ · 사근사근한 메이드');
    const codes = P.questions.flatMap((q) => q.items.map((it) => it.num));
    assert.equal(new Set(codes).size, codes.length, 'codes are unique');
    for (const q of P.questions) for (const it of q.items) assert.equal(it.num[0], q.key);
    assert.ok(P.items.every((it) => it.type !== '개조'), '개조 skins are not on the page');
});

test('questions: collab 함순이 and skins get their own questions; 특수 쁘띠모션 sits with 쁘띠모션', () => {
    const q = Object.fromEntries(P.questions.map((x) => [x.key, x]));
    const collab = new Set(['DOAXVV', '니어 오토마타', '2.5차원의 유혹']);
    assert.ok(q.C.items.every((it) => it.kind === 'ship' && collab.has(it.faction)));
    assert.ok(q.K.items.every((it) => it.kind === 'skin' && collab.has(it.faction)));
    for (const k of ['U', 'M', 'S', 'L', 'P', 'N', 'F']) assert.ok(q[k].items.every((it) => !collab.has(it.faction)), k);
    // The game's 특수 쁘띠모션 skins (tag 7), e.g. 클레오파트라 and 아로망슈, were in 일반 under the old label.
    const plus = q.P.items.filter((it) => tier(it) === '특수 쁘띠모션').map((it) => it.char);
    assert.equal(plus.length, 12);
    assert.ok(plus.includes('클레오파트라') && plus.includes('아로망슈'));
    assert.ok(q.N.items.every((it) => tier(it) === '일반'));
});

test('snapshot: +3000-block skin ids resolve to their real 함순이 (ship_group), not id/10', () => {
    const z23 = P.items.find((it) => it.id === '431234');
    assert.equal(z23.gid, 40123);
    assert.equal(z23.faction, '메탈 블러드');
    assert.ok(P.items.filter((it) => it.kind === 'skin').every((it) => it.faction !== '기타'));
});

test('required: the questions the live form requires, and which of them are still empty', () => {
    assert.deepEqual(P.questions.filter((q) => q.required).map((q) => q.key), ['S', 'L', 'P', 'N']);
    assert.deepEqual(missingRequired(['U03'], P).map((q) => q.key), ['S', 'L', 'P', 'N']);
    assert.deepEqual(missingRequired(['S29', 'L02', 'P01'], P).map((q) => q.key), ['N']);
    assert.deepEqual(missingRequired(['S29', 'L02', 'P01', 'N01'], P), []);
});

test('togglePick: a full question refuses; a picked code toggles off', () => {
    assert.equal(P.questions.find((q) => q.key === 'U').pick, 3);
    assert.deepEqual(togglePick(['U03', 'U08'], code('U01'), P), { codes: ['U03', 'U08', 'U01'], refused: false });
    const full = togglePick(['U03', 'U08', 'U01'], code('U02'), P);
    assert.deepEqual(full, { codes: ['U03', 'U08', 'U01'], refused: true });
    assert.deepEqual(togglePick(['U03', 'U08'], code('U03'), P), { codes: ['U08'], refused: false });
    assert.deepEqual(togglePick(['U03'], code('L02'), P), { codes: ['U03', 'L02'], refused: false });
});

test('cleanPicks: drops unknown and duplicate codes, keeps each question to its limit', () => {
    assert.deepEqual(cleanPicks(['U03', 'U08', 'U09', 'U01', 'ZZ9', 'U03'], P), ['U03', 'U08', 'U09']);
    assert.deepEqual(cleanPicks(['L02', 'M01'], P), ['L02', 'M01']);
});

test('parsePicks: anything malformed reads as no picks', () => {
    assert.deepEqual(parsePicks(null), {});
    assert.deepEqual(parsePicks([]), {});
    assert.deepEqual(parsePicks('x'), {});
    assert.deepEqual(parsePicks({ 2026: ['U03', 5, 'x'], 2027: 'U01' }), { 2026: ['U03'] });
});

test('pickYear: unknown or missing years land on the latest', () => {
    const latest = Math.max(...RECAP_YEARS);
    assert.equal(pickYear('1999'), latest);
    assert.equal(pickYear(null), latest);
    assert.equal(pickYear('abc'), latest);
    assert.equal(pickYear('2026'), 2026);
});

test('prefillUrl: one param per ticked option, questions the form lacks are skipped', () => {
    const form = { url: 'https://docs.google.com/forms/d/e/X/viewform', entries: { U: 'entry.1', L: 'entry.2' } };
    const u = new URL(prefillUrl(form, ['U03', 'U08', 'L02', 'M01'], P));
    assert.equal(`${u.origin}${u.pathname}`, form.url);
    assert.equal(u.searchParams.get('usp'), 'pp_url');
    assert.deepEqual(u.searchParams.getAll('entry.1'), [optionText(code('U03')), optionText(code('U08'))]);
    assert.deepEqual(u.searchParams.getAll('entry.2'), ['L02 렉싱턴Ⅱ · 사근사근한 메이드']);
    assert.equal([...u.searchParams.keys()].length, 4);
});

test('parseFormLink: a 양식 미리 작성 link maps question letters to entry ids', () => {
    const link = 'https://docs.google.com/forms/d/e/1FAIpQLScVMPXGHkrb4jXFKD4PeGSMioAsEZ3dpoMSXyfarKawy1O5kQ/viewform?usp=pp_url&entry.635052373=U01+%EC%9C%8C%EB%A6%AC%EC%97%84+D+%ED%8F%AC%ED%84%B0&entry.99=그냥+답';
    assert.deepEqual(parseFormLink(link), {
        url: 'https://docs.google.com/forms/d/e/1FAIpQLScVMPXGHkrb4jXFKD4PeGSMioAsEZ3dpoMSXyfarKawy1O5kQ/viewform',
        entries: { U: 'entry.635052373' },
    });
    assert.equal(parseFormLink('https://docs.google.com/forms/d/e/1FAIpQLScVMPXGHkrb4jXFKD4PeGSMioAsEZ3dpoMSXyfarKawy1O5kQ/viewform?usp=publish-editor'), null);
    assert.equal(parseFormLink('https://example.com/forms/x?entry.1=U01+a'), null);
    assert.equal(parseFormLink('not a url'), null);
});

test('filterItems: search ignores II/Ⅱ spelling; facet counts ignore their own selection', () => {
    const hit = filterItems(P, emptyState({ q: '렉싱턴II' })).items;
    assert.ok(hit.some((it) => it.kind === 'ship' && it.name === '렉싱턴Ⅱ'));
    const base = filterItems(P, emptyState());
    const ur = filterItems(P, emptyState({ sel: { ...emptyState().sel, rarity: new Set(['UR']) } }));
    assert.equal(ur.counts.rarity.get('SSR'), base.counts.rarity.get('SSR'));
    assert.ok(ur.items.every((it) => it.rarity === 'UR'));
    assert.ok(ur.items.length < base.items.length);
});

test('filterItems: search ignores letter case and numeral form (mobile keyboards type lower case)', () => {
    for (const q of ['렉싱턴ii', '렉싱턴Ⅱ', '렉싱턴II']) {
        assert.ok(filterItems(P, emptyState({ q })).items.some((it) => it.kind === 'ship' && it.name === '렉싱턴Ⅱ'), q);
    }
    const vow = filterItems(P, emptyState({ q: 'vow' })).items;
    assert.ok(vow.length > 0 && vow.length < P.items.length);
});

test('weekday: a release date reads the same day in every time zone', () => {
    assert.equal(weekday('2025-12-31'), '수');
    assert.equal(weekday('2026-12-10'), '목');
});

test('filterItems: a skin-only facet hides 함순이', () => {
    const r = filterItems(P, emptyState({ sel: { ...emptyState().sel, tier: new Set(['듀얼']) } }));
    assert.ok(r.items.length > 0);
    assert.ok(r.items.every((it) => it.kind === 'skin' && tier(it) === '듀얼'));
});

test('groupTimeline: months keyed by year, 25년 12월 apart from 26년 12월', () => {
    const groups = groupTimeline(P.items, P);
    assert.equal(groups[0].ym, '2025-12');
    assert.ok(groups.some((g) => g.ym === '2026-12'));
    const day = groups[0].days[0];
    assert.equal(day.date, '2025-12-31');
    assert.ok(day.ships.some((s) => s.name === '렉싱턴Ⅱ'));
    assert.ok(day.events.length > 0);
});

// Results: a hand-made totals object over the real snapshot (the committed results file changes on
// every refresh, so tests never read it).
const RES = {
    responses: 10,
    questions: {
        U: { voters: 7, votes: { U03: 5, U08: 5, U01: 2 } },
        P: { voters: 4, votes: { P34: 3, P30: 1 } },
        S: { voters: 3, votes: { S33: 2 } },
    },
};

test('rankResults: every candidate in form order of questions, ties share a rank, share = votes / that question\'s voters', () => {
    // published totals only ever belong to a year that has a snapshot (empty until a poll closes)
    assert.ok(RESULT_YEARS.every((y) => RECAP_YEARS.includes(y)));
    const r = rankResults(P, RES);
    assert.deepEqual(r.map((x) => x.q.key), P.questions.map((q) => q.key));
    const u = r.find((x) => x.q.key === 'U');
    assert.equal(u.rows.length, 9);
    assert.deepEqual(u.rows.slice(0, 4).map((x) => [x.it.num, x.votes, x.rank]), [['U03', 5, 1], ['U08', 5, 1], ['U01', 2, 3], ['U02', 0, 4]]);
    assert.equal(u.rows[0].share, 5 / 7);
    assert.equal(u.voters, 7);
    const m = r.find((x) => x.q.key === 'M');
    assert.ok(m.voters === 0 && m.rows.every((x) => x.votes === 0 && x.share === 0 && x.rank === 1));
});

test('characterVotes: a 함순이\'s ship votes and her skins\' votes add up (by ship group, not name)', () => {
    const c = characterVotes(P, RES);
    assert.deepEqual(c.slice(0, 3).map((x) => [x.name, x.ship, x.skin, x.total]), [['타이거', 5, 3, 8], ['모스크바', 5, 0, 5], ['빅스버그', 2, 1, 3]]);
    assert.deepEqual(c.slice(0, 3).map((x) => x.rank), [1, 2, 3]);
    assert.ok(c.every((x) => x.total > 0 && x.img));
});

test('factionVotes: candidate votes summed per faction, largest first', () => {
    assert.deepEqual(factionVotes(P, RES).slice(0, 3), [['로열 네이비', 8], ['노스 유니온', 5], ['이글 유니온', 5]]);
});

test('kstStamp: the results update time in Korean time, M/D HH:MM', () => {
    assert.equal(kstStamp('2026-12-16T00:04:25.695Z'), '12/16 09:04');
    assert.equal(kstStamp('2026-12-31T15:30:00Z'), '1/1 00:30');
});

test('scaleAverage: the mean of a 1–5 rating question; null with no answers', () => {
    const q = (ns) => ({ options: ns.map((n, i) => ({ label: String(i + 1), n })) });
    assert.equal(scaleAverage(q([0, 0, 1, 0, 1])), 4);
    assert.equal(scaleAverage(q([1, 0, 0, 0, 0])), 1);
    assert.equal(scaleAverage(q([0, 0, 0, 0, 0])), null);
});
