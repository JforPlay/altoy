/**
 * Post-build script: minify the JavaScript in dist/js and the JSON in dist/data.
 * Run after `astro build`.
 */
import { readdir, readFile, writeFile } from 'fs/promises';
import { join, basename } from 'path';
import { minify } from 'terser';

const DIST_SCRIPTS = './dist/js';
const DIST_DATA = './dist/data';

// Terser options for optimal minification
const terserOptions = {
    compress: {
        drop_console: false, // Keep console.log for debugging
        drop_debugger: true,
        passes: 2
    },
    mangle: true,
    format: {
        comments: false
    }
};

async function getAllFiles(dir, extension) {
    const files = [];
    const entries = await readdir(dir, { withFileTypes: true });

    for (const entry of entries) {
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
            files.push(...await getAllFiles(fullPath, extension));
        } else if (entry.name.endsWith(extension)) {
            files.push(fullPath);
        }
    }
    return files;
}

async function minifyFile(filePath) {
    try {
        const code = await readFile(filePath, 'utf-8');
        const originalSize = Buffer.byteLength(code, 'utf-8');

        // Keyed input + sourceMap options give prod stack traces a readable
        // source: a self-contained <name>.js.map (includeSources embeds the
        // original) deployed next to each file — only fetched when DevTools opens.
        const name = basename(filePath);
        const result = await minify({ [name]: code }, {
            ...terserOptions,
            sourceMap: { filename: name, url: `${name}.map`, includeSources: true }
        });

        if (result.code) {
            await writeFile(filePath, result.code);
            if (result.map) await writeFile(`${filePath}.map`, result.map);
            const newSize = Buffer.byteLength(result.code, 'utf-8');
            const savings = ((1 - newSize / originalSize) * 100).toFixed(1);
            console.log(`  ✓ ${filePath} (${savings}% smaller)`);
            return { original: originalSize, minified: newSize };
        }
    } catch (error) {
        console.error(`  ✗ ${filePath}: ${error.message}`);
    }
    return { original: 0, minified: 0 };
}

/** Drop the pretty-printing from every JSON file. A file that does not parse stops the build. */
async function minifyJson() {
    let before = 0;
    let after = 0;
    for (const file of await getAllFiles(DIST_DATA, '.json')) {
        const text = await readFile(file, 'utf-8');
        const compact = JSON.stringify(JSON.parse(text));
        before += Buffer.byteLength(text);
        after += Buffer.byteLength(compact);
        if (compact.length < text.length) await writeFile(file, compact);
    }
    console.log(`JSON: ${(before / 1048576).toFixed(1)}MB → ${(after / 1048576).toFixed(1)}MB\n`);
}

async function main() {
    console.log('\n📦 Minifying JavaScript files...\n');

    try {
        const files = await getAllFiles(DIST_SCRIPTS, '.js');
        console.log(`Found ${files.length} JavaScript files\n`);

        let totalOriginal = 0;
        let totalMinified = 0;

        for (const file of files) {
            const { original, minified } = await minifyFile(file);
            totalOriginal += original;
            totalMinified += minified;
        }

        const totalSavings = ((1 - totalMinified / totalOriginal) * 100).toFixed(1);
        console.log(`\n✅ Done! Total savings: ${(totalOriginal / 1024).toFixed(1)}KB → ${(totalMinified / 1024).toFixed(1)}KB (${totalSavings}% smaller)\n`);

        await minifyJson();
    } catch (error) {
        console.error('Error during minification:', error);
        process.exit(1);
    }
}

main();
