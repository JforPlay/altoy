/** map_chapters.json must hold everything the map viewer reads from the full file. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { UNREAD, slimChapters } from '../../scripts/split_map_data.mjs';
import { calcClearEstimate } from '../../public/js/map/map.detail.js';

const url = (path) => new URL(`../../public/${path}`, import.meta.url);
const full = JSON.parse(readFileSync(url('data/maps/map_data_full.json'), 'utf8'));

test('the slim map file gives the same clear estimate for every chapter', () => {
    const slim = slimChapters(full);
    assert.deepEqual(Object.keys(slim), Object.keys(full));
    for (const id of Object.keys(full)) {
        assert.deepEqual(calcClearEstimate(slim[id]), calcClearEstimate(full[id]), id);
        assert.deepEqual(slim[id].grids, full[id].grids);
        assert.deepEqual(slim[id].item_drops, full[id].item_drops);
    }
});

test('no map module reads a field the split drops', () => {
    for (const file of readdirSync(url('js/map/')).filter((f) => f.endsWith('.js'))) {
        const code = readFileSync(url(`js/map/${file}`), 'utf8');
        assert.deepEqual([...UNREAD].filter((field) => new RegExp(`\\b${field}\\b`).test(code)), [], file);
    }
});
