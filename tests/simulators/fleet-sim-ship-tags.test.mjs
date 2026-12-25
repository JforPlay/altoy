import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { UNEVALUABLE_SHIP_TAGS } from '../../public/js/simulators/fleet-sim.calc.js';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const ships = read('../../public/data/ship_info_data.json');
const passives = read('../../public/data/sim/fleet_sim_passive_skills.json');
const graph = read('../../public/data/sim/fleet_sim_graph.json');

const staticTags = new Set(ships.flatMap((s) => s.tag_list || []));

const stampedTags = new Set(
    [...Object.values(graph.b), ...Object.values(graph.s)]
        .flatMap((n) => n.e)
        .flatMap((e) => ['tag', 'tag_list'].flatMap((k) => {
            const v = e.a?.[k];
            return v == null ? [] : (Array.isArray(v) ? v : [v]).map(String);
        })),
);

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

/**
 * Tags whose ABSENCE is the settled answer: listing them as unevaluable would flip a correct `false` into an
 * incorrect pass.
 */
const SETTLED_ABSENT = new Set(['danyaokuifa']);

test('every tag a passive gate demands is answerable, or listed as one that is not', () => {
    const orphans = [];
    for (const [id, skill] of Object.entries(passives)) {
        const tags = skill.target_ship_tags || [];
        if (!tags.length) continue;
        if (tags.some((t) => staticTags.has(t))) continue;
        if (tags.some((t) => UNEVALUABLE_SHIP_TAGS.has(t))) continue;
        if (tags.every((t) => SETTLED_ABSENT.has(t))) continue;
        orphans.push(`${id} ${JSON.stringify(tags)} (${skill.name || 'unnamed'})`);
    }
    // A new entry here is a live buff about to be silently zeroed. Decide what the tag
    // means before adding it to UNEVALUABLE_SHIP_TAGS — the list is not a mute button.
    assert.deepEqual(orphans, []);
});

test('the unevaluable list stays pinned to what the data still cannot answer', () => {
    assert.deepEqual([...UNEVALUABLE_SHIP_TAGS].sort(), [
        'Bilibili', 'P3_Harmony', 'QE_supplicate', 'dadan', 'danyaochongzu',
        'keluoladuogai', 'noSeydlitz',
    ]);
    for (const tag of UNEVALUABLE_SHIP_TAGS) {
        assert.ok(!staticTags.has(tag), `${tag} is a static roster tag now — drop it from the list`);
    }
    const stamped = [...UNEVALUABLE_SHIP_TAGS].filter((t) => stampedTags.has(t)).sort();
    assert.deepEqual(stamped, ['P3_Harmony', 'QE_supplicate', 'dadan', 'keluoladuogai']);
});

test('the ammo pair is split by which half the data can settle', () => {
    assert.ok(!UNEVALUABLE_SHIP_TAGS.has('danyaokuifa') && SETTLED_ABSENT.has('danyaokuifa'));
    assert.ok(UNEVALUABLE_SHIP_TAGS.has('danyaochongzu'));
    assert.ok(!staticTags.has('danyaokuifa') && !stampedTags.has('danyaokuifa'));
});
