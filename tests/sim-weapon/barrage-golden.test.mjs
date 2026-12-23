// The weapon sim against the game's own code. barrage-golden.json holds what the KR Lua did with a varied
// set of skill weapons (launch, flight and end of every shell), config rows included. The full run over
// every skill needs the Lua and lives in dev/barrage-audit; regenerate this file with its golden.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareShells, createHarness, parseShell } from './barrage-harness.mjs';

const { cases, ...data } = JSON.parse(readFileSync(new URL('./barrage-golden.json', import.meta.url), 'utf8'));
const run = await createHarness({ ...data, random: 0.5 });

for (const c of cases) {
    test(`${c.name} ${c.w}: every shell flies as in the game and points where it moves`, async () => {
        const { shells, drawing } = await run(c);
        const { kinds, pairs } = compareShells(c.game.map(parseShell), shells);
        const worst = pairs.find(([, , diff]) => diff.length);
        assert.deepEqual([...kinds], [], worst && `game ${JSON.stringify(worst[0])}\nours ${JSON.stringify({ ...worst[1], u: undefined })}`);
        assert.deepEqual(drawing, []);
    });
}
