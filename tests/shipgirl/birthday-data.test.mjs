import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const load = (p) => JSON.parse(readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8'));

test('every birthday row links to the 함순이 its icon shows', () => {
    const ships = new Set(load('public/data/ship_info_lite.json').map((s) => String(s.gid)));
    let checked = 0;
    for (const row of load('src/data/shipgirl_birthday_data.json')) {
        const iconGid = String(row.icon || '').match(/skin_icon\/(\d+)\d\.webp/)?.[1];
        if (!iconGid || !ships.has(iconGid)) continue;
        assert.equal(String(row.group_id), iconGid, `row ${row.ID} (${row['룽섭 이름']})`);
        checked++;
    }
    assert.ok(checked > 600, `only ${checked} rows checked`);
});
