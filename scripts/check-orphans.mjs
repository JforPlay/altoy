/**
 * Advisory, not wired into `build`: a computed dynamic import (`import(`./x/${name}.js`)`) is invisible to
 * static analysis and could false-positive a deploy.
 */

import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, relative, join, sep } from 'node:path';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, '..');

const ALLOWLIST = new Set([
    'public/js/simulators/physics/bullets/missile.js',     // harness-only, deliberately unregistered
    'public/js/simulators/physics/bullets/scale.js',       // harness-only, deliberately unregistered
]);

function walk(dir, exts, out = []) {
    for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full, exts, out);
        else if (exts.some((e) => name.endsWith(e))) out.push(full);
    }
    return out;
}

const toRel = (abs) => relative(ROOT, abs).split(sep).join('/');

const jsFiles = walk(join(ROOT, 'public', 'js'), ['.js']).map(toRel);
const jsSet = new Set(jsFiles);
const astroFiles = existsSync(join(ROOT, 'src')) ? walk(join(ROOT, 'src'), ['.astro']) : [];

const referenced = new Set();
const dangling = [];

function addRef(absPath, fromRel) {
    const rel = toRel(absPath);
    if (!rel.startsWith('public/js/') || !rel.endsWith('.js')) return;
    referenced.add(rel);
    if (!jsSet.has(rel)) dangling.push({ ref: rel, from: fromRel });
}

function scan(absFile) {
    const text = readFileSync(absFile, 'utf8');
    const fromRel = toRel(absFile);
    const baseDir = dirname(absFile);

    for (const m of text.matchAll(/\/js\/[A-Za-z0-9_./-]+\.js/g)) {
        addRef(join(ROOT, 'public', m[0]), fromRel);
    }
    for (const m of text.matchAll(/(?:from\s*|import\s*|import\(\s*)['"]([^'"]+\.js)['"]/g)) {
        const spec = m[1];
        if (spec.startsWith('.') || spec.includes('public/js/')) {
            addRef(resolve(baseDir, spec), fromRel);
        }
    }
}

[...jsFiles.map((r) => join(ROOT, r)), ...astroFiles].forEach(scan);

const orphans = jsFiles.filter((f) => !referenced.has(f) && !ALLOWLIST.has(f));

let failed = false;
if (dangling.length) {
    failed = true;
    console.error(`\n✗ ${dangling.length} DANGLING reference(s) — target file does not exist:`);
    for (const d of dangling) console.error(`  - ${d.ref}  (referenced from ${d.from})`);
}
if (orphans.length) {
    failed = true;
    console.error(`\n✗ ${orphans.length} ORPHAN module(s) — referenced by no .astro page and no import:`);
    for (const o of orphans) console.error(`  - ${o}`);
    console.error('  Fix: wire it into a page/import or delete it. If intentional, add it to ALLOWLIST in scripts/check-orphans.mjs.');
}

if (failed) process.exit(1);
console.log(`✓ import-graph clean: ${jsFiles.length} js files, ${referenced.size} referenced, ${ALLOWLIST.size} allowlisted, 0 orphans, 0 dangling.`);
