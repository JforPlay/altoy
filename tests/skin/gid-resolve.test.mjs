import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildGidMap, resolveCharByGid, baseGid } from '../../public/js/skin/skin.gid.js';
import { normalizeRomanNumerals } from '../../public/js/utils.js';

const here = dirname(fileURLToPath(import.meta.url));

// Built from the COMMITTED master: skin_voiceline_index.json is git-ignored and does not exist yet when CI
// runs the tests. Mirrors split_skin_data.mjs: group by 함순이 이름, 클뜯 id as clientId.
const master = Object.values(JSON.parse(
    readFileSync(join(here, '../../public/data/skin/skin_voiceline_data.json'), 'utf8')
));
const skinIndex = { characters: {} };
for (const skin of master) {
    const charName = skin['함순이 이름'] || 'Unknown';
    (skinIndex.characters[charName] ??= { skins: [] }).skins.push({ clientId: skin['클뜯 id'] || '' });
}

// Looked up by clientId, so an upstream 럴→랄 spelling correction does not break the test.
function ownerKeyOf(clientId) {
    const hit = Object.entries(skinIndex.characters).find(
        ([, e]) => Array.isArray(e.skins) && e.skins.some(s => Number(s.clientId) === clientId)
    );
    return hit ? normalizeRomanNumerals(hit[0]) : null;
}

test('gid resolves a ship to the character that OWNS that skin id, never a same-prefix variant', () => {
    const map = buildGidMap(skinIndex.characters);

    const baseKey = ownerKeyOf(403010);   // base Admiral Hipper (gid 40301), default skin
    const metaKey = ownerKeyOf(9703050);  // Admiral Hipper·META (gid 970305) — a different ship
    assert.ok(baseKey && metaKey && baseKey !== metaKey, 'fixture sanity: base and META are distinct keys');

    assert.equal(resolveCharByGid(map, 40301), baseKey);
    assert.notEqual(resolveCharByGid(map, 40301), metaKey);
    assert.equal(resolveCharByGid(map, 970305), metaKey);
});

test('gid distinguishes all three Hipper ships (base / μ장비 / META)', () => {
    const map = buildGidMap(skinIndex.characters);
    assert.equal(resolveCharByGid(map, 40301), ownerKeyOf(403010));
    assert.equal(resolveCharByGid(map, 40307), ownerKeyOf(403070));
    assert.equal(resolveCharByGid(map, 970305), ownerKeyOf(9703050));
});

test('unknown / malformed gid returns "" so the caller falls back to name matching', () => {
    const map = buildGidMap(skinIndex.characters);
    assert.equal(resolveCharByGid(map, 99999999), '');
    assert.equal(resolveCharByGid(map, ''), '');
    assert.equal(resolveCharByGid(map, null), '');
    assert.equal(resolveCharByGid(map, undefined), '');
    assert.equal(resolveCharByGid(map, 'not-a-number'), '');
});

test('a gid string (as it arrives from a URL param) resolves the same as the number', () => {
    const map = buildGidMap(skinIndex.characters);
    assert.equal(resolveCharByGid(map, '40301'), resolveCharByGid(map, 40301));
});

test('cross-data invariant: gid resolution never diverges from an exact name match', () => {
    // gid may RESCUE a ship whose name has no exact key (spelling drift), but it must never send an
    // exact-named ship to a different entity.
    const ships = JSON.parse(
        readFileSync(join(here, '../../public/data/ship_info_lite.json'), 'utf8')
    );
    const exactKeys = new Set(
        Object.keys(skinIndex.characters).map(n => normalizeRomanNumerals(n)).filter(Boolean)
    );
    const map = buildGidMap(skinIndex.characters);

    const diverged = [];
    for (const s of ships) {
        const name = String(s.name ?? '').trim();         // viewer matches raw name vs normalized keys
        const exact = exactKeys.has(name) ? name : '';
        const byGid = resolveCharByGid(map, s.gid);
        if (exact && byGid && exact !== byGid) {
            diverged.push(`"${s.name}" gid=${s.gid}: name→"${exact}" vs gid→"${byGid}"`);
        }
    }
    assert.deepEqual(diverged, [], `gid diverged from exact name:\n  ${diverged.join('\n  ')}`);
});

test('baseGid reads the base skin, not an alt skin 30000 above it', () => {
    // 엔터프라이즈: base 107060, alt-block skin 137061 (floor/10 = 13706, no such ship)
    assert.equal(baseGid([137061, 107060, 107063]), 10706);
    assert.equal(baseGid(['107061']), 10706);   // index clientIds may arrive as strings
    assert.equal(baseGid([]), null);
    assert.equal(baseGid(['', null]), null);
});
