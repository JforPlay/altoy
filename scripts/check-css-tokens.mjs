import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir, ext, out = []) {
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full, ext, out);
        else if (entry.endsWith(ext)) out.push(full);
    }
    return out;
}

const read = (file) => {
    try {
        return readFileSync(file, 'utf8');
    } catch {
        return '';
    }
};

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

export function extractStyleImports(source, fromFile) {
    const dir = dirname(fromFile);
    return [...source.matchAll(/^\s*import\s+['"]([^'"]+\.css)['"]/gm)]
        .map((m) => resolve(dir, m[1]));
}

/** Every sheet in this repo writes the `url()` form, so both spellings must match. */
function extractCssImports(css, fromFile) {
    const dir = dirname(fromFile);
    return [...css.matchAll(/@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/g)].map((m) => resolve(dir, m[1]));
}

function expand(files, seen = new Set()) {
    for (const file of files) {
        if (seen.has(file)) continue;
        seen.add(file);
        expand(extractCssImports(read(file), file), seen);
    }
    return seen;
}

export function extractTokenDefinitions(css) {
    return new Set([...stripComments(css).matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
}

export function extractUnguardedTokenUses(css) {
    return new Set(
        [...stripComments(css).matchAll(/var\(\s*(--[\w-]+)\s*([,)])/g)]
            .filter((m) => m[2] === ')')
            .map((m) => m[1])
    );
}

/**
 * Two runtime forms: `el.style.setProperty('--x', …)` and an inline `style="--x: …"` in rendered markup
 * (island's per-rank colors).
 */
export function extractRuntimeTokens(source) {
    return new Set([
        ...[...source.matchAll(/setProperty\(\s*['"`](--[\w-]+)/g)].map((m) => m[1]),
        ...[...source.matchAll(/style\s*=\s*["'`][^"'`]*?(--[\w-]+)\s*:/g)].map((m) => m[1]),
    ]);
}

function runtimeTokens(root) {
    const defined = new Set();
    const sources = [
        ...walk(join(root, 'public', 'js'), '.js'),
        ...walk(join(root, 'src', 'pages'), '.astro'),
        ...walk(join(root, 'src', 'components'), '.astro'),
    ];
    for (const file of sources) {
        for (const token of extractRuntimeTokens(read(file))) defined.add(token);
    }
    return defined;
}

/** The css a default-theme page gets: without the rules that only apply under `data-theme="accent"`. */
export const withoutAccentRules = (css) =>
    stripComments(css).replace(/[^{}]*\[data-theme="accent"\][^{}]*\{[^{}]*\}/g, '');

export function scanCssTokens(root = ROOT) {
    const styleRoot = join(root, 'src', 'styles');
    const globalSheets = expand(
        extractStyleImports(read(join(root, 'src', 'layouts', 'Layout.astro')),
            join(root, 'src', 'layouts', 'Layout.astro'))
    );
    // Read explicitly, so a refactor of the global chain can't silently empty the vocabulary and turn this
    // check into a no-op.
    const baseline = new Set([...globalSheets, join(styleRoot, 'theme.css')]);
    const runtime = runtimeTokens(root);

    const findings = [];
    for (const page of walk(join(root, 'src', 'pages'), '.astro')) {
        const source = read(page);
        const accent = /<Layout\b[^>]*\btheme=/.test(source);
        const pageSheets = expand(extractStyleImports(source, page));
        const sheets = expand([...pageSheets, ...baseline]);

        const defined = new Set(runtime);
        for (const sheet of sheets) {
            const css = accent ? read(sheet) : withoutAccentRules(read(sheet));
            for (const token of extractTokenDefinitions(css)) defined.add(token);
        }

        for (const sheet of pageSheets) {
            for (const token of extractUnguardedTokenUses(read(sheet))) {
                if (!defined.has(token)) {
                    findings.push({
                        page: relative(root, page).replace(/\\/g, '/'),
                        sheet: relative(root, sheet).replace(/\\/g, '/'),
                        token,
                    });
                }
            }
        }
    }
    const unique = new Map();
    for (const f of findings) {
        const key = `${f.sheet}\u0000${f.token}`;
        if (!unique.has(key)) unique.set(key, f);
    }
    return [...unique.values()].sort(
        (a, b) => a.sheet.localeCompare(b.sheet) || a.token.localeCompare(b.token)
    );
}

// pathToFileURL, not string concatenation: on Windows a bare `file://C:\…` does
// not match import.meta.url's `file:///C:/…`, so the CLI would silently no-op.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const baseline = new Set(JSON.parse(read(join(ROOT, 'scripts', 'css-token-baseline.json')) || '[]'));
    const findings = scanCssTokens();
    const isNew = (f) => !baseline.has(`${f.sheet} var(${f.token})`);

    for (const f of findings) {
        const line = `${f.sheet}: var(${f.token}) is not defined on ${f.page}`;
        if (isNew(f)) console.error(`NEW  ${line}`);
        else console.log(`     ${line}`);
    }
    const added = findings.filter(isNew).length;
    console.log(`check-css-tokens: ${added} new, ${findings.length - added} baselined`);
    process.exit(added === 0 ? 0 : 1);
}
