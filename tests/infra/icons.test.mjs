/** Layout.astro loads only the icons listed in these two files; an unlisted one shows as text or a blank box. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sources } from '../../scripts/sync-icons.mjs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const files = sources();
/** 'name (file)' for each match of `pattern` whose name is not in `listed`. */
const missing = (pattern, listed) => files.flatMap(([file, text]) => [...text.matchAll(pattern)]
    .filter(([, name]) => !listed.has(name)).map(([, name]) => `${name} (${file})`));

test('every Material Symbols icon is in the loaded subset (npm run data:icons)', () => {
    const listed = new Set(JSON.parse(read('src/data/material_icons.json')));
    const used = /material-symbols-outlined[^>]*>\s*([a-z0-9_]+)\s*<|createMaterialIcon\(\s*'([a-z0-9_]+)'|\bicon:\s*['"]([a-z0-9_]+)['"]/g;
    const names = files.flatMap(([file, text]) => [...text.matchAll(used)].map((m) => [m[1] ?? m[2] ?? m[3], file]));
    assert.ok(names.length > 300, `${names.length} icon uses found`);
    assert.deepEqual(names.filter(([name]) => !listed.has(name)), []);
});

test('every Font Awesome glyph is in the frozen subset (use Material Symbols for new icons)', () => {
    const listed = new Set([...read('src/styles/icons.fa.css').matchAll(/\.fa-([a-z0-9-]+)::before/g)].map((m) => m[1]));
    assert.deepEqual(missing(/\bfa[srb] fa-([a-z0-9]+(?:-[a-z0-9]+)*)(?![a-z0-9-])/g, listed), []);
    assert.deepEqual(missing(/\bfa-solid fa-([a-z0-9-]+)/g, listed), []);
});
