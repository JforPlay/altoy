import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const ships = read('../../public/data/ship_info_data.json');
const passives = read('../../public/data/sim/fleet_sim_passive_skills.json');
const equips = Object.values(read('../../public/data/equip/equip_data_full.json'));
const spWeapons = Object.values(read('../../public/data/sim/spweapon_data.json').weapons);
/** Every skill a ship, a piece of gear or a 특수장비 brings in; the rest of the file is inner steps. */
const live = new Set([
    ...ships.flatMap((s) => Object.keys(s.skill || {})),
    ...equips.flatMap((e) => (e.levels || []).flatMap((l) => (l.skill_id || []).map(([id]) => id))),
    ...spWeapons.flatMap((w) => [w.effect_id, ...(w.skill_upgrade || []).map(([, id]) => id)]),
].map(String));

const staticTags = new Set(ships.flatMap((s) => s.tag_list || []));

test('the pipeline still emits tag_list, and it covers the roster', () => {
    // A floor: new ships need no edit here.
    assert.ok(ships.length >= 907, `roster shrank to ${ships.length}`);
    // 52 ships genuinely have none (셀리미예's ship_data_statistics tag_list is [] on every rung); a pipeline
    // that dropped the field reads 907.
    const without = ships.filter((s) => !(s.tag_list || []).length).length;
    assert.equal(without, 52);
    for (const name of ['Z-Class', 'Special Type', 'Fletcher-Class', 'Anshan-Class']) {
        assert.ok(staticTags.has(name), `class tag missing from the roster: ${name}`);
    }
});

// 9 ships vary their tags by limit break: the base sid would give 나토리 FullBurst1 where the graph wants
// FullBurst2, the tag that lets her 17130 fire at all.
test('tag_list is read from the MLB stat record', () => {
    const natori = ships.find((s) => s.name === '나토리');
    assert.ok(natori.tag_list.includes('FullBurst2'), JSON.stringify(natori.tag_list));
});

/** Tags the passives hand out themselves: 열정의 μ티켓, 볼가. */
const givenTags = new Set(Object.values(passives).flatMap((s) => Object.values(s.levels).flat())
    .filter((r) => r.attr === 'tag').map((r) => String(r.value)));

test('a buff for ships with a tag can reach somebody, or is known to reach nobody', () => {
    const NOBODY = new Set(['danyaokuifa']);        // out of ammo: a sortie starts full
    const orphans = Object.entries(passives).filter(([key]) => live.has(key)).flatMap(([id, skill]) =>
        Object.values(skill.levels).flat().map((r) => r.tags || (r.target === 'self' ? [] : skill.target_ship_tags) || [])
            .filter((tags) => tags.length && !tags.some((t) => staticTags.has(t) || givenTags.has(t) || NOBODY.has(t)))
            .map((tags) => `${id} ${tags}`));
    // A new entry here is a live buff about to be silently zeroed.
    assert.deepEqual([...new Set(orphans)], []);
});

test('the conditions on a tag no ship starts with are the reviewed ones', () => {
    // The gate reads these as absent, which is right for the start of a battle: 제공권 and 탄약 are fine (리버풀 has her
    // full-ammo bonus only on a first battle), no smoke (소브라지텔니, 쿠니베르티), no enemy near (프린츠 모리츠, 사이렌지
    // 하루나), 로드니·META's two shadows still stand, BLACK★ROCK SHOOTER has not burst. Nobody in KR has `parallelMG`,
    // so the 사격 통제 gear (6260, 6265) and 가스코뉴(μ장비) shorten one reload, not two.
    const battleOnly = new Set(Object.entries(passives).filter(([key]) => live.has(key))
        .flatMap(([, s]) => Object.values(s.levels).flat())
        .flatMap((r) => (r.gates || []).flat()).flatMap((g) => g.ship_tag_list || []).filter((t) => !staticTags.has(t) && !givenTags.has(String(t))));
    assert.deepEqual([...battleOnly].sort(),
        ['AirDominance_lower', 'BRS_burst', 'LowerShadowDead', 'Moritz-40E', 'SmokeboomVC', 'UpperShadowDead',
            'chuncai_haipa', 'danyaochongzu', 'danyaokuifa', 'parallelMG', 'smokeboom']);
});
