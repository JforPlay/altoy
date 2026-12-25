/**
 * Rebuild src/data/material_icons.json: the Material Symbols names this site can show.
 * Layout.astro asks Google Fonts for only these, so a missing name renders as plain text.
 *
 * Takes every quoted word or tag text in src/ and public/js that is a real icon name. A few
 * ordinary words ("list", "stop") come along: about 80 bytes of font each, and nothing is missed.
 *
 * Usage: npm run data:icons
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url);
const LIST = new URL('src/data/material_icons.json', ROOT);
const NAMES_URL = 'https://raw.githubusercontent.com/google/material-design-icons/master/variablefont/MaterialSymbolsOutlined%5BFILL%2CGRAD%2Copsz%2Cwght%5D.codepoints';

/** [path, text] of every page, component and browser module. */
export function sources() {
    return ['src', 'public/js'].flatMap((dir) => fs.readdirSync(new URL(`${dir}/`, ROOT), { recursive: true })
        .filter((f) => /\.(astro|js|mjs|ts)$/.test(f))
        .map((f) => [`${dir}/${f}`, fs.readFileSync(new URL(`${dir}/${f}`.replaceAll('\\', '/'), ROOT), 'utf8')]));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const response = await fetch(NAMES_URL);
    if (!response.ok) throw new Error(`Icon name list: HTTP ${response.status}`);
    const known = new Set((await response.text()).split('\n').map((line) => line.split(' ')[0]).filter(Boolean));
    const used = new Set(sources().flatMap(([, text]) => [...text.matchAll(/(?<=['"`])[a-z0-9_]+(?=['"`])|(?<=>\s*)[a-z0-9_]+(?=\s*<)/g)]
        .map(([word]) => word)).filter((word) => known.has(word)));
    fs.writeFileSync(LIST, `${JSON.stringify([...used].sort(), null, 1)}\n`);
    console.log(`${used.size} icons written to src/data/material_icons.json`);
}
